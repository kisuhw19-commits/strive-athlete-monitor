-- Strive Athlete Monitor — AI 자연어 쿼리용 semantic 함수 추가
-- 적용 전제: schema.sql + rls.sql + rpc.sql + ai-rpc.sql 적용 완료
--
-- get_day_activity(player, date) — "오늘 뭐 했어?" 류 결정적 응답
-- payload jsonb 내부 (internal_load, session, pain_areas) + top-level 컬럼
-- (srpe_au, wellness_score, injury_reported 등) 전부 평탄화해서 반환.

create or replace function public.get_day_activity(
  p_player_id text,
  p_date date
)
returns jsonb
language plpgsql
security definer
stable
as $$
declare
  v_result jsonb;
begin
  if not public.current_user_can_read_player(p_player_id) then
    raise exception 'unauthorized: % cannot read player %', auth.uid(), p_player_id;
  end if;

  select jsonb_build_object(
    'player_id', p_player_id,
    'date', p_date,
    'has_data', true,
    'session_type', (payload->'session'->>'session_type'),
    'rpe', nullif(payload->'internal_load'->>'rpe', '')::numeric,
    'duration_min', nullif(payload->'internal_load'->>'duration_min', '')::numeric,
    'srpe_au', srpe_au,
    'wellness_score', wellness_score,
    'whoop_day_strain_load', whoop_day_strain_load,
    'pain_areas', payload->'pain_areas',
    'injury_reported', injury_reported,
    'nordic_imbalance_pct', nordic_imbalance_pct,
    'is_test_day', is_test_day,
    'submitted_at', submitted_at,
    'total_distance_m', nullif(payload->'external_load'->>'total_distance_m', '')::numeric,
    'hsr_distance_m', nullif(payload->'external_load'->>'hsr_distance_m', '')::numeric,
    'sprint_distance_m', nullif(payload->'external_load'->>'sprint_distance_m', '')::numeric,
    'acd_load', nullif(payload->'external_load'->>'acd_load', '')::numeric,
    'hrv_value_ms', coalesce(
      nullif(payload->'whoop'->>'hrv_value_ms', '')::numeric,
      nullif(payload->'whoop'->>'hrv_rmssd_ms', '')::numeric
    ),
    'resting_hr_bpm', nullif(payload->'whoop'->>'resting_hr_bpm', '')::numeric,
    'recovery_score', nullif(payload->'whoop'->>'recovery_score', '')::numeric,
    'sleep_performance', nullif(payload->'whoop'->>'sleep_performance', '')::numeric
  ) into v_result
  from public.daily_inputs
  where player_id = p_player_id and date = p_date;

  if v_result is null then
    return jsonb_build_object(
      'player_id', p_player_id,
      'date', p_date,
      'has_data', false
    );
  end if;
  return v_result;
end;
$$;

-- 권한: service_role (내부) + authenticated (Edge Function 경유) — anon 차단
revoke all on function public.get_day_activity(text, date) from public;
grant execute on function public.get_day_activity(text, date) to authenticated, service_role;

-- 검증:
--   select public.get_day_activity('A-Minjun', current_date);
