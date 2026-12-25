-- Strive Athlete Monitor — 기상 컨디션 (morning readiness) semantic 함수
-- 적용 전제: schema.sql + rls.sql + rpc.sql 적용 완료
--
-- get_morning_readiness(date, team_id?) → 선수별 raw signals + 7일 baseline 편차
--
-- 알파 설계 원칙 (사용자 피드백 2026-11-25):
--   "기상 후 컨디션을 판단하는 방법에 대한 연구가 필요" → 복합 점수를 성급하게 만들지 않는다.
--   대신 **원시 지표 + baseline 편차** 를 모두 노출 → Claude 가 해석하거나, 추후 공식 확정되면 2차 함수.
--
-- 노출 지표:
--   HRV: whoop.hrv_value_ms (폴백 hrv_rmssd_ms) + 7일 baseline (해당 날짜 제외 이전 7일 평균) + 편차
--   RHR: whoop.resting_hr_bpm + 7일 baseline + 편차 (↓가 좋음)
--   Recovery / Sleep: whoop.recovery_score, whoop.sleep_performance (WHOOP 기본 복합)
--   Wellness 자가입력: sleep_hours, mood, muscle_soreness, stress (T3)
--   제출 여부: submitted_at

create or replace function public.get_morning_readiness(
  p_date date,
  p_team_id text default null
)
returns jsonb
language plpgsql
security definer
stable
as $$
declare
  v_players jsonb;
begin
  -- 권한
  if p_team_id is null then
    if not coalesce(auth.role() = 'service_role', false) then
      raise exception 'team_id required for non-service-role access';
    end if;
  else
    if not (
      coalesce(auth.role() = 'service_role', false)
      or public.current_user_can_view_team(p_team_id)
    ) then
      raise exception 'unauthorized';
    end if;
  end if;

  with
    -- 선수별 그날 입력
    today_input as (
      select
        p.id as player_id,
        p.display_name,
        p.team_id,
        di.payload,
        di.wellness_score,
        di.submitted_at,
        coalesce(
          nullif(di.payload->'whoop'->>'hrv_value_ms', '')::numeric,
          nullif(di.payload->'whoop'->>'hrv_rmssd_ms', '')::numeric
        ) as hrv_ms,
        nullif(di.payload->'whoop'->>'resting_hr_bpm', '')::numeric as rhr_bpm,
        nullif(di.payload->'whoop'->>'recovery_score', '')::numeric as recovery_score,
        nullif(di.payload->'whoop'->>'sleep_performance', '')::numeric as sleep_perf,
        coalesce(nullif(di.payload->'whoop'->>'sleep_hours', '')::numeric, nullif(di.payload->'apple_health'->>'sleep_hours', '')::numeric, nullif(di.payload->'samsung_health'->>'sleep_hours', '')::numeric, nullif(di.payload->'wearable'->>'sleep_hours', '')::numeric, nullif(di.payload->'wellness_self_report'->>'sleep_hours', '')::numeric) as self_sleep_hours,
        nullif(di.payload->'wellness_self_report'->>'mood', '')::numeric as mood,
        nullif(di.payload->'wellness_self_report'->>'muscle_soreness', '')::numeric as muscle_soreness,
        nullif(di.payload->'wellness_self_report'->>'stress', '')::numeric as stress
      from public.players p
      left join public.daily_inputs di
        on di.player_id = p.id and di.date = p_date
      where (p_team_id is null or p.team_id = p_team_id)
    ),
    -- 선수별 7일 baseline (해당 날짜 제외 이전 7일 평균)
    baselines as (
      select
        p.id as player_id,
        avg(coalesce(
          nullif(di.payload->'whoop'->>'hrv_value_ms', '')::numeric,
          nullif(di.payload->'whoop'->>'hrv_rmssd_ms', '')::numeric
        )) as hrv_baseline_7d,
        avg(nullif(di.payload->'whoop'->>'resting_hr_bpm', '')::numeric) as rhr_baseline_7d,
        avg(nullif(di.payload->'whoop'->>'sleep_performance', '')::numeric) as sleep_perf_baseline_7d,
        avg(nullif(di.payload->'whoop'->>'recovery_score', '')::numeric) as recovery_baseline_7d,
        count(*) filter (where di.payload is not null) as baseline_sample_days
      from public.players p
      left join public.daily_inputs di
        on di.player_id = p.id
        and di.date between (p_date - 7) and (p_date - 1)
      where (p_team_id is null or p.team_id = p_team_id)
      group by p.id
    )
  select jsonb_agg(
    jsonb_build_object(
      'player_id', t.player_id,
      'display_name', t.display_name,
      'team_id', t.team_id,
      'has_data', t.payload is not null,
      'submitted_at', t.submitted_at,
      -- HRV (↑ 가 좋음)
      'hrv_ms', t.hrv_ms,
      'hrv_baseline_7d', round(b.hrv_baseline_7d, 1),
      'hrv_delta', case when t.hrv_ms is not null and b.hrv_baseline_7d is not null
                        then round(t.hrv_ms - b.hrv_baseline_7d, 1) else null end,
      'hrv_pct_vs_baseline', case when t.hrv_ms is not null and b.hrv_baseline_7d > 0
                                  then round(100.0 * (t.hrv_ms - b.hrv_baseline_7d) / b.hrv_baseline_7d, 1)
                                  else null end,
      -- RHR (↓ 가 좋음)
      'rhr_bpm', t.rhr_bpm,
      'rhr_baseline_7d', round(b.rhr_baseline_7d, 1),
      'rhr_delta', case when t.rhr_bpm is not null and b.rhr_baseline_7d is not null
                        then round(t.rhr_bpm - b.rhr_baseline_7d, 1) else null end,
      -- Recovery / sleep (WHOOP)
      'recovery_score', t.recovery_score,
      'recovery_baseline_7d', round(b.recovery_baseline_7d, 1),
      'sleep_performance', t.sleep_perf,
      'sleep_performance_baseline_7d', round(b.sleep_perf_baseline_7d, 1),
      -- Wellness 자가입력 (T3)
      'self_sleep_hours', t.self_sleep_hours,
      'mood', t.mood,
      'muscle_soreness', t.muscle_soreness,
      'stress', t.stress,
      -- 집계
      'wellness_score', t.wellness_score,
      'baseline_sample_days', b.baseline_sample_days
    ) order by t.player_id
  )
  into v_players
  from today_input t
  left join baselines b on b.player_id = t.player_id;

  return jsonb_build_object(
    'date', p_date,
    'team_id', p_team_id,
    'player_count', coalesce(jsonb_array_length(v_players), 0),
    'submitted_count', (
      select count(*) from jsonb_array_elements(coalesce(v_players, '[]'::jsonb)) r
      where (r->>'has_data')::boolean
    ),
    'notes', 'readiness composite score 는 명세 확정 전까지 미제공. raw signals 와 7d baseline 편차로 해석.',
    'players', coalesce(v_players, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_morning_readiness(date, text) from public;
grant execute on function public.get_morning_readiness(date, text) to authenticated, service_role;

-- 검증:
--   select public.get_morning_readiness(current_date);
