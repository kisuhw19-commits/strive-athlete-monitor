-- Strive Athlete Monitor — 선수 본인 자기 데이터 조회 RPC (v3 — 2026-12-12 clean rewrite)
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent; drop → create).
-- §6.2 Q8: 처방 결정 포함 X. Tier · raw 지표 · 추세만.
--
-- v3 변경:
--   - last_7d (필드명 유지) → 실제 최근 90일 반환 (프론트 날짜 좌우 스와이프용)
--   - 웰니스 5세부 (sleep/fatigue/soreness/stress/mood) 날짜별 반환
--   - duration_min / session_period 날짜별 반환
--   - rpe 소스: internal_load 우선 → session 폴백
--   - 2026-12-24: hrv 는 한 기기 값만 반환. 기기마다 계산 방식이 달라(WHOOP=RMSSD, Apple=SDNN)
--     섞으면 기기를 바꾼 날 HRV 가 급변한 것처럼 보인다. 규칙은 코치 화면 keepOneHrvDevice() 와 같다.
--
-- 전제: app_timezone(), agg_gps_day(), gps_sessions_from_payload() 선행 적용.

drop function if exists public.get_my_stats();

create function public.get_my_stats()
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_player_id    text;
  v_today        date    := (now() at time zone public.app_timezone())::date;
  v_history_days integer := 90;  -- last_7d 필드명이지만 실제 N일 반환
  v_hrv_source   text;           -- HRV 를 보여 줄 기기
  v_result       jsonb;
