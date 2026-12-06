-- Strive Athlete Monitor — PERSONAL DATA 샘플 (A-Minjun, 최근 10일)
-- 경기주간 전형 패턴: 월(회복) → 화(training) → 수(기술) → 목(training) → 금(기술) → 토(경기) → 일(회복) → ...
-- 히트맵에서 보여줄 색:
--   - 토(경기) · 목(training 고강도) → 부하 급증 (보라)
--   - 경기 다음날(일) → HRV ↓ RHR ↑ 수면 ↓ (주의/위험)
--   - 평소 → 초록
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

-- A-Minjun 기존 10일치 daily_inputs 삭제 후 재삽입 (안전)
delete from public.daily_inputs
 where player_id = 'A-Minjun'
   and date between (now() at time zone 'Asia/Seoul')::date - 10
                and (now() at time zone 'Asia/Seoul')::date;

-- 오늘 기준 D-9 ~ D-0 (10일)
do $$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_offs int[]            := array[-9,-8,-7,-6,-5,-4,-3,-2,-1, 0];
  v_types text[]          := array['recovery','training','technical','training','technical','match','recovery','gym','training','training'];
  v_rpes  int[]           := array[3,         6,         5,          7,         5,          8,      3,         5,    6,         6];
  v_durs  int[]           := array[40,        75,        70,         90,        65,         95,     35,        55,   75,        80];
  v_tds   int[]           := array[2800,      6100,      4800,       8200,      4500,       9700,   2200,      1800, 6400,      6700];
  v_hsrs  int[]           := array[150,       420,       280,        680,       270,        950,    100,       80,   500,       540];
  v_sprs  int[]           := array[0,         180,       80,         310,       70,         480,    0,         40,   220,       240];
  v_maxvs numeric[]       := array[18.5,      28.2,      24.1,       30.6,      23.8,       32.4,   17.2,      19.1, 28.9,      29.3];
  v_accs  int[]           := array[12,        64,        38,         84,        34,         98,     8,         20,   60,        66];
  v_decs  int[]           := array[11,        60,        36,         80,        32,         94,     8,         18,   58,        64];
  v_hrvs  numeric[]       := array[52.4,      48.1,      46.8,       44.2,      47.3,       45.6,   28.5,      34.2, 40.1,      43.6];
  v_rhrs  int[]           := array[52,        54,        55,         57,        56,         58,     68,        64,   60,        58];
  v_slps  numeric[]       := array[8.2,       7.6,       7.9,        6.4,       7.5,        6.1,    5.4,       7.8,  7.6,       7.9];
  v_wells numeric[]       := array[8.5,       7.8,       8.0,        7.2,       7.9,        7.5,    5.6,       7.0,  7.8,       8.0];
  v_i int;
  v_date date;
begin
  for v_i in 1..10 loop
    v_date := v_today + v_offs[v_i];
    insert into public.daily_inputs (
      player_id, date, payload, is_test_day, injury_reported,
      whoop_day_strain_load, wellness_score
    ) values (
      'A-Minjun', v_date,
      jsonb_build_object(
        'internal_load', jsonb_build_object(
          'rpe', v_rpes[v_i],
          'duration_min', v_durs[v_i],
          'session_type', v_types[v_i]
        ),
        'session', jsonb_build_object(
          'session_type', v_types[v_i]
        ),
        'external_load', jsonb_build_object(
          'total_distance_m', v_tds[v_i],
          'hsr_distance_m',   v_hsrs[v_i],
          'sprint_distance_m',v_sprs[v_i],
          'max_velocity_kph', v_maxvs[v_i],
          'acc_count',        v_accs[v_i],
          'dec_count',        v_decs[v_i],
          'acd_load',         v_tds[v_i] * 0.3
        ),
        'apple_health', jsonb_build_object(
          'hrv_sdnn_ms',    v_hrvs[v_i],
          'resting_hr_bpm', v_rhrs[v_i],
          'sleep_hours',    v_slps[v_i],
          'recorded_at', (v_date::timestamp + interval '7 hours')::text
        )
      ),
      false,
      false,
      v_tds[v_i] * 0.002,       -- whoop_day_strain_load
      v_wells[v_i]              -- wellness_score (0~10)
    );
  end loop;
end $$;

-- fc-strive 팀 샘플 경기 1건 — 토요일 경기 (D-4) 를 match_schedule 에도 등록
insert into public.match_schedule (team_id, match_date, kickoff_time, opponent, home_away, competition, venue, result, notes)
values (
  'fc-strive',
  ((now() at time zone 'Asia/Seoul')::date - 4)::date,
  '15:00',
  '지난 상대팀',
  'home',
  '리그',
  '중앙공원 A구장',
  'W 2-1',
  '승리 — 다음 경기 전 회복 패턴 관찰용 샘플'
)
on conflict do nothing;

-- 확인
--  select date, (payload->'internal_load'->>'session_type') as type,
--         (payload->'apple_health'->>'hrv_sdnn_ms') as hrv,
--         (payload->'external_load'->>'total_distance_m') as td
--   from public.daily_inputs where player_id = 'A-Minjun'
--   order by date desc limit 12;
