-- Strive Athlete Monitor — Wearable 멀티소스 지원 패치
-- Phase: Apple Health 유입 (2026-11-28)
-- 적용 전제: schema.sql + rls.sql + ai-rpc-day-activity.sql + ai-rpc-morning-readiness.sql
--           + ai-rpc-metrics-before-matches.sql + ai-rpc-metric-ranking.sql + ai-rpc-player-full-context.sql
--
-- 변경 요점:
--   semantic 함수들이 HRV/RHR/Sleep 조회 시
--   payload.whoop.* (legacy) → payload.apple_health.* → payload.samsung_health.* → payload.wearable.* 순으로 fallback
--
--   HRV 우선순위:
--     1. whoop.hrv_value_ms
--     2. whoop.hrv_rmssd_ms
--     3. apple_health.hrv_sdnn_ms
--     4. wearable.hrv_ms (neutral)
--
--   RHR 우선순위:
--     1. whoop.resting_hr_bpm
--     2. apple_health.resting_hr_bpm
--     3. wearable.resting_hr_bpm
--
--   Sleep 우선순위:
--     1. whoop.sleep_performance (0-100 score)
--     2. apple_health.sleep_hours (시간, wellness_self_report.sleep_hours 와 성격 유사)
--     3. wearable.sleep_hours

-- =========================================================================
-- 1) get_day_activity — wearable 다중 소스 지원
-- =========================================================================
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
    -- HRV: whoop → apple_health → samsung_health → wearable
    'hrv_value_ms', coalesce(
      nullif(payload->'whoop'->>'hrv_value_ms', '')::numeric,
      nullif(payload->'whoop'->>'hrv_rmssd_ms', '')::numeric,
      nullif(payload->'apple_health'->>'hrv_sdnn_ms', '')::numeric,
      nullif(payload->'samsung_health'->>'hrv_rmssd_ms', '')::numeric,
      nullif(payload->'wearable'->>'hrv_ms', '')::numeric
    ),
    'hrv_source', case
      when payload->'whoop'->>'hrv_value_ms' is not null then 'whoop'
      when payload->'whoop'->>'hrv_rmssd_ms' is not null then 'whoop'
      when payload->'apple_health'->>'hrv_sdnn_ms' is not null then 'apple_health'
      when payload->'samsung_health'->>'hrv_rmssd_ms' is not null then 'samsung_health'
      when payload->'wearable'->>'hrv_ms' is not null then 'wearable'
      else null
    end,
    -- RHR: whoop → apple_health → samsung_health → wearable
    'resting_hr_bpm', coalesce(
      nullif(payload->'whoop'->>'resting_hr_bpm', '')::numeric,
      nullif(payload->'apple_health'->>'resting_hr_bpm', '')::numeric,
      nullif(payload->'samsung_health'->>'resting_hr_bpm', '')::numeric,
      nullif(payload->'wearable'->>'resting_hr_bpm', '')::numeric
    ),
    'recovery_score', nullif(payload->'whoop'->>'recovery_score', '')::numeric,
    'sleep_performance', nullif(payload->'whoop'->>'sleep_performance', '')::numeric,
    'sleep_hours', coalesce(
      nullif(payload->'whoop'->>'sleep_hours', '')::numeric, nullif(payload->'apple_health'->>'sleep_hours', '')::numeric, nullif(payload->'samsung_health'->>'sleep_hours', '')::numeric, nullif(payload->'wearable'->>'sleep_hours', '')::numeric, nullif(payload->'wellness_self_report'->>'sleep_hours', '')::numeric
    ),
    -- Apple Health 전용 필드
    'active_energy_kcal', nullif(payload->'apple_health'->>'active_energy_kcal', '')::numeric,
    'vo2_max_mlkgmin', nullif(payload->'apple_health'->>'vo2_max_mlkgmin', '')::numeric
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

