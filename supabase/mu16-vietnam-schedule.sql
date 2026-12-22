-- Strive Athlete Monitor — MU16 국외 4차 소집훈련 (베트남) 일정 데이터
-- 2026-12-08 ~ 12-16, 베트남 현지
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent — 동일 날짜/타이틀 중복 insert 방지).

-- =========================================================================
-- Step 1 — training_plan 에 session_time 컬럼 추가 (아직 없으면)
-- =========================================================================
alter table public.training_plan
  add column if not exists session_time time;

-- get_my_week_schedule 의 정의는 player-week-schedule.sql 하나로 합쳤다 (2026-12-23).

-- 데이터 입력은 코치 대시보드 SCHEDULE 탭에서 직접 수행.
-- 이 파일은 스키마 변경만 반영.
