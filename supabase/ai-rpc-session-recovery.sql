-- Strive Athlete Monitor — get_session_recovery_pattern RPC
-- 세션 (daily_inputs 의 internal_load.session_type) ↔ 다음날 회복 지표 (HRV/RHR/수면/wellness) pairing 평균.
-- 코치 대시보드의 "세션 분석 카드" + AI 자연어 쿼리 둘 다 소스로 사용.
-- 적용: Supabase SQL Editor 에서 전체 실행 (idempotent).

create or replace function public.get_session_recovery_pattern(
  p_player  text,
  p_days    integer default 30
)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_today date := (now() at time zone public.app_timezone())::date;
  v_from  date := v_today - greatest(p_days, 7);
  v_result jsonb;
begin
  -- 권한: coach_of_team(player) OR player 본인 OR service_role
  if not public.current_user_can_read_player(p_player) then
    return jsonb_build_object(
      'ok', false,
      'error', 'forbidden_player',
      'message', '권한 없음 (팀 코치 또는 본인만 조회 가능)'
    );
  end if;

  -- 세션 → 다음날 회복 pairing CTE
  with base as (
    select di.date,
           coalesce(
             nullif(di.payload->'internal_load'->>'session_type', ''),
             nullif(di.payload->'session'->>'session_type', '')
           ) as session_type,
           di.srpe_au,
           (di.payload->'internal_load'->>'rpe')::numeric      as rpe,
           (di.payload->'internal_load'->>'duration_min')::numeric as duration_min,
           di.injury_reported
      from public.daily_inputs di
     where di.player_id = p_player
       and di.date between v_from and v_today
       and coalesce(
             nullif(di.payload->'internal_load'->>'session_type', ''),
             nullif(di.payload->'session'->>'session_type', '')
           ) is not null
  ),
  nextday as (
    -- 다음날 회복 지표 — whoop → apple_health → samsung_health → wearable 폴백 (기기 우선순위)
    select di.date,
           coalesce(
             (di.payload->'whoop'->>'hrv_rmssd_ms')::numeric,
             (di.payload->'whoop'->>'hrv_sdnn_ms')::numeric,
             (di.payload->'apple_health'->>'hrv_sdnn_ms')::numeric,
             (di.payload->'samsung_health'->>'hrv_rmssd_ms')::numeric,
             (di.payload->'wearable'->>'hrv_ms')::numeric
           ) as hrv_ms,
           coalesce(
             (di.payload->'whoop'->>'resting_hr_bpm')::numeric,
             (di.payload->'apple_health'->>'resting_hr_bpm')::numeric,
             (di.payload->'samsung_health'->>'resting_hr_bpm')::numeric,
             (di.payload->'wearable'->>'resting_hr_bpm')::numeric
           ) as rhr_bpm,
           coalesce(
             (di.payload->'whoop'->>'sleep_hours')::numeric,
             (di.payload->'apple_health'->>'sleep_hours')::numeric,
             (di.payload->'samsung_health'->>'sleep_hours')::numeric,
             (di.payload->'wearable'->>'sleep_hours')::numeric,
             (di.payload->'wellness_self_report'->>'sleep_hours')::numeric
           ) as sleep_hours,
           di.wellness_score
      from public.daily_inputs di
     where di.player_id = p_player
       and di.date between v_from and v_today + 1
  ),
  pairs as (
    select b.date       as session_date,
           b.session_type,
           b.rpe,
           b.duration_min,
           b.srpe_au,
           b.injury_reported,
           n.hrv_ms      as next_hrv_ms,
           n.rhr_bpm     as next_rhr_bpm,
           n.sleep_hours as next_sleep_hours,
           n.wellness_score as next_wellness
      from base b
      left join nextday n on n.date = b.date + 1
  ),
  baseline as (
    -- 선수 전체 기간 평균 (Δ 계산 기준선)
    select avg(hrv_ms)       as avg_hrv,
           avg(rhr_bpm)      as avg_rhr,
           avg(sleep_hours)  as avg_sleep,
           avg(wellness_score) as avg_wellness
      from nextday
     where hrv_ms is not null or rhr_bpm is not null or sleep_hours is not null
  ),
  by_type as (
    select p.session_type,
           count(*) as session_count,
           avg(p.next_hrv_ms)    - (select avg_hrv from baseline)   as hrv_delta,
           avg(p.next_rhr_bpm)   - (select avg_rhr from baseline)   as rhr_delta,
           avg(p.next_sleep_hours) - (select avg_sleep from baseline) as sleep_delta,
           avg(p.next_wellness)  - (select avg_wellness from baseline) as wellness_delta,
           avg(p.srpe_au) as avg_srpe
      from pairs p
     where p.next_hrv_ms is not null
        or p.next_rhr_bpm is not null
        or p.next_sleep_hours is not null
     group by p.session_type
  ),
  recent as (
    -- 최근 5세션 상세 (세션 카드 "최근 세션들" 섹션)
    select jsonb_agg(
             jsonb_build_object(
               'session_date',  to_char(p.session_date, 'YYYY-MM-DD'),
               'session_type',  p.session_type,
               'rpe',           p.rpe,
               'duration_min',  p.duration_min,
               'srpe_au',       p.srpe_au,
               'next_hrv_ms',   p.next_hrv_ms,
               'next_rhr_bpm',  p.next_rhr_bpm,
               'next_sleep_hours', p.next_sleep_hours,
               'next_wellness', p.next_wellness,
               'injury_reported', p.injury_reported
             )
             order by p.session_date desc
           ) as recent_sessions
      from (
        select * from pairs
        order by session_date desc
        limit 5
      ) p
  ),
  patterns as (
    select jsonb_agg(
             jsonb_build_object(
               'session_type',    session_type,
               'session_count',   session_count,
               'avg_srpe',        round(avg_srpe::numeric, 1),
               'hrv_delta_ms',    round(hrv_delta::numeric, 2),
               'rhr_delta_bpm',   round(rhr_delta::numeric, 2),
               'sleep_delta_h',   round(sleep_delta::numeric, 2),
               'wellness_delta',  round(wellness_delta::numeric, 2)
             )
             order by session_count desc
           ) as patterns
      from by_type
  )
  select jsonb_build_object(
    'ok',           true,
    'player',       p_player,
    'window_days',  p_days,
    'from_date',    to_char(v_from, 'YYYY-MM-DD'),
    'to_date',      to_char(v_today, 'YYYY-MM-DD'),
    'baseline',     (select jsonb_build_object(
                       'hrv_ms',       round((select avg_hrv from baseline)::numeric, 2),
                       'rhr_bpm',      round((select avg_rhr from baseline)::numeric, 2),
                       'sleep_hours',  round((select avg_sleep from baseline)::numeric, 2),
                       'wellness',     round((select avg_wellness from baseline)::numeric, 2)
                     )),
    'patterns',     coalesce((select patterns from patterns), '[]'::jsonb),
    'recent_sessions', coalesce((select recent_sessions from recent), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_session_recovery_pattern(text, integer) from public, anon;
grant execute on function public.get_session_recovery_pattern(text, integer) to authenticated, service_role;

-- =========================================================================
-- 사용 예 (주석)
-- =========================================================================
--  select public.get_session_recovery_pattern('A-Minjun', 30);
--
--  기대 응답 구조:
--  {
--    ok: true,
--    player: 'A-Minjun',
--    window_days: 30,
--    from_date, to_date,
--    baseline: { hrv_ms, rhr_bpm, sleep_hours, wellness },
--    patterns: [
--      { session_type: 'match',    session_count: 3, avg_srpe: 540, hrv_delta_ms: -4.1, rhr_delta_bpm: +3.2, sleep_delta_h: -0.4, wellness_delta: -0.6 },
--      { session_type: 'training', session_count: 8, avg_srpe: 320, hrv_delta_ms: -1.1, rhr_delta_bpm: +0.8, sleep_delta_h: -0.1, wellness_delta: -0.2 },
--      { session_type: 'gym',      session_count: 4, avg_srpe: 180, hrv_delta_ms: +0.8, rhr_delta_bpm: -0.3, sleep_delta_h: +0.2, wellness_delta: +0.1 }
--    ],
--    recent_sessions: [
--      { session_date: '2026-11-29', session_type: 'training', rpe: 7, duration_min: 90, srpe_au: 630,
--        next_hrv_ms: 22.1, next_rhr_bpm: 68, next_sleep_hours: 6.8, next_wellness: null, injury_reported: false }
--    ]
--  }
