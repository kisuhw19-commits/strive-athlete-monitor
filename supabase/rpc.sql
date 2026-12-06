-- Strive Athlete Monitor — Postgres RPC 함수
-- 적용 전제: supabase/schema.sql + supabase/rls.sql 적용 완료
-- 함수들은 security definer 로 정의 (RLS 와 상호작용) + 안전을 위해 입력 player_id 에 대한 권한 체크 포함
--
-- SupabasePlayerDataStore 가 호출하는 RPC:
--   get_history_series / get_flag_signals / has_recent_test_within_30d
--   get_latest_test_snapshots / get_days_accumulated / get_resting_hr_baseline

-- =========================================================================
-- helper: 권한 체크 (조회자가 _player_id 접근 가능?)
-- =========================================================================
-- current_user_can_read_player() 는 rls.sql 에서 정의됨.

-- =========================================================================
-- 1. get_history_series — 28일 시계열 조립
-- =========================================================================
create or replace function public.get_history_series(
  p_player_id text,
  p_end_date date,
  p_days int default 28
)
returns jsonb
language plpgsql
security definer
stable
as $$
declare
  v_start date := p_end_date - (p_days - 1);
  v_dates date[];
  v_duration numeric[];
  v_srpe numeric[];
  v_acd numeric[];
  v_hsr_sprint numeric[];
  v_whoop_load numeric[];
  v_rmssd numeric[];
begin
  if not public.current_user_can_read_player(p_player_id) then
    raise exception 'unauthorized: % cannot read player %', auth.uid(), p_player_id;
  end if;

  -- 날짜 range 생성 (가장 오래된 날 → 가장 최근)
  select array_agg(d order by d)
  into v_dates
  from generate_series(v_start, p_end_date, interval '1 day') d;

  -- 각 지표를 LEFT JOIN 으로 매칭. 없는 날짜는 null.
  select
    array_agg((di.payload->'internal_load'->>'duration_min')::numeric order by d),
    array_agg(di.srpe_au order by d),
    array_agg((di.payload->'external_load'->>'acd_load')::numeric order by d),
    array_agg(
      coalesce((di.payload->'external_load'->>'hsr_distance_m')::numeric, 0)
      + coalesce((di.payload->'external_load'->>'sprint_distance_m')::numeric, 0)
      order by d
    ),
    array_agg(di.whoop_day_strain_load order by d),
    array_agg(
      coalesce(
        (di.payload->'whoop'->>'hrv_value_ms')::numeric,
        (di.payload->'whoop'->>'hrv_rmssd_ms')::numeric
      ) order by d
    )
  into v_duration, v_srpe, v_acd, v_hsr_sprint, v_whoop_load, v_rmssd
  from unnest(v_dates) d
  left join public.daily_inputs di
    on di.player_id = p_player_id and di.date = d;

  return jsonb_build_object(
    'internal_duration_min', to_jsonb(v_duration),
    'srpe_au', to_jsonb(v_srpe),
    'gps_acd_load', to_jsonb(v_acd),
    'gps_hsr_sprint', to_jsonb(v_hsr_sprint),
    'whoop_day_strain_load', to_jsonb(v_whoop_load),
    'rmssd_history', to_jsonb(v_rmssd)
  );
end;
$$;

-- =========================================================================
-- 2. get_flag_signals — 플래그 집계용 시계열
-- =========================================================================
create or replace function public.get_flag_signals(
  p_player_id text,
  p_end_date date,
  p_days int default 28
)
returns jsonb
language plpgsql
security definer
stable
as $$
declare
  v_start date := p_end_date - (p_days - 1);
  v_dates date[];
  v_sleep_perf numeric[];
  v_rhr numeric[];
  v_recovery numeric[];
  v_wellness numeric[];
  v_self_sleep numeric[];
  v_hrv_triggered boolean[];
  v_danger boolean[];
