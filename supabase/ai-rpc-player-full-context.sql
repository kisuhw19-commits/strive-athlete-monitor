-- Strive Athlete Monitor — Player Full Context RPC
-- 적용 전제: schema.sql + rls.sql + rpc.sql + ai-rpc-day-activity.sql 적용 완료.
--
-- 로그 분석 (2026-11-28, 👍 평가):
--   "A-Minjun 오늘 데이터 보면 보강운동 뭘 하는게 좋을까?"
--   사용자 메모: "티어에 따라 GPS데이터가 있으면 GPS데이터를 보고 볼륨과 강도가
--   평소보다 어떘는지 비교 분석 후 지금처럼 부상 상태 체크, 다음날 일정까지
--   체크해서 보강운동을 제시해주면 좋겠어"
--
-- → 복합 질문용. 오늘 + 추세 + 처방 이력 + 부상 이력 한 번에 반환.
--    Claude 가 이 jsonb 받아 "보강운동 추천" 류 open-ended 응답 가능.

create or replace function public.get_player_full_context(
  p_player_id text,
  p_date date default null
)
returns jsonb
language plpgsql
security definer
stable
as $$
declare
  v_date date := coalesce(p_date, current_date);
  v_player jsonb;
  v_config jsonb;
  v_today jsonb;
  v_last7 jsonb;
  v_last14 jsonb;
  v_last_prescriptions jsonb;
  v_injuries_30d jsonb;
  v_latest_tests jsonb;
  v_last_matches jsonb;
  v_days_since_last_match int;
  v_week_summary jsonb;
