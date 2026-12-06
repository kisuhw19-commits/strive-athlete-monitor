-- Strive Athlete Monitor — 초기 테스트 데이터 seed
-- 적용 방법: Supabase SQL Editor 에서 실행 (service_role 로 자동 실행됨 → RLS bypass)
-- 또는 service_role key 로 PostgREST 호출.
--
-- 이 seed 는 데모 선수 5명(A~E) + 팀 1개 + 최소 config 생성. auth.users 와 team_members 는
-- Supabase Auth 대시보드에서 생성 후 별도 insert 하거나, 이 파일 하단 블록을 활성화.

-- =========================================================================
-- 팀 1개 (team_id 는 자유 문자열)
-- =========================================================================

-- =========================================================================
-- 선수 5명 (demo/run-demo.ts 와 동일 ID)
-- =========================================================================
insert into public.players (id, display_name, team_id, position) values
  ('A-Minjun',  '김민준', 'fc-strive', 'MF'),
  ('B-Chanhee', '이찬희', 'fc-strive', 'FW'),
  ('C-Jihoo',   '박지후', 'fc-strive', 'DF'),
  ('D-Mongyu',  '강몽규', 'fc-strive', 'MF'),
  ('E-Woosung', '정우성', 'fc-strive', 'GK')
on conflict (id) do nothing;

-- =========================================================================
-- Player configs (wearable_source 분화)
-- =========================================================================
insert into public.player_configs (player_id, config) values
  ('A-Minjun',  '{"periodization_model":"TP","wearable_source":"whoop"}'::jsonb),
  ('B-Chanhee', '{"periodization_model":"FP","wearable_source":"garmin"}'::jsonb),
  ('C-Jihoo',   '{"periodization_model":"Concurrent","wearable_source":"apple_health"}'::jsonb),
  ('D-Mongyu',  '{}'::jsonb),
  ('E-Woosung', '{}'::jsonb)
on conflict (player_id) do update set config = excluded.config;

-- =========================================================================
-- (선택) 최근 30일 내 테스트 이벤트 1개 — T3 선수의 Tier 판정에 필요
-- =========================================================================
insert into public.test_events (player_id, date, test_type, raw_data) values
  ('A-Minjun', (current_date - 20), 'CMJ',    '{"latest_value":38}'::jsonb),
  ('D-Mongyu', (current_date - 15), 'CMJ',    '{"latest_value":32}'::jsonb)
on conflict do nothing;

-- =========================================================================
-- (선택) 샘플 선수 하루치 입력 1건 — 연결 테스트용
-- =========================================================================
insert into public.daily_inputs (player_id, date, payload, injury_reported, is_test_day)
values (
  'A-Minjun',
  current_date,
  '{
    "internal_load": {"rpe":7,"duration_min":70,"session_type":"field"},
    "external_load": {"acd_load":2000,"hsr_distance_m":420},
    "whoop": {"day_strain":14,"hrv_rmssd_ms":42,"resting_hr_bpm":55}
  }'::jsonb,
  false,
  false
) on conflict (player_id, date) do update set payload = excluded.payload;

-- =========================================================================
-- (옵션) Auth 셋업 안내 — 이 부분은 Supabase Auth 대시보드에서
-- =========================================================================
-- 1. Authentication → Users → Add user (email / password)
--    예: coach@test.local / player-a@test.local
-- 2. 아래 insert 를 사용자 UUID 로 교체 후 실행:
--
--   insert into public.team_members (user_id, team_id, role, player_id) values
--     ('<coach-uuid>',   'fc-strive', 'coach',  null),
--     ('<player-a-uuid>','fc-strive', 'player', 'A-Minjun');
--
-- 3. 이후 JWT 로 로그인하면 RLS 가 자동으로 권한 체크.

-- =========================================================================
-- 검증 쿼리 (service_role 로 실행)
-- =========================================================================
-- select count(*) as players_count from public.players;        -- 5
-- select count(*) as configs_count from public.player_configs; -- 5
-- select count(*) as tests_count   from public.test_events;    -- 2
-- select count(*) as inputs_count  from public.daily_inputs;   -- 1