begin
  -- 호출자의 player_id 결정
  select tm.player_id into v_player_id
    from public.team_members tm
   where tm.user_id = auth.uid() and tm.role = 'player'
   limit 1;

  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'no_player_mapping');
  end if;

  -- 최근 7일 안에 WHOOP 값이 있으면 WHOOP, 없으면 가장 최근에 HRV 를 잰 기기
  select h.src into v_hrv_source
    from (
      select di.date,
             case
               when coalesce(di.payload->'whoop'->>'hrv_rmssd_ms', di.payload->'whoop'->>'hrv_sdnn_ms') is not null then 'whoop'
               when di.payload->'apple_health'->>'hrv_sdnn_ms'    is not null then 'apple_health'
               when di.payload->'samsung_health'->>'hrv_rmssd_ms' is not null then 'samsung_health'
               when di.payload->'wearable'->>'hrv_ms'             is not null then 'wearable'
             end as src
        from public.daily_inputs di
       where di.player_id = v_player_id
         and di.date between v_today - (v_history_days - 1) and v_today
    ) h
   where h.src is not null
   order by (h.src = 'whoop' and h.date >= v_today - 7) desc, h.date desc
   limit 1;

  with
  p as (
    select id, display_name, team_id, position, birthdate
      from public.players
     where id = v_player_id
       and coalesce(pending_approval, false) = false
  ),
  cfg as (
    select coalesce(config->>'jersey', '') as jersey, nullif(btrim(config->>'name_english'), '') as name_english
      from public.player_configs
     where player_id = v_player_id
  ),
  today_input as (
    select
      case v_hrv_source
        when 'whoop'          then coalesce((di.payload->'whoop'->>'hrv_rmssd_ms')::numeric, (di.payload->'whoop'->>'hrv_sdnn_ms')::numeric)
        when 'apple_health'   then (di.payload->'apple_health'->>'hrv_sdnn_ms')::numeric
        when 'samsung_health' then (di.payload->'samsung_health'->>'hrv_rmssd_ms')::numeric
      end as hrv,
      coalesce(
        (di.payload->'whoop'->>'resting_hr_bpm')::numeric,
        (di.payload->'apple_health'->>'resting_hr_bpm')::numeric,
        (di.payload->'samsung_health'->>'resting_hr_bpm')::numeric
      ) as rhr,
      coalesce(
        (di.payload->'whoop'->>'sleep_hours')::numeric,
        (di.payload->'apple_health'->>'sleep_hours')::numeric,
        (di.payload->'samsung_health'->>'sleep_hours')::numeric
      ) as sleep,
      case when v_hrv_source = 'wearable' then (di.payload->'wearable'->>'hrv_ms')::numeric end as hrv_wearable,
      (di.payload->'wearable'->>'resting_hr_bpm')::numeric  as rhr_wearable,
      (di.payload->'wearable'->>'sleep_hours')::numeric     as sleep_wearable,
      di.payload->'session'->>'session_type'                as session_type,
      di.payload->'session'->>'session_period'              as session_period,
      coalesce(
        nullif(di.payload->'internal_load'->>'rpe','')::numeric,
        nullif(di.payload->'session'->>'rpe','')::numeric
      ) as rpe,
      coalesce(
        (public.agg_gps_day(di.payload)->>'duration_min')::numeric,   -- GPS CSV (Total Duration) 우선
        nullif(di.payload->'internal_load'->>'duration_min','')::numeric,
        nullif(di.payload->'session'->>'duration_min','')::numeric
      ) as duration_min,
      coalesce(
        di.srpe_au,  -- generated: internal_load.rpe × internal_load.duration_min
        -- 폴백: iOS 는 duration 안 보내므로 GPS CSV duration 으로 계산
        nullif(di.payload->'internal_load'->>'rpe','')::numeric
          * (public.agg_gps_day(di.payload)->>'duration_min')::numeric
      ) as srpe_au,
      di.injury_reported,
      (di.payload->'pain_areas') as pain_areas,
      -- GPS (gps_sessions 배열 집계)
      (public.agg_gps_day(di.payload)->>'total_distance_m')::numeric   as total_distance_m,
      (public.agg_gps_day(di.payload)->>'hsr_distance_m')::numeric     as hsr_distance_m,
      (public.agg_gps_day(di.payload)->>'sprint_distance_m')::numeric  as sprint_distance_m,
      (public.agg_gps_day(di.payload)->>'max_velocity_kmh')::numeric   as max_velocity_kmh,
      (public.agg_gps_day(di.payload)->>'player_load')::numeric        as player_load,
      (public.agg_gps_day(di.payload)->>'distance_per_min_m')::numeric as distance_per_min_m,
      public.gps_sessions_from_payload(di.payload)                     as gps_sessions,
      -- 모닝 웰니스 (총점 + 5세부)
      (di.payload->'wellness_self_report'->>'sleep')::numeric           as wellness_sleep,
      coalesce((di.payload->'wellness_self_report'->>'fatigue')::numeric, 11 - (di.payload->'wellness_self_report'->>'fatigue_1_10')::numeric)         as wellness_fatigue,
      coalesce((di.payload->'wellness_self_report'->>'muscle_soreness')::numeric, 11 - (di.payload->'wellness_self_report'->>'soreness_1_10')::numeric) as wellness_soreness,
      coalesce((di.payload->'wellness_self_report'->>'stress')::numeric, 11 - (di.payload->'wellness_self_report'->>'stress_1_10')::numeric)          as wellness_stress,
      coalesce((di.payload->'wellness_self_report'->>'mood')::numeric, (di.payload->'wellness_self_report'->>'mood_1_10')::numeric)            as wellness_mood,
      (di.payload->'wellness_self_report'->>'total')::numeric           as wellness_total,
      (di.payload->>'weight_kg')::numeric                               as weight_kg
      from public.daily_inputs di
     where di.player_id = v_player_id and di.date = v_today
  ),
  today_report as (
    select
      report->>'tier'                               as tier,
      report->>'confidence'                         as confidence,
      (report->>'acwr_rolling')::numeric            as acwr,
      (report->>'monotony_7d')::numeric             as monotony,
      (report->>'session_wellness_score')::numeric  as wellness_score
      from public.daily_reports
     where player_id = v_player_id and date = v_today
     limit 1
  ),
  last7 as (
    -- 과거 N일 (기본 90일)
    select
      to_char(di.date, 'YYYY-MM-DD') as date,
      case v_hrv_source
        when 'whoop'          then coalesce((di.payload->'whoop'->>'hrv_rmssd_ms')::numeric, (di.payload->'whoop'->>'hrv_sdnn_ms')::numeric)
        when 'apple_health'   then (di.payload->'apple_health'->>'hrv_sdnn_ms')::numeric
        when 'samsung_health' then (di.payload->'samsung_health'->>'hrv_rmssd_ms')::numeric
        when 'wearable'       then (di.payload->'wearable'->>'hrv_ms')::numeric
      end as hrv,
      coalesce(
        (di.payload->'whoop'->>'resting_hr_bpm')::numeric,
        (di.payload->'apple_health'->>'resting_hr_bpm')::numeric,
        (di.payload->'samsung_health'->>'resting_hr_bpm')::numeric,
        (di.payload->'wearable'->>'resting_hr_bpm')::numeric
      ) as rhr,
      coalesce(
        (di.payload->'whoop'->>'sleep_hours')::numeric,
        (di.payload->'apple_health'->>'sleep_hours')::numeric,
        (di.payload->'samsung_health'->>'sleep_hours')::numeric,
        (di.payload->'wearable'->>'sleep_hours')::numeric
      ) as sleep,
      coalesce(
        nullif(di.payload->'internal_load'->>'rpe','')::numeric,
        nullif(di.payload->'session'->>'rpe','')::numeric
      ) as rpe,
      coalesce(
        (public.agg_gps_day(di.payload)->>'duration_min')::numeric,   -- GPS CSV (Total Duration) 우선
        nullif(di.payload->'internal_load'->>'duration_min','')::numeric,
        nullif(di.payload->'session'->>'duration_min','')::numeric
      ) as duration_min,
      nullif(di.payload->'session'->>'session_period', '') as session_period,
      coalesce(
        di.srpe_au,  -- generated: internal_load.rpe × internal_load.duration_min
        -- 폴백: iOS 는 duration 안 보내므로 GPS CSV duration 으로 계산
        nullif(di.payload->'internal_load'->>'rpe','')::numeric
          * (public.agg_gps_day(di.payload)->>'duration_min')::numeric
      ) as srpe_au,
      -- GPS 추세
      (public.agg_gps_day(di.payload)->>'total_distance_m')::numeric   as total_distance_m,
      (public.agg_gps_day(di.payload)->>'hsr_distance_m')::numeric     as hsr_distance_m,
      (public.agg_gps_day(di.payload)->>'sprint_distance_m')::numeric  as sprint_distance_m,
      (public.agg_gps_day(di.payload)->>'max_velocity_kmh')::numeric   as max_velocity_kmh,
      (public.agg_gps_day(di.payload)->>'player_load')::numeric        as player_load,
      -- 모닝 웰니스 추세 (총점 + 5세부)
      (di.payload->'wellness_self_report'->>'total')::numeric           as wellness_total,
      (di.payload->'wellness_self_report'->>'sleep')::numeric           as wellness_sleep,
      coalesce((di.payload->'wellness_self_report'->>'fatigue')::numeric, 11 - (di.payload->'wellness_self_report'->>'fatigue_1_10')::numeric)         as wellness_fatigue,
      coalesce((di.payload->'wellness_self_report'->>'muscle_soreness')::numeric, 11 - (di.payload->'wellness_self_report'->>'soreness_1_10')::numeric) as wellness_soreness,
      coalesce((di.payload->'wellness_self_report'->>'stress')::numeric, 11 - (di.payload->'wellness_self_report'->>'stress_1_10')::numeric)          as wellness_stress,
      coalesce((di.payload->'wellness_self_report'->>'mood')::numeric, (di.payload->'wellness_self_report'->>'mood_1_10')::numeric)            as wellness_mood,
      (di.payload->>'weight_kg')::numeric                               as weight_kg
      from public.daily_inputs di
     where di.player_id = v_player_id
       and di.date between v_today - (v_history_days - 1) and v_today
     order by di.date
  ),
  injuries_30d as (
    select to_char(di.date, 'YYYY-MM-DD') as date,
           di.payload->'pain_areas'       as pain_areas
      from public.daily_inputs di
     where di.player_id = v_player_id
       and di.date between v_today - 29 and v_today
       and di.injury_reported = true
     order by di.date desc
     limit 10
  )
  select jsonb_build_object(
    'ok',            true,
    'today_iso',     to_char(v_today, 'YYYY-MM-DD'),
    'player',        jsonb_build_object(
                       'id',           (select id from p),
                       'display_name', (select display_name from p),
                       'team_id',      (select team_id from p),
                       'position',     (select position from p),
                       'jersey',       (select jersey from cfg),
                       'name_english', (select name_english from cfg),
                       'birthdate',    (select to_char(birthdate, 'YYYY-MM-DD') from p)
                     ),
    'today',         (select to_jsonb(today_input.*) from today_input),
    'report_today',  (select to_jsonb(today_report.*) from today_report),
    'last_7d',       coalesce((select jsonb_agg(to_jsonb(last7.*)) from last7), '[]'::jsonb),
    'injuries_30d',  coalesce((select jsonb_agg(to_jsonb(injuries_30d.*)) from injuries_30d), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_my_stats() from public, anon;
grant execute on function public.get_my_stats() to authenticated, service_role;

-- 사용 예 (선수 JWT 로):
--   select public.get_my_stats();
