-- Strive Athlete Monitor — AI 자연어 쿼리 검증용 seed
-- 적용 전제: seed.sql 적용 완료 (A-Minjun 선수 존재)
-- 이 파일을 적용하면:
--   • 지난 7일 total_distance_m — get_distance_stats 검증용
--   • 지난 3경기 (session_type='match') + 각 경기 2일전 HRV — get_hrv_on_days_before_matches 검증용

-- =========================================================================
-- 1. 지난 7일 (오늘 포함 아님) — total_distance_m 다양한 값
-- =========================================================================
insert into public.daily_inputs (player_id, date, payload, injury_reported, is_test_day) values
  ('A-Minjun', current_date - 1, '{
    "internal_load":{"rpe":6,"duration_min":60,"session_type":"field"},
    "external_load":{"total_distance_m":5800,"acd_load":1800,"hsr_distance_m":350},
    "session":{"session_type":"field"}
  }'::jsonb, false, false),
  ('A-Minjun', current_date - 2, '{
    "internal_load":{"rpe":8,"duration_min":90,"session_type":"field"},
    "external_load":{"total_distance_m":8200,"acd_load":2400,"hsr_distance_m":620},
    "session":{"session_type":"field"}
  }'::jsonb, false, false),
  ('A-Minjun', current_date - 3, '{
    "internal_load":{"rpe":5,"duration_min":50,"session_type":"recovery"},
    "external_load":{"total_distance_m":3200,"acd_load":1200,"hsr_distance_m":120},
    "session":{"session_type":"recovery"}
  }'::jsonb, false, false),
  ('A-Minjun', current_date - 4, '{
    "internal_load":{"rpe":7,"duration_min":75,"session_type":"field"},
    "external_load":{"total_distance_m":7100,"acd_load":2100,"hsr_distance_m":480},
    "session":{"session_type":"field"}
  }'::jsonb, false, false),
  ('A-Minjun', current_date - 5, '{
    "internal_load":{"rpe":6,"duration_min":65,"session_type":"field"},
    "external_load":{"total_distance_m":6300,"acd_load":1900,"hsr_distance_m":380},
    "session":{"session_type":"field"}
  }'::jsonb, false, false)
on conflict (player_id, date) do update set payload = excluded.payload;

-- =========================================================================
-- 2. 지난 3경기 + 각 경기 2일전 HRV
--    오늘 기준 match 날짜: -7, -14, -21일
--    각 경기 2일 전 (= -9, -16, -23일) 에 HRV 데이터 삽입
-- =========================================================================
insert into public.daily_inputs (player_id, date, payload, injury_reported, is_test_day) values
  -- 경기 -7일 전
  ('A-Minjun', current_date - 7, '{
    "internal_load":{"rpe":9,"duration_min":95,"session_type":"match"},
    "external_load":{"total_distance_m":10200,"acd_load":2900,"hsr_distance_m":920},
    "session":{"session_type":"match"},
    "whoop":{"day_strain":18,"hrv_rmssd_ms":48,"resting_hr_bpm":58}
  }'::jsonb, false, false),
  -- 경기 2일 전 (= -9일) → HRV 56
  ('A-Minjun', current_date - 9, '{
    "internal_load":{"rpe":4,"duration_min":45,"session_type":"recovery"},
    "external_load":{"total_distance_m":3000,"acd_load":1100},
    "session":{"session_type":"recovery"},
    "whoop":{"hrv_rmssd_ms":56,"hrv_value_ms":56.2,"resting_hr_bpm":54}
  }'::jsonb, false, false),

  -- 경기 -14일 전
  ('A-Minjun', current_date - 14, '{
    "internal_load":{"rpe":9,"duration_min":95,"session_type":"match"},
    "external_load":{"total_distance_m":9800,"acd_load":2800,"hsr_distance_m":880},
    "session":{"session_type":"match"},
    "whoop":{"day_strain":17,"hrv_rmssd_ms":45,"resting_hr_bpm":57}
  }'::jsonb, false, false),
  -- 경기 2일 전 (= -16일) → HRV 없음 (null 리턴 확인용)
  -- 데이터 없이 비워두기 → 샘플에서 hrv_ms=null

  -- 경기 -21일 전
  ('A-Minjun', current_date - 21, '{
    "internal_load":{"rpe":9,"duration_min":95,"session_type":"match"},
    "external_load":{"total_distance_m":10500,"acd_load":3000,"hsr_distance_m":950},
    "session":{"session_type":"match"},
    "whoop":{"day_strain":19,"hrv_rmssd_ms":50,"resting_hr_bpm":59}
  }'::jsonb, false, false),
  -- 경기 2일 전 (= -23일) → HRV 62
  ('A-Minjun', current_date - 23, '{
    "internal_load":{"rpe":5,"duration_min":55,"session_type":"field"},
    "external_load":{"total_distance_m":4500,"acd_load":1500},
    "session":{"session_type":"field"},
    "whoop":{"hrv_rmssd_ms":62,"hrv_value_ms":61.8,"resting_hr_bpm":53}
  }'::jsonb, false, false)
on conflict (player_id, date) do update set payload = excluded.payload;

-- =========================================================================
-- 검증 쿼리 예시
-- =========================================================================
-- select * from public.get_distance_stats('A-Minjun', current_date - 6, current_date - 1);
-- select * from public.get_hrv_on_days_before_matches('A-Minjun', 2, 3);