-- =========================================================================
-- 2) get_morning_readiness — apple_health HRV/RHR/sleep 포함
-- =========================================================================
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

  with today_input as (
    select
      p.id as player_id, p.display_name, p.team_id, di.payload,
      di.wellness_score, di.submitted_at,
      coalesce(
        nullif(di.payload->'whoop'->>'hrv_value_ms', '')::numeric,
        nullif(di.payload->'whoop'->>'hrv_rmssd_ms', '')::numeric,
        nullif(di.payload->'apple_health'->>'hrv_sdnn_ms', '')::numeric,
        nullif(di.payload->'samsung_health'->>'hrv_rmssd_ms', '')::numeric,
        nullif(di.payload->'wearable'->>'hrv_ms', '')::numeric
      ) as hrv_ms,
      coalesce(
        nullif(di.payload->'whoop'->>'resting_hr_bpm', '')::numeric,
        nullif(di.payload->'apple_health'->>'resting_hr_bpm', '')::numeric,
        nullif(di.payload->'samsung_health'->>'resting_hr_bpm', '')::numeric,
        nullif(di.payload->'wearable'->>'resting_hr_bpm', '')::numeric
      ) as rhr_bpm,
      nullif(di.payload->'whoop'->>'recovery_score', '')::numeric as recovery_score,
      nullif(di.payload->'whoop'->>'sleep_performance', '')::numeric as sleep_perf,
      coalesce(
        nullif(di.payload->'whoop'->>'sleep_hours', '')::numeric, nullif(di.payload->'apple_health'->>'sleep_hours', '')::numeric, nullif(di.payload->'samsung_health'->>'sleep_hours', '')::numeric, nullif(di.payload->'wearable'->>'sleep_hours', '')::numeric, nullif(di.payload->'wellness_self_report'->>'sleep_hours', '')::numeric
      ) as self_sleep_hours,
      nullif(di.payload->'wellness_self_report'->>'mood', '')::numeric as mood,
      nullif(di.payload->'wellness_self_report'->>'muscle_soreness', '')::numeric as muscle_soreness,
      nullif(di.payload->'wellness_self_report'->>'stress', '')::numeric as stress,
      -- 소스 추적
      case
        when di.payload->'whoop'->>'hrv_value_ms' is not null then 'whoop'
        when di.payload->'whoop'->>'hrv_rmssd_ms' is not null then 'whoop'
        when di.payload->'apple_health'->>'hrv_sdnn_ms' is not null then 'apple_health'
        when di.payload->'samsung_health'->>'hrv_rmssd_ms' is not null then 'samsung_health'
        when di.payload->'wearable'->>'hrv_ms' is not null then 'wearable'
        else null
      end as hrv_source
    from public.players p
    left join public.daily_inputs di on di.player_id = p.id and di.date = p_date
    where (p_team_id is null or p.team_id = p_team_id)
  ),
  baselines as (
    select
      p.id as player_id,
      avg(coalesce(
        nullif(di.payload->'whoop'->>'hrv_value_ms', '')::numeric,
        nullif(di.payload->'whoop'->>'hrv_rmssd_ms', '')::numeric,
        nullif(di.payload->'apple_health'->>'hrv_sdnn_ms', '')::numeric,
        nullif(di.payload->'samsung_health'->>'hrv_rmssd_ms', '')::numeric,
        nullif(di.payload->'wearable'->>'hrv_ms', '')::numeric
      )) as hrv_baseline_7d,
      avg(coalesce(
        nullif(di.payload->'whoop'->>'resting_hr_bpm', '')::numeric,
        nullif(di.payload->'apple_health'->>'resting_hr_bpm', '')::numeric,
        nullif(di.payload->'samsung_health'->>'resting_hr_bpm', '')::numeric,
        nullif(di.payload->'wearable'->>'resting_hr_bpm', '')::numeric
      )) as rhr_baseline_7d,
      avg(nullif(di.payload->'whoop'->>'sleep_performance', '')::numeric) as sleep_perf_baseline_7d,
      avg(nullif(di.payload->'whoop'->>'recovery_score', '')::numeric) as recovery_baseline_7d,
      count(*) filter (where di.payload is not null) as baseline_sample_days
    from public.players p
    left join public.daily_inputs di on di.player_id = p.id
      and di.date between (p_date - 7) and (p_date - 1)
    where (p_team_id is null or p.team_id = p_team_id)
    group by p.id
  )
  select jsonb_agg(
    jsonb_build_object(
      'player_id', t.player_id, 'display_name', t.display_name, 'team_id', t.team_id,
      'has_data', t.payload is not null, 'submitted_at', t.submitted_at,
      'hrv_ms', t.hrv_ms, 'hrv_source', t.hrv_source,
      'hrv_baseline_7d', round(b.hrv_baseline_7d, 1),
      'hrv_delta', case when t.hrv_ms is not null and b.hrv_baseline_7d is not null
                       then round(t.hrv_ms - b.hrv_baseline_7d, 1) else null end,
      'hrv_pct_vs_baseline', case when t.hrv_ms is not null and b.hrv_baseline_7d > 0
                                  then round(100.0 * (t.hrv_ms - b.hrv_baseline_7d) / b.hrv_baseline_7d, 1)
                                  else null end,
      'rhr_bpm', t.rhr_bpm,
      'rhr_baseline_7d', round(b.rhr_baseline_7d, 1),
      'rhr_delta', case when t.rhr_bpm is not null and b.rhr_baseline_7d is not null
                        then round(t.rhr_bpm - b.rhr_baseline_7d, 1) else null end,
      'recovery_score', t.recovery_score,
      'recovery_baseline_7d', round(b.recovery_baseline_7d, 1),
      'sleep_performance', t.sleep_perf,
      'sleep_performance_baseline_7d', round(b.sleep_perf_baseline_7d, 1),
      'self_sleep_hours', t.self_sleep_hours,
      'mood', t.mood, 'muscle_soreness', t.muscle_soreness, 'stress', t.stress,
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
    'notes', 'HRV 는 다중 소스 (whoop → apple_health → samsung_health → wearable) fallback. hrv_source 필드에 실제 소스 명시.',
    'players', coalesce(v_players, '[]'::jsonb)
  );
end;
$$;

-- =========================================================================
-- get_metric_ranking — 'hrv_ms' metric 에 apple_health 추가
-- (기존 whitelist 유지, hrv_ms 경로만 확장)
-- =========================================================================
create or replace function public.get_metric_ranking(
  p_player_id text,
  p_metric text,
  p_days int default 7,
  p_direction text default 'desc',
  p_limit int default 3
)
returns jsonb
language plpgsql
security definer
stable
as $$
declare
  v_end date := current_date;
  v_start date;
  v_metric_expr text;
  v_order text;
  v_sql text;
  v_result jsonb;
begin
  if not public.current_user_can_read_player(p_player_id) then
    raise exception 'unauthorized';
  end if;
  if p_days < 1 or p_days > 90 then raise exception 'days out of range (1-90)'; end if;
  if p_limit < 1 or p_limit > 30 then raise exception 'limit out of range (1-30)'; end if;
  if lower(p_direction) not in ('asc', 'desc') then raise exception 'direction must be asc or desc'; end if;
  v_order := upper(p_direction);
  v_start := v_end - (p_days - 1);

  case p_metric
    when 'srpe_au' then v_metric_expr := 'srpe_au';
    when 'whoop_day_strain_load' then v_metric_expr := 'whoop_day_strain_load';
    when 'wellness_score' then v_metric_expr := 'wellness_score';
    when 'injury_reported' then v_metric_expr := '(case when injury_reported then 1 else 0 end)';
    when 'rpe' then v_metric_expr := '(payload->''internal_load''->>''rpe'')::numeric';
    when 'duration_min' then v_metric_expr := '(payload->''internal_load''->>''duration_min'')::numeric';
    when 'total_distance_m' then v_metric_expr := '(payload->''external_load''->>''total_distance_m'')::numeric';
    when 'hsr_distance_m' then v_metric_expr := '(payload->''external_load''->>''hsr_distance_m'')::numeric';
    when 'sprint_distance_m' then v_metric_expr := '(payload->''external_load''->>''sprint_distance_m'')::numeric';
    when 'acd_load' then v_metric_expr := '(payload->''external_load''->>''acd_load'')::numeric';
    when 'hrv_value_ms' then v_metric_expr := 'coalesce((payload->''whoop''->>''hrv_value_ms'')::numeric, (payload->''whoop''->>''hrv_rmssd_ms'')::numeric, (payload->''apple_health''->>''hrv_sdnn_ms'')::numeric, (payload->''samsung_health''->>''hrv_rmssd_ms'')::numeric, (payload->''wearable''->>''hrv_ms'')::numeric)';
    when 'hrv_ms' then v_metric_expr := 'coalesce((payload->''whoop''->>''hrv_value_ms'')::numeric, (payload->''whoop''->>''hrv_rmssd_ms'')::numeric, (payload->''apple_health''->>''hrv_sdnn_ms'')::numeric, (payload->''samsung_health''->>''hrv_rmssd_ms'')::numeric, (payload->''wearable''->>''hrv_ms'')::numeric)';
    when 'resting_hr_bpm' then v_metric_expr := 'coalesce((payload->''whoop''->>''resting_hr_bpm'')::numeric, (payload->''apple_health''->>''resting_hr_bpm'')::numeric, (payload->''samsung_health''->>''resting_hr_bpm'')::numeric, (payload->''wearable''->>''resting_hr_bpm'')::numeric)';
    when 'recovery_score' then v_metric_expr := '(payload->''whoop''->>''recovery_score'')::numeric';
    when 'sleep_performance' then v_metric_expr := '(payload->''whoop''->>''sleep_performance'')::numeric';
    when 'sleep_hours' then v_metric_expr := 'coalesce((payload->''whoop''->>''sleep_hours'')::numeric, (payload->''apple_health''->>''sleep_hours'')::numeric, (payload->''samsung_health''->>''sleep_hours'')::numeric, (payload->''wearable''->>''sleep_hours'')::numeric, (payload->''wellness_self_report''->>''sleep_hours'')::numeric)';
    when 'mood' then v_metric_expr := '(payload->''wellness_self_report''->>''mood'')::numeric';
    when 'muscle_soreness' then v_metric_expr := '(payload->''wellness_self_report''->>''muscle_soreness'')::numeric';
    when 'stress' then v_metric_expr := '(payload->''wellness_self_report''->>''stress'')::numeric';
    -- Apple Health 전용
    when 'active_energy_kcal' then v_metric_expr := '(payload->''apple_health''->>''active_energy_kcal'')::numeric';
    when 'vo2_max_mlkgmin' then v_metric_expr := '(payload->''apple_health''->>''vo2_max_mlkgmin'')::numeric';
    else raise exception 'unknown metric: %', p_metric;
  end case;

  v_sql := format(
    'select coalesce(jsonb_agg(row_to_json(t)::jsonb order by metric_value %s nulls last, date desc), ''[]''::jsonb)
     from (
       select date, %s as metric_value
       from public.daily_inputs
       where player_id = %L and date between %L and %L and %s is not null
       order by metric_value %s nulls last, date desc limit %s
     ) t',
    v_order, v_metric_expr, p_player_id, v_start, v_end, v_metric_expr, v_order, p_limit
  );

  execute v_sql into v_result;

  return jsonb_build_object(
    'player_id', p_player_id, 'metric', p_metric, 'direction', lower(p_direction),
    'days', p_days, 'start_date', v_start, 'end_date', v_end, 'limit', p_limit,
    'rows', v_result, 'row_count', jsonb_array_length(v_result)
  );
end;
$$;
