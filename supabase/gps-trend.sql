-- Strive Athlete Monitor — GPS DATA TREND RPC (v3)
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent; drop → create).
--
-- v3 변경 (2026-12-10):
--   - duration_min : agg_gps_day(gps_sessions) 우선, internal_load/session 폴백
--   - training_load : agg_gps_day->player_load 우선, srpe_au 폴백 (TL = Total Player Load)
--   - gps_sessions : series 각 행에 세션 raw 배열 포함 (UI 3-level 접기용)
--
-- 사전 요구사항:
--   - public.app_timezone()           (supabase/app-timezone.sql)
--   - public.agg_gps_day(jsonb)       (supabase/gps-submit.sql)
--   - public.gps_sessions_from_payload(jsonb)  (supabase/gps-submit.sql)

drop function if exists public.get_gps_trend(text, integer, text[]);

create function public.get_gps_trend(
  p_team_id    text,
  p_days       integer default 90,
  p_player_ids text[] default null
)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_today date := (now() at time zone public.app_timezone())::date;
  v_from  date := v_today - greatest(p_days, 7) + 1;
  v_result jsonb;
begin
  -- 팀 멤버 체크 (관리자 · service_role 은 current_user_is_coach_of 안에서 허용 — rls.sql)
  -- 이 함수는 security invoker 라 auth.users 를 직접 읽으면 403 이 난다. 직접 조회 금지.
  if not (
    exists (
      select 1 from public.team_members tm
       where tm.team_id = p_team_id and tm.user_id = auth.uid()
    )
    or public.current_user_can_view_team(p_team_id)
  ) then
    return jsonb_build_object('ok', false, 'error', 'forbidden_team',
      'message', '팀 멤버만 조회 가능');
  end if;

  with team_players as (
    select id as player_id, coalesce(display_name, id) as display_name
      from public.players
     where team_id = p_team_id
       and (p_player_ids is null or id = any(p_player_ids))
  ),
  matches as (
    select match_date
      from public.match_schedule
     where team_id = p_team_id
       and match_date between v_from - interval '30 days' and v_today + interval '30 days'
  ),
  series_rows as (
    select di.player_id,
           to_char(di.date, 'YYYY-MM-DD') as date,
           di.date as raw_date,
           -- GPS: gps_sessions 집계 (오전+오후 자동 합산) · 레거시 external_load 폴백
           coalesce(
             (public.agg_gps_day(di.payload)->>'total_distance_m')::numeric,
             nullif(di.payload->'external_load'->>'total_distance_m','')::numeric
           ) as td_m,
           coalesce(
             (public.agg_gps_day(di.payload)->>'hsr_distance_m')::numeric,
             nullif(di.payload->'external_load'->>'hsr_distance_m','')::numeric
           ) as hsr_m,
           coalesce(
             (public.agg_gps_day(di.payload)->>'sprint_distance_m')::numeric,
             nullif(di.payload->'external_load'->>'sprint_distance_m','')::numeric
           ) as sprint_m,
           coalesce(
             (public.agg_gps_day(di.payload)->>'max_velocity_kmh')::numeric,
             nullif(di.payload->'external_load'->>'max_velocity_kph','')::numeric
           ) as max_v_kph,
           coalesce(
             (public.agg_gps_day(di.payload)->>'accel_b3_efforts')::numeric,
             nullif(di.payload->'external_load'->>'acc_count','')::numeric
           ) as acc_count,
           coalesce(
             (public.agg_gps_day(di.payload)->>'decel_b3_efforts')::numeric,
             nullif(di.payload->'external_load'->>'dec_count','')::numeric
           ) as dec_count,
           -- RPE: iOS 세션 입력 (internal_load)
           (di.payload->'internal_load'->>'rpe')::numeric as rpe,
           -- Duration: GPS CSV 집계 우선 → iOS 세션 입력 폴백
           coalesce(
             (public.agg_gps_day(di.payload)->>'duration_min')::numeric,
             nullif(di.payload->'internal_load'->>'duration_min', '')::numeric,
             nullif(di.payload->'session'->>'duration_min', '')::numeric
           ) as duration_min,
           -- TL = Total Player Load (GPS) · 없으면 sRPE (iOS Duration 안 보내므로 CSV duration × RPE 폴백)
           coalesce(
             (public.agg_gps_day(di.payload)->>'player_load')::numeric,
             di.srpe_au,
             nullif(di.payload->'internal_load'->>'rpe','')::numeric
               * (public.agg_gps_day(di.payload)->>'duration_min')::numeric
           ) as training_load,
           -- 세션 유형 (iOS 세션 입력 → GPS session 폴백)
           coalesce(
             nullif(di.payload->'internal_load'->>'session_type', ''),
             nullif(di.payload->'session'->>'session_type', '')
           ) as session_type,
           -- 세션 period (RPE 를 어느 세션에 귀속시킬지 결정용 — 레거시)
           nullif(di.payload->'session'->>'session_period', '') as session_period,
           -- period별 RPE 배열 (신규 — 오전/오후 분리 저장)
           coalesce(di.payload->'rpe_sessions', '[]'::jsonb) as rpe_sessions,
           -- 세션별 상세 (UI 펼치기용)
           public.gps_sessions_from_payload(di.payload) as gps_sessions
      from public.daily_inputs di
     where di.player_id in (select player_id from team_players)
       and di.date between v_from and v_today
  ),
  with_md as (
    select s.*,
           (
             select (s.raw_date - m.match_date)::int
               from matches m
              order by case when (s.raw_date - m.match_date) >= 3 then (s.raw_date - m.match_date) + 1.5 when (s.raw_date - m.match_date) > 0 then (s.raw_date - m.match_date) + 0.1 else -((s.raw_date - m.match_date)) end asc  -- MD+3 이후는 다가오는 경기(MD-4 이내) 우선
              limit 1
           ) as md_offset
      from series_rows s
  )
  select jsonb_build_object(
    'ok',        true,
    'team_id',   p_team_id,
    'days',      p_days,
    'from_date', to_char(v_from,  'YYYY-MM-DD'),
    'to_date',   to_char(v_today, 'YYYY-MM-DD'),
    'players',   (select coalesce(jsonb_agg(
                    jsonb_build_object(
                      'player_id',    player_id,
                      'display_name', display_name
                    )
                    order by display_name
                  ), '[]'::jsonb) from team_players),
    'series',    (select coalesce(jsonb_agg(
                    jsonb_build_object(
                      'date',           date,
                      'player_id',      player_id,
                      'session_type',   session_type,
                      'md_offset',      md_offset,
                      'duration_min',   duration_min,
                      'rpe',            rpe,
                      'training_load',  training_load,
                      'td_m',           td_m,
                      'hsr_m',          hsr_m,
                      'sprint_m',       sprint_m,
                      'max_v_kph',      max_v_kph,
                      'acc_count',      acc_count,
                      'dec_count',      dec_count,
                      'session_period', session_period,
                      'rpe_sessions',   rpe_sessions,
                      'gps_sessions',   gps_sessions
                    )
                    order by date asc, player_id asc
                  ), '[]'::jsonb) from with_md)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_gps_trend(text, integer, text[]) from public, anon;
grant execute on function public.get_gps_trend(text, integer, text[]) to authenticated, service_role;

-- 사용 예
--  select public.get_gps_trend('mu16', 90, null);
--  select public.get_gps_trend('mu16', 30, array['MU16-가상선수']);
