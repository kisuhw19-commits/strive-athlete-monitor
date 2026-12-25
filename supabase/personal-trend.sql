-- Strive Athlete Monitor — PERSONAL DATA TREND RPC
-- 선수 1명 N일 (기본 90) 복합 지표 시계열.
-- GPS (TD/HSR/Sprint/Max.V/ACC/DEC) + 웨어러블 (HRV/RHR/Sleep + source 추적) + 세션 메타.
-- 하루에 두 번 넣은 날은 rpe·duration_min·training_load 를 하루 값으로 내고, 세션별 값은 rpe_sessions 에 담는다.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent). session-loads.sql 먼저.

create or replace function public.get_personal_trend(
  p_player text,
  p_days   integer default 90
)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_today date := (now() at time zone public.app_timezone())::date;
  v_from  date := v_today - greatest(p_days, 7) + 1;
  v_player_row record;
  v_result jsonb;
begin
  -- 권한
  if not public.current_user_can_read_player(p_player) then
    return jsonb_build_object('ok', false, 'error', 'forbidden_player',
      'message', '권한 없음 (팀 코치 또는 본인만 조회 가능)');
  end if;

  select id, display_name, team_id, position into v_player_row
    from public.players where id = p_player;
  if v_player_row.id is null then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;

  with matches as (
    select match_date
      from public.match_schedule
     where team_id = v_player_row.team_id
       and match_date between v_from - interval '30 days' and v_today + interval '30 days'
  ),
  series_rows as (
    select di.date as raw_date,
           to_char(di.date, 'YYYY-MM-DD') as date,
           -- 세션 메타 (iOS SessionInputView → internal_load.rpe + session.*)
           coalesce(
             nullif(di.payload->'internal_load'->>'session_type', ''),
             nullif(di.payload->'session'->>'session_type', '')
           ) as session_type,
           sl.list as rpe_sessions,
           case when dl.sessions > 1 then dl.rpe else coalesce(
             nullif(di.payload->'internal_load'->>'rpe', '')::numeric,
             nullif(di.payload->'session'->>'rpe', '')::numeric
           ) end as rpe,
           case when dl.sessions > 1 then dl.duration_min else coalesce(
             nullif(di.payload->'internal_load'->>'duration_min', '')::numeric,
             nullif(di.payload->'session'->>'duration_min', '')::numeric,
             nullif(di.payload->'gps'->>'duration_min', '')::numeric
           ) end as duration_min,
           case when dl.sessions > 1 then dl.srpe else di.srpe_au end as training_load,
           -- GPS (gps_sessions 배열 → agg_gps_day 집계. 레거시 external_load.* 폴백)
           coalesce(
             (public.agg_gps_day(di.payload)->>'total_distance_m')::numeric,
             nullif(di.payload->'external_load'->>'total_distance_m',   '')::numeric
           ) as td_m,
           coalesce(
             (public.agg_gps_day(di.payload)->>'hsr_distance_m')::numeric,
             nullif(di.payload->'external_load'->>'hsr_distance_m',     '')::numeric
           ) as hsr_m,
           coalesce(
             (public.agg_gps_day(di.payload)->>'sprint_distance_m')::numeric,
             nullif(di.payload->'external_load'->>'sprint_distance_m',  '')::numeric
           ) as sprint_m,
           coalesce(
             (public.agg_gps_day(di.payload)->>'max_velocity_kmh')::numeric,
             nullif(di.payload->'external_load'->>'max_velocity_kph',   '')::numeric
           ) as max_v_kph,
           coalesce(
             (public.agg_gps_day(di.payload)->>'accel_b3_efforts')::numeric,
             nullif(di.payload->'external_load'->>'acc_count',          '')::numeric
           ) as acc_count,
           coalesce(
             (public.agg_gps_day(di.payload)->>'decel_b3_efforts')::numeric,
             nullif(di.payload->'external_load'->>'dec_count',          '')::numeric
           ) as dec_count,
           -- 세션별 상세 (UI 펼치기용)
           public.gps_sessions_from_payload(di.payload) as gps_sessions,
           -- 웨어러블 — whoop → apple_health → samsung_health → wearable 폴백 체인 (WHOOP 최우선)
           coalesce(
             (di.payload->'whoop'->>'hrv_sdnn_ms')::numeric,       -- WHOOP 는 whoop-daily-pull 이 hrv_sdnn_ms 로 저장 (RMSSD 값 사용)
             (di.payload->'whoop'->>'hrv_rmssd_ms')::numeric,      -- 레거시 폴백
             (di.payload->'apple_health'->>'hrv_sdnn_ms')::numeric,
             (di.payload->'samsung_health'->>'hrv_rmssd_ms')::numeric,
             (di.payload->'wearable'->>'hrv_ms')::numeric
           ) as hrv_ms,
           case
             when (di.payload->'whoop'->>'hrv_sdnn_ms')  is not null
               or (di.payload->'whoop'->>'hrv_rmssd_ms') is not null then 'whoop'
             when (di.payload->'apple_health'->>'hrv_sdnn_ms')    is not null then 'apple_health'
             when (di.payload->'samsung_health'->>'hrv_rmssd_ms') is not null then 'samsung_health'
             when (di.payload->'wearable'->>'hrv_ms')             is not null then 'wearable'
             else null
           end as hrv_source,
           coalesce(
             (di.payload->'whoop'->>'resting_hr_bpm')::numeric,
             (di.payload->'apple_health'->>'resting_hr_bpm')::numeric,
             (di.payload->'samsung_health'->>'resting_hr_bpm')::numeric,
             (di.payload->'wearable'->>'resting_hr_bpm')::numeric
           ) as rhr_bpm,
           case
             when (di.payload->'whoop'->>'resting_hr_bpm')         is not null then 'whoop'
             when (di.payload->'apple_health'->>'resting_hr_bpm')  is not null then 'apple_health'
             when (di.payload->'samsung_health'->>'resting_hr_bpm')is not null then 'samsung_health'
             when (di.payload->'wearable'->>'resting_hr_bpm')      is not null then 'wearable'
             else null
           end as rhr_source,
           coalesce(
             (di.payload->'whoop'->>'sleep_hours')::numeric,
             (di.payload->'apple_health'->>'sleep_hours')::numeric,
             (di.payload->'samsung_health'->>'sleep_hours')::numeric,
             (di.payload->'wearable'->>'sleep_hours')::numeric,
             (di.payload->'wellness_self_report'->>'sleep_hours')::numeric
           ) as sleep_hours,
           case
             when (di.payload->'whoop'->>'sleep_hours')                is not null then 'whoop'
             when (di.payload->'apple_health'->>'sleep_hours')         is not null then 'apple_health'
             when (di.payload->'samsung_health'->>'sleep_hours')       is not null then 'samsung_health'
             when (di.payload->'wearable'->>'sleep_hours')             is not null then 'wearable'
             when (di.payload->'wellness_self_report'->>'sleep_hours') is not null then 'self_report'
             else null
           end as sleep_source,
           -- WHOOP 전용 지표
           (di.payload->'whoop'->>'recovery_score')::numeric as recovery_score,
           (di.payload->'whoop'->>'day_strain')::numeric     as day_strain,
           di.wellness_score,
           di.injury_reported
      from public.daily_inputs di
      cross join lateral (select public.session_loads(di.payload) as list) sl
      cross join lateral public.session_day_load(sl.list) dl
     where di.player_id = p_player
       and di.date between v_from and v_today
  ),
  with_md as (
    select s.*,
           (
             -- s.raw_date - m.match_date → 음수 = 경기 전 (MD-N), 양수 = 경기 후 (MD+N)
             select (s.raw_date - m.match_date)::int
               from matches m
              order by case when (s.raw_date - m.match_date) >= 3 then (s.raw_date - m.match_date) + 1.5 when (s.raw_date - m.match_date) > 0 then (s.raw_date - m.match_date) + 0.1 else -((s.raw_date - m.match_date)) end asc  -- MD+3 이후는 다가오는 경기(MD-4 이내) 우선
              limit 1
           ) as md_offset
      from series_rows s
  ),
  latest_report as (
    -- 최신 daily_report (processed) — 오늘 처방 요약용
    select report
      from public.daily_reports
     where player_id = p_player
     order by date desc
     limit 1
  )
  select jsonb_build_object(
    'ok',        true,
    'player',    jsonb_build_object(
                   'player_id',    v_player_row.id,
                   'display_name', coalesce(v_player_row.display_name, v_player_row.id),
                   'team_id',      v_player_row.team_id,
                   'position',     v_player_row.position
                 ),
    'from_date', to_char(v_from,  'YYYY-MM-DD'),
    'to_date',   to_char(v_today, 'YYYY-MM-DD'),
    'days',      p_days,
    'latest_report', coalesce((select report from latest_report), null),
    'series',    (select coalesce(jsonb_agg(
                    jsonb_build_object(
                      'date',           date,
                      'session_type',   session_type,
                      'md_offset',      md_offset,
                      'duration_min',   duration_min,
                      'rpe',            rpe,
                      'rpe_sessions',   rpe_sessions,
                      'training_load',  training_load,
                      'td_m',           td_m,
                      'hsr_m',          hsr_m,
                      'sprint_m',       sprint_m,
                      'max_v_kph',      max_v_kph,
                      'acc_count',      acc_count,
                      'dec_count',      dec_count,
                      'gps_sessions',   gps_sessions,
                      'hrv_ms',         hrv_ms,
                      'hrv_source',     hrv_source,
                      'rhr_bpm',        rhr_bpm,
                      'rhr_source',     rhr_source,
                      'sleep_hours',    sleep_hours,
                      'sleep_source',   sleep_source,
                      'recovery_score', recovery_score,
                      'day_strain',     day_strain,
                      'wellness_score', wellness_score,
                      'injury_reported', injury_reported
                    )
                    order by date asc
                  ), '[]'::jsonb) from with_md)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_personal_trend(text, integer) from public, anon;
grant execute on function public.get_personal_trend(text, integer) to authenticated, service_role;

-- 사용 예
--  select public.get_personal_trend('A-Minjun', 90);
--  select public.get_personal_trend('SoloKim', 30);
