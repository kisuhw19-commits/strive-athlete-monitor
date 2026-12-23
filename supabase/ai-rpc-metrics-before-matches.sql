-- Strive Athlete Monitor — 경기 N일전 전 지표 (범용) semantic 함수
-- 적용 전제: schema.sql + rls.sql + rpc.sql + ai-rpc.sql 적용 완료
--
-- get_metrics_before_matches(player_id, days_before?, last_n_matches?)
--   기존 get_hrv_on_days_before_matches 의 **전지표 확장판**.
--   HRV 뿐 아니라 GPS/internal_load/wellness/sleep 등 각 target_date 의
--   전체 지표를 jsonb 로 반환 → "경기 2일전 GPS", "경기 전 컨디션 추이" 등 커버.
--
-- 기존 get_hrv_on_days_before_matches 는 그대로 유지 — "HRV만" 간결한 질문용.

create or replace function public.get_metrics_before_matches(
  p_player_id text,
  p_days_before int default 2,
  p_last_n_matches int default 3
)
returns jsonb
language plpgsql
security definer
stable
as $$
declare
  v_samples jsonb;
  v_matches_found int;
begin
  if not public.current_user_can_read_player(p_player_id) then
    raise exception 'unauthorized';
  end if;
  if p_days_before < 0 or p_days_before > 14 then
    raise exception 'days_before out of range (0-14): %', p_days_before;
  end if;
  if p_last_n_matches < 1 or p_last_n_matches > 20 then
    raise exception 'last_n_matches out of range (1-20): %', p_last_n_matches;
  end if;

  with recent_matches as (
    select date as match_date
    from public.daily_inputs
    where player_id = p_player_id
      and payload->'session'->>'session_type' = 'match'
    order by date desc
    limit p_last_n_matches
  ),
  targets as (
    select
      rm.match_date,
      (rm.match_date - p_days_before)::date as target_date
    from recent_matches rm
  ),
  samples as (
    select
      t.match_date,
      t.target_date,
      di.payload is not null as has_data,
      -- Internal load
      nullif(di.payload->'internal_load'->>'rpe', '')::numeric as rpe,
      nullif(di.payload->'internal_load'->>'duration_min', '')::numeric as duration_min,
      di.payload->'session'->>'session_type' as session_type,
      di.srpe_au,
      -- External load (GPS)
      nullif(di.payload->'external_load'->>'total_distance_m', '')::numeric as total_distance_m,
      nullif(di.payload->'external_load'->>'hsr_distance_m', '')::numeric as hsr_distance_m,
      nullif(di.payload->'external_load'->>'sprint_distance_m', '')::numeric as sprint_distance_m,
      nullif(di.payload->'external_load'->>'acd_load', '')::numeric as acd_load,
      -- WHOOP
      coalesce(
        nullif(di.payload->'whoop'->>'hrv_value_ms', '')::numeric,
        nullif(di.payload->'whoop'->>'hrv_rmssd_ms', '')::numeric
      ) as hrv_ms,
      nullif(di.payload->'whoop'->>'resting_hr_bpm', '')::numeric as rhr_bpm,
      nullif(di.payload->'whoop'->>'recovery_score', '')::numeric as recovery_score,
      nullif(di.payload->'whoop'->>'sleep_performance', '')::numeric as sleep_performance,
      di.whoop_day_strain_load,
      -- Wellness 자가입력
      coalesce(nullif(di.payload->'whoop'->>'sleep_hours', '')::numeric, nullif(di.payload->'apple_health'->>'sleep_hours', '')::numeric, nullif(di.payload->'samsung_health'->>'sleep_hours', '')::numeric, nullif(di.payload->'wearable'->>'sleep_hours', '')::numeric, nullif(di.payload->'wellness_self_report'->>'sleep_hours', '')::numeric) as self_sleep_hours,
      nullif(di.payload->'wellness_self_report'->>'mood', '')::numeric as mood,
      nullif(di.payload->'wellness_self_report'->>'muscle_soreness', '')::numeric as muscle_soreness,
      nullif(di.payload->'wellness_self_report'->>'stress', '')::numeric as stress,
      di.wellness_score,
      -- 부상
      coalesce(di.injury_reported, false) as injury_reported,
      di.payload->'pain_areas' as pain_areas
    from targets t
    left join public.daily_inputs di
      on di.player_id = p_player_id and di.date = t.target_date
  )
  select
    jsonb_agg(
      jsonb_build_object(
        'match_date', match_date,
        'target_date', target_date,
        'has_data', has_data,
        'session_type', session_type,
        'rpe', rpe,
        'duration_min', duration_min,
        'srpe_au', srpe_au,
        'total_distance_m', total_distance_m,
        'hsr_distance_m', hsr_distance_m,
        'sprint_distance_m', sprint_distance_m,
        'acd_load', acd_load,
        'hrv_ms', hrv_ms,
        'rhr_bpm', rhr_bpm,
        'recovery_score', recovery_score,
        'sleep_performance', sleep_performance,
        'whoop_day_strain_load', whoop_day_strain_load,
        'self_sleep_hours', self_sleep_hours,
        'mood', mood,
        'muscle_soreness', muscle_soreness,
        'stress', stress,
        'wellness_score', wellness_score,
        'injury_reported', injury_reported,
        'pain_areas', pain_areas
      ) order by match_date desc
    ),
    count(*)
  into v_samples, v_matches_found
  from samples;

  return jsonb_build_object(
    'player_id', p_player_id,
    'days_before', p_days_before,
    'last_n_matches', p_last_n_matches,
    'matches_found', coalesce(v_matches_found, 0),
    'samples', coalesce(v_samples, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_metrics_before_matches(text, int, int) from public;
grant execute on function public.get_metrics_before_matches(text, int, int) to authenticated, service_role;

-- 검증:
--   select public.get_metrics_before_matches('A-Minjun', 3, 3);
--   select public.get_metrics_before_matches('A-Minjun', 1, 2);