begin
  if not public.current_user_can_read_player(p_player_id) then
    raise exception 'unauthorized';
  end if;

  select array_agg(d order by d) into v_dates
  from generate_series(v_start, p_end_date, interval '1 day') d;

  select
    array_agg((di.payload->'whoop'->>'sleep_performance')::numeric order by d),
    array_agg((di.payload->'whoop'->>'resting_hr_bpm')::numeric order by d),
    array_agg((di.payload->'whoop'->>'recovery_score')::numeric order by d),
    array_agg(di.wellness_score order by d),
    array_agg((di.payload->'wellness_self_report'->>'sleep_hours')::numeric order by d),
    array_agg(
      case
        when dr.hrv_vs_baseline_delta is not null
         and (dr.report->'computed'->>'hrv_swc_ln')::numeric is not null
        then dr.hrv_vs_baseline_delta < -(dr.report->'computed'->>'hrv_swc_ln')::numeric
        else false
      end order by d
    ),
    array_agg(
      coalesce(dr.has_danger_flag, false) or coalesce(di.injury_reported, false) order by d
    )
  into v_sleep_perf, v_rhr, v_recovery, v_wellness, v_self_sleep, v_hrv_triggered, v_danger
  from unnest(v_dates) d
  left join public.daily_inputs di on di.player_id = p_player_id and di.date = d
  left join public.daily_reports dr on dr.player_id = p_player_id and dr.date = d;

  return jsonb_build_object(
    'sleep_performance_history', to_jsonb(v_sleep_perf),
    'resting_hr_history', to_jsonb(v_rhr),
    'whoop_recovery_history', to_jsonb(v_recovery),
    'wellness_score_history', to_jsonb(v_wellness),
    'self_sleep_hours_history', to_jsonb(v_self_sleep),
    'hrv_daily_triggered_history', to_jsonb(v_hrv_triggered),
    'danger_days_bitmap', to_jsonb(v_danger)
  );
end;
$$;

-- =========================================================================
-- 3. has_recent_test_within_30d
-- =========================================================================
create or replace function public.has_recent_test_within_30d(
  p_player_id text,
  p_end_date date
)
returns boolean
language plpgsql
security definer
stable
as $$
begin
  if not public.current_user_can_read_player(p_player_id) then
    raise exception 'unauthorized';
  end if;
  return exists(
    select 1 from public.test_events
    where player_id = p_player_id
      and date between (p_end_date - 30) and p_end_date
  );
end;
$$;

-- =========================================================================
-- 4. get_latest_test_snapshots
-- =========================================================================
create or replace function public.get_latest_test_snapshots(
  p_player_id text,
  p_end_date date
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
    raise exception 'unauthorized';
  end if;
  select jsonb_agg(
           jsonb_build_object(
             'test_type', test_type,
             'latest_value', latest_value,
             'measured_at', date
           )
         )
  into v_result
  from (
    select distinct on (test_type)
      test_type, latest_value, date
    from public.test_events
    where player_id = p_player_id
      and date <= p_end_date
      and latest_value is not null
      and test_type in ('CMJ', 'Nordic', '30m_sprint', 'IMTP')
    order by test_type, date desc
  ) t;
  return coalesce(v_result, '[]'::jsonb);
end;
$$;

-- =========================================================================
-- 5. get_days_accumulated — first daily input → endDate 까지 일수
-- =========================================================================
create or replace function public.get_days_accumulated(
  p_player_id text,
  p_end_date date
)
returns int
language plpgsql
security definer
stable
as $$
declare
  v_first date;
begin
  if not public.current_user_can_read_player(p_player_id) then
    raise exception 'unauthorized';
  end if;
  select min(date) into v_first
  from public.daily_inputs
  where player_id = p_player_id and date <= p_end_date;
  if v_first is null then return 0; end if;
  return (p_end_date - v_first) + 1;
end;
$$;

-- =========================================================================
-- 6. get_resting_hr_baseline — 당일 제외 과거 N일 평균
-- =========================================================================
create or replace function public.get_resting_hr_baseline(
  p_player_id text,
  p_end_date date,
  p_window_days int default 14
)
returns numeric
language plpgsql
security definer
stable
as $$
declare
  v_avg numeric;
begin
  if not public.current_user_can_read_player(p_player_id) then
    raise exception 'unauthorized';
  end if;
  select avg((payload->'whoop'->>'resting_hr_bpm')::numeric)
  into v_avg
  from public.daily_inputs
  where player_id = p_player_id
    and date between (p_end_date - p_window_days) and (p_end_date - 1)
    and (payload->'whoop'->>'resting_hr_bpm')::numeric > 0;
  return v_avg;  -- null if no data
end;
$$;

-- =========================================================================
-- (추후) AI 자연어 쿼리용 semantic 함수들 — 예시
--   get_distance_stats(player, start, end) returns jsonb
--   get_hrv_on_days_before_matches(player, days_before, last_n) returns jsonb
--   get_flag_trend(player, flag_type, days) returns jsonb
-- =========================================================================
