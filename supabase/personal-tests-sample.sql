-- A-Minjun 테스트 샘플 (6그룹 × 11+ 테스트 타입, 다중 metric raw_data)
-- 적용: supabase/personal-tests.sql 먼저 적용 후 실행.
-- 히스토리 3~5회 측정 · 각 metric 점진 향상 + 일부 하락 (Nordic/Hip 비대칭 등)

delete from public.test_events
 where player_id = 'A-Minjun';

do $$
declare
  t date := (now() at time zone 'Asia/Seoul')::date;
begin
  -- ─── 유산소 ─────────────────────────────
  insert into public.test_events (player_id, date, test_type, raw_data) values
    ('A-Minjun', t - 170, '30-15_IFT',  jsonb_build_object('vIFT_kmh', 18.5, 'vIFT_ms', 5.14)),
    ('A-Minjun', t - 100, '30-15_IFT',  jsonb_build_object('vIFT_kmh', 19.0, 'vIFT_ms', 5.28)),
    ('A-Minjun', t -  30, '30-15_IFT',  jsonb_build_object('vIFT_kmh', 19.5, 'vIFT_ms', 5.42));

  insert into public.test_events (player_id, date, test_type, raw_data) values
    ('A-Minjun', t - 160, '5min_run',   jsonb_build_object('distance_m', 1420, 'MAS_kmh', 17.0)),
    ('A-Minjun', t -  80, '5min_run',   jsonb_build_object('distance_m', 1480, 'MAS_kmh', 17.6)),
    ('A-Minjun', t -  20, '5min_run',   jsonb_build_object('distance_m', 1540, 'MAS_kmh', 18.3));

  insert into public.test_events (player_id, date, test_type, raw_data) values
    ('A-Minjun', t - 150, 'YoYo_IR2',   jsonb_build_object('distance_m',  920, 'VO2max', 54.2)),
    ('A-Minjun', t -  60, 'YoYo_IR2',   jsonb_build_object('distance_m', 1080, 'VO2max', 56.8)),
    ('A-Minjun', t -  10, 'YoYo_IR2',   jsonb_build_object('distance_m', 1240, 'VO2max', 58.1));

  -- ─── Hip ────────────────────────────────
  insert into public.test_events (player_id, date, test_type, raw_data) values
    ('A-Minjun', t - 165, 'Hip_Abduction', jsonb_build_object('left_n', 135, 'right_n', 128, 'asymmetry_pct', 5.4)),
    ('A-Minjun', t - 100, 'Hip_Abduction', jsonb_build_object('left_n', 140, 'right_n', 134, 'asymmetry_pct', 4.5)),
    ('A-Minjun', t -  30, 'Hip_Abduction', jsonb_build_object('left_n', 145, 'right_n', 142, 'asymmetry_pct', 2.1));

  insert into public.test_events (player_id, date, test_type, raw_data) values
    ('A-Minjun', t - 165, 'Hip_Adduction', jsonb_build_object('left_n', 118, 'right_n', 112, 'asymmetry_pct', 5.4)),
    ('A-Minjun', t - 100, 'Hip_Adduction', jsonb_build_object('left_n', 122, 'right_n', 116, 'asymmetry_pct', 5.2)),
    ('A-Minjun', t -  30, 'Hip_Adduction', jsonb_build_object('left_n', 124, 'right_n', 115, 'asymmetry_pct', 7.8));

  -- ─── Hamstring ─────────────────────────
  insert into public.test_events (player_id, date, test_type, raw_data) values
    ('A-Minjun', t - 170, 'Nordic', jsonb_build_object('left_n', 280, 'right_n', 275, 'asymmetry_pct', 1.8)),
    ('A-Minjun', t - 120, 'Nordic', jsonb_build_object('left_n', 275, 'right_n', 265, 'asymmetry_pct', 3.7)),
    ('A-Minjun', t -  60, 'Nordic', jsonb_build_object('left_n', 268, 'right_n', 250, 'asymmetry_pct', 7.2)),
    ('A-Minjun', t -  15, 'Nordic', jsonb_build_object('left_n', 260, 'right_n', 240, 'asymmetry_pct', 8.3));

  insert into public.test_events (player_id, date, test_type, raw_data) values
    ('A-Minjun', t - 170, 'ISO_Prone', jsonb_build_object('left_n', 240, 'right_n', 236, 'asymmetry_pct', 1.7)),
    ('A-Minjun', t -  90, 'ISO_Prone', jsonb_build_object('left_n', 245, 'right_n', 240, 'asymmetry_pct', 2.1)),
    ('A-Minjun', t -  20, 'ISO_Prone', jsonb_build_object('left_n', 248, 'right_n', 242, 'asymmetry_pct', 2.5));

  -- ─── Jump ──────────────────────────────
  insert into public.test_events (player_id, date, test_type, raw_data) values
    ('A-Minjun', t - 180, 'CMJ', jsonb_build_object('jump_height_cm', 36.0, 'peak_force_n', 2100, 'eur_pct', 78)),
    ('A-Minjun', t - 120, 'CMJ', jsonb_build_object('jump_height_cm', 37.2, 'peak_force_n', 2240, 'eur_pct', 82)),
    ('A-Minjun', t -  60, 'CMJ', jsonb_build_object('jump_height_cm', 39.4, 'peak_force_n', 2380, 'eur_pct', 85)),
    ('A-Minjun', t -  15, 'CMJ', jsonb_build_object('jump_height_cm', 40.5, 'peak_force_n', 2460, 'eur_pct', 87));

  insert into public.test_events (player_id, date, test_type, raw_data) values
    ('A-Minjun', t - 170, 'SJ', jsonb_build_object('jump_height_cm', 32.0, 'peak_force_n', 2050, 'eur_pct', 72)),
    ('A-Minjun', t -  80, 'SJ', jsonb_build_object('jump_height_cm', 33.5, 'peak_force_n', 2190, 'eur_pct', 76)),
    ('A-Minjun', t -  20, 'SJ', jsonb_build_object('jump_height_cm', 34.8, 'peak_force_n', 2280, 'eur_pct', 79));

  -- ─── IMTP ──────────────────────────────
  insert into public.test_events (player_id, date, test_type, raw_data) values
    ('A-Minjun', t - 160, 'IMTP', jsonb_build_object('peak_force_n', 2600, 'rsimod', 0.38, 'dsi', 0.80)),
    ('A-Minjun', t -  80, 'IMTP', jsonb_build_object('peak_force_n', 2720, 'rsimod', 0.40, 'dsi', 0.82)),
    ('A-Minjun', t -  20, 'IMTP', jsonb_build_object('peak_force_n', 2800, 'rsimod', 0.42, 'dsi', 0.85));

  -- ─── 스피드 ──────────────────────────────
  insert into public.test_events (player_id, date, test_type, raw_data) values
    ('A-Minjun', t - 175, '30m_sprint', jsonb_build_object('t5m_s', 1.08, 't10m_s', 1.78, 'total_s', 4.25)),
    ('A-Minjun', t -  90, '30m_sprint', jsonb_build_object('t5m_s', 1.06, 't10m_s', 1.74, 'total_s', 4.15)),
    ('A-Minjun', t -  15, '30m_sprint', jsonb_build_object('t5m_s', 1.04, 't10m_s', 1.71, 'total_s', 4.08));

  insert into public.test_events (player_id, date, test_type, raw_data) values
    ('A-Minjun', t - 170, '40m_sprint', jsonb_build_object('t5m_s', 1.08, 't10m_s', 1.78, 'total_s', 5.52)),
    ('A-Minjun', t -  85, '40m_sprint', jsonb_build_object('t5m_s', 1.05, 't10m_s', 1.72, 'total_s', 5.42)),
    ('A-Minjun', t -  25, '40m_sprint', jsonb_build_object('t5m_s', 1.03, 't10m_s', 1.69, 'total_s', 5.33));
end $$;

-- 확인
--  select public.get_personal_tests('A-Minjun', 365);
