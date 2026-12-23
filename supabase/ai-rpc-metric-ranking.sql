-- Strive Athlete Monitor — Metric Ranking RPC
-- 적용 전제: schema.sql + rls.sql + rpc.sql 적용 완료.
-- 로그 분석 결과 (2026-11-28): "지난 10일 sleep_performance 가장 낮은 3일" 류
-- Text-to-SQL 에서 iter=5, 14K tokens 소비. 전용 함수로 iter=2 / ~3K tokens 목표.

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
  if p_days < 1 or p_days > 90 then
    raise exception 'days out of range (1-90)';
  end if;
  if p_limit < 1 or p_limit > 30 then
    raise exception 'limit out of range (1-30)';
  end if;
  if lower(p_direction) not in ('asc', 'desc') then
    raise exception 'direction must be asc or desc';
  end if;
  v_order := upper(p_direction);
  v_start := v_end - (p_days - 1);

  -- Whitelist metric → SQL 표현식 매핑 (SQL injection 방지)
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
    when 'hrv_value_ms' then v_metric_expr := 'coalesce((payload->''whoop''->>''hrv_value_ms'')::numeric, (payload->''whoop''->>''hrv_rmssd_ms'')::numeric)';
    when 'hrv_ms' then v_metric_expr := 'coalesce((payload->''whoop''->>''hrv_value_ms'')::numeric, (payload->''whoop''->>''hrv_rmssd_ms'')::numeric)';
    when 'resting_hr_bpm' then v_metric_expr := '(payload->''whoop''->>''resting_hr_bpm'')::numeric';
    when 'recovery_score' then v_metric_expr := '(payload->''whoop''->>''recovery_score'')::numeric';
    when 'sleep_performance' then v_metric_expr := '(payload->''whoop''->>''sleep_performance'')::numeric';
    when 'sleep_hours' then v_metric_expr := 'coalesce((payload->''whoop''->>''sleep_hours'')::numeric, (payload->''apple_health''->>''sleep_hours'')::numeric, (payload->''samsung_health''->>''sleep_hours'')::numeric, (payload->''wearable''->>''sleep_hours'')::numeric, (payload->''wellness_self_report''->>''sleep_hours'')::numeric)';
    when 'mood' then v_metric_expr := '(payload->''wellness_self_report''->>''mood'')::numeric';
    when 'muscle_soreness' then v_metric_expr := '(payload->''wellness_self_report''->>''muscle_soreness'')::numeric';
    when 'stress' then v_metric_expr := '(payload->''wellness_self_report''->>''stress'')::numeric';
    else raise exception 'unknown metric: %', p_metric;
  end case;

  v_sql := format(
    'select coalesce(jsonb_agg(row_to_json(t)::jsonb order by metric_value %s nulls last, date desc), ''[]''::jsonb)
     from (
       select date, %s as metric_value
       from public.daily_inputs
       where player_id = %L and date between %L and %L and %s is not null
       order by metric_value %s nulls last, date desc
       limit %s
     ) t',
    v_order, v_metric_expr, p_player_id, v_start, v_end, v_metric_expr, v_order, p_limit
  );

  execute v_sql into v_result;

  return jsonb_build_object(
    'player_id', p_player_id,
    'metric', p_metric,
    'direction', lower(p_direction),
    'days', p_days,
    'start_date', v_start,
    'end_date', v_end,
    'limit', p_limit,
    'rows', v_result,
    'row_count', jsonb_array_length(v_result)
  );
end;
$$;

revoke all on function public.get_metric_ranking(text, text, int, text, int) from public;
grant execute on function public.get_metric_ranking(text, text, int, text, int) to authenticated, service_role;

-- 검증:
--   select public.get_metric_ranking('A-Minjun', 'srpe_au', 14, 'desc', 3);
--   select public.get_metric_ranking('A-Minjun', 'sleep_performance', 10, 'asc', 3);
--   select public.get_metric_ranking('A-Minjun', 'rpe', 7, 'desc', 5);
