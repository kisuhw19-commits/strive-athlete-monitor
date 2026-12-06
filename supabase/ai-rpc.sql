-- Strive Athlete Monitor — AI 자연어 쿼리 semantic RPC 함수
-- 적용 전제: schema.sql + rls.sql + rpc.sql 적용 완료
-- 설계 문서: agents/ai-query-architecture.md
--
-- Phase 7-1차: 사용자 예시 두 개를 1:1 로 매칭
--   예시 1: "지난 7일 동안의 총 이동거리 평균과 편차를 알려줘"
--         → get_distance_stats(player, start_date, end_date)
--   예시 2: "지난 3경기를 준비하는 주에서 경기 2일전들의 HRV값을 알려줘"
--         → get_hrv_on_days_before_matches(player, days_before, last_n_matches)

-- =========================================================================
-- 1. get_distance_stats — 기간 내 총 이동거리 통계
--    대응 자연어 예: "지난 7일 평균 이동거리", "11월 동안 편차", "원정 주간 min/max"
-- =========================================================================
-- 반환 형태 (jsonb):
-- {
--   "player_id": "A-Minjun",
--   "start_date": "2026-11-17",
--   "end_date": "2026-11-23",
--   "sample_count": 6,                -- 데이터 있는 날 수
--   "missing_days": 1,                -- 범위 내 데이터 없는 날 수
--   "avg_m": 2143.5,
--   "stddev_m": 420.1,
--   "min_m": 1200,
--   "max_m": 2800,
--   "p25_m": 1950,
--   "p75_m": 2400,
--   "sum_m": 12861,
--   "unit": "meters"
-- }
create or replace function public.get_distance_stats(
  p_player_id text,
  p_start_date date,
  p_end_date date
)
returns jsonb
language plpgsql
security definer
stable
as $$
declare
  v_result jsonb;
  v_total_days int;
begin
  if not public.current_user_can_read_player(p_player_id) then
    raise exception 'unauthorized: % cannot read player %', auth.uid(), p_player_id;
  end if;

  if p_start_date > p_end_date then
    raise exception 'invalid range: start_date % > end_date %', p_start_date, p_end_date;
  end if;

  v_total_days := (p_end_date - p_start_date) + 1;

  with distances as (
    select
      (payload->'external_load'->>'total_distance_m')::numeric as dist_m
    from public.daily_inputs
    where player_id = p_player_id
      and date between p_start_date and p_end_date
      and (payload->'external_load'->>'total_distance_m') is not null
  )
  select jsonb_build_object(
    'player_id', p_player_id,
    'start_date', p_start_date,
    'end_date', p_end_date,
    'sample_count', count(*),
    'missing_days', greatest(v_total_days - count(*), 0),
    'avg_m', round(avg(dist_m)::numeric, 2),
    'stddev_m', round(stddev_samp(dist_m)::numeric, 2),
    'min_m', min(dist_m),
    'max_m', max(dist_m),
    'p25_m', percentile_cont(0.25) within group (order by dist_m),
    'p75_m', percentile_cont(0.75) within group (order by dist_m),
    'sum_m', sum(dist_m),
    'unit', 'meters'
  ) into v_result
  from distances;

  return v_result;
end;
$$;

-- =========================================================================
-- 2. get_hrv_on_days_before_matches — 최근 N경기 전 D일자 HRV
--    대응 자연어: "지난 3경기를 준비하는 주에서 경기 2일전들의 HRV"
--    로직:
--      1) daily_inputs.payload->'session'->>'session_type' = 'match' 로 match 일 식별
--      2) 최신 match_date 기준 상위 last_n_matches 개
--      3) 각 match_date - days_before 일자의 HRV (hrv_value_ms, 폴백 hrv_rmssd_ms) 조회
-- =========================================================================
-- 반환 형태 (jsonb):
-- {
--   "player_id": "A-Minjun",
--   "days_before": 2,
--   "last_n_matches": 3,
--   "matches_found": 3,
--   "samples": [
--     { "match_date": "2026-11-15", "target_date": "2026-11-13", "hrv_ms": 56.2 },
--     { "match_date": "2026-11-08", "target_date": "2026-11-06", "hrv_ms": null },
--     { "match_date": "2026-11-01", "target_date": "2026-10-30", "hrv_ms": 61.8 }
--   ],
--   "avg_hrv_ms": 59.0,
--   "unit": "ms"
-- }
create or replace function public.get_hrv_on_days_before_matches(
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
  v_avg numeric;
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
      coalesce(
        (di.payload->'whoop'->>'hrv_value_ms')::numeric,
        (di.payload->'whoop'->>'hrv_rmssd_ms')::numeric
      ) as hrv_ms
    from targets t
    left join public.daily_inputs di
      on di.player_id = p_player_id and di.date = t.target_date
  )
  select
    jsonb_agg(
      jsonb_build_object(
        'match_date', match_date,
        'target_date', target_date,
        'hrv_ms', hrv_ms
      )
      order by match_date desc
    ),
    count(*),
    round(avg(hrv_ms)::numeric, 2)
  into v_samples, v_matches_found, v_avg
  from samples;

  return jsonb_build_object(
    'player_id', p_player_id,
    'days_before', p_days_before,
    'last_n_matches', p_last_n_matches,
    'matches_found', coalesce(v_matches_found, 0),
    'samples', coalesce(v_samples, '[]'::jsonb),
    'avg_hrv_ms', v_avg,
    'unit', 'ms'
  );
end;
$$;

-- =========================================================================
-- (예정) 2차 semantic 함수들 — agents/ai-query-architecture.md 참조
--   get_load_percentile(player, metric, today)
--   get_prescription_history(player, days)
--   get_flag_history(player, flag_type, days)
--   get_team_summary_at_date(team_id, date)
--   get_training_volume_by_session_type(player, start, end)
--   get_injury_days_last_90d(player)
-- =========================================================================