begin
  if not public.current_user_can_read_player(p_player_id) then
    raise exception 'unauthorized';
  end if;

  -- 선수 메타
  select to_jsonb(p) into v_player
  from (
    select id as player_id, display_name, team_id, position, birthdate
    from public.players where id = p_player_id
  ) p;

  select config into v_config
  from public.player_configs where player_id = p_player_id;

  -- 오늘 activity (get_day_activity 재사용)
  v_today := public.get_day_activity(p_player_id, v_date);

  -- 지난 7일 요약 (평균/합계)
  with d as (
    select
      (payload->'internal_load'->>'rpe')::numeric as rpe,
      (payload->'internal_load'->>'duration_min')::numeric as dur,
      srpe_au,
      (payload->'external_load'->>'total_distance_m')::numeric as dist,
      (payload->'external_load'->>'hsr_distance_m')::numeric as hsr,
      coalesce(
        (payload->'whoop'->>'hrv_value_ms')::numeric,
        (payload->'whoop'->>'hrv_rmssd_ms')::numeric
      ) as hrv_ms,
      (payload->'whoop'->>'resting_hr_bpm')::numeric as rhr,
      (payload->'whoop'->>'recovery_score')::numeric as recovery,
      (payload->'whoop'->>'sleep_performance')::numeric as sleep_perf,
      injury_reported
    from public.daily_inputs
    where player_id = p_player_id and date between v_date - 7 and v_date - 1
  )
  select jsonb_build_object(
    'window_days', 7,
    'sample_count', count(*),
    'avg_rpe', round(avg(rpe), 2),
    'avg_duration_min', round(avg(dur), 1),
    'avg_srpe_au', round(avg(srpe_au), 1),
    'total_distance_m', sum(dist),
    'total_hsr_m', sum(hsr),
    'avg_hrv_ms', round(avg(hrv_ms), 1),
    'avg_rhr_bpm', round(avg(rhr), 1),
    'avg_recovery_score', round(avg(recovery), 1),
    'avg_sleep_performance', round(avg(sleep_perf), 1),
    'injury_days', count(*) filter (where injury_reported)
  ) into v_last7 from d;

  -- 지난 14일 요약 (평균만)
  with d as (
    select
      (payload->'internal_load'->>'rpe')::numeric as rpe,
      srpe_au,
      (payload->'external_load'->>'total_distance_m')::numeric as dist,
      injury_reported
    from public.daily_inputs
    where player_id = p_player_id and date between v_date - 14 and v_date - 1
  )
  select jsonb_build_object(
    'window_days', 14,
    'sample_count', count(*),
    'avg_rpe', round(avg(rpe), 2),
    'avg_srpe_au', round(avg(srpe_au), 1),
    'total_distance_m', sum(dist),
    'injury_days', count(*) filter (where injury_reported)
  ) into v_last14 from d;

  -- 최근 7일 처방 이력
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'date', date,
      'tier', tier,
      'confidence', confidence,
      'prescription_state', prescription_state,
      'medical_consult_recommended', medical_consult_recommended,
      'acwr_rolling', acwr_rolling,
      'rationale', report->'prescription'->>'rationale'
    ) order by date desc
  ), '[]'::jsonb)
  into v_last_prescriptions
  from public.daily_reports
  where player_id = p_player_id and date between v_date - 7 and v_date;

  -- 지난 30일 부상 이력
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'date', date,
      'pain_areas', payload->'pain_areas'
    ) order by date desc
  ), '[]'::jsonb)
  into v_injuries_30d
  from public.daily_inputs
  where player_id = p_player_id
    and date between v_date - 30 and v_date
    and injury_reported;

  -- 최근 5경기 (session_type='match') + days_ago
  with m as (
    select date,
           (v_date - date) as days_ago,
           (payload->'internal_load'->>'rpe')::numeric as rpe,
           srpe_au,
           (payload->'external_load'->>'total_distance_m')::numeric as dist
    from public.daily_inputs
    where player_id = p_player_id
      and payload->'session'->>'session_type' = 'match'
      and date <= v_date
    order by date desc limit 5
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'date', date, 'days_ago', days_ago,
      'rpe', rpe, 'srpe_au', srpe_au, 'total_distance_m', dist
    ) order by date desc
  ), '[]'::jsonb) into v_last_matches from m;

  select (v_date - max(date)) into v_days_since_last_match
  from public.daily_inputs
  where player_id = p_player_id
    and payload->'session'->>'session_type' = 'match'
    and date <= v_date;

  -- 이번 주 (date 포함 월~일) 요약
  with w as (
    select date,
           (payload->'session'->>'session_type') as session_type,
           (payload->'internal_load'->>'rpe')::numeric as rpe,
           srpe_au,
           injury_reported
    from public.daily_inputs
    where player_id = p_player_id
      and date between (v_date - ((extract(isodow from v_date)::int - 1)))
                   and (v_date - ((extract(isodow from v_date)::int - 1)) + 6)
  )
  select jsonb_build_object(
    'week_start', (v_date - ((extract(isodow from v_date)::int - 1))),
    'week_end', (v_date - ((extract(isodow from v_date)::int - 1)) + 6),
    'sessions_count', count(*),
    'match_count', count(*) filter (where session_type = 'match'),
    'avg_rpe', round(avg(rpe), 2),
    'total_srpe_au', round(sum(srpe_au), 1),
    'injury_days', count(*) filter (where injury_reported),
    'days_with_input', (
      select coalesce(jsonb_agg(date order by date), '[]'::jsonb)
      from w
    )
  ) into v_week_summary from w;

  -- 최신 테스트 스냅샷
  select coalesce(jsonb_agg(
    jsonb_build_object('test_type', test_type, 'latest_value', latest_value, 'measured_at', date)
    order by date desc
  ), '[]'::jsonb)
  into v_latest_tests
  from (
    select distinct on (test_type) test_type, latest_value, date
    from public.test_events
    where player_id = p_player_id and date <= v_date and latest_value is not null
    order by test_type, date desc
  ) t;

  return jsonb_build_object(
    'player', coalesce(v_player, jsonb_build_object('player_id', p_player_id)),
    'config', coalesce(v_config, '{}'::jsonb),
    'date', v_date,
    'today', v_today,
    'last_7d_summary', v_last7,
    'last_14d_summary', v_last14,
    'last_5_matches', v_last_matches,
    'days_since_last_match', v_days_since_last_match,
    'current_week_summary', v_week_summary,
    'recent_prescriptions', v_last_prescriptions,
    'injuries_last_30d', v_injuries_30d,
    'latest_test_snapshots', v_latest_tests,
    'notes', 'scheduled_matches 는 미래 일정 데이터 모델 신설 전까지 미제공 (현재는 과거 경기만 제공).'
  );
end;
$$;

revoke all on function public.get_player_full_context(text, date) from public;
grant execute on function public.get_player_full_context(text, date) to authenticated, service_role;

-- 검증:
--   select public.get_player_full_context('A-Minjun');
--   select public.get_player_full_context('A-Minjun', '2026-11-25');
