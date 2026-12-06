-- Strive Athlete Monitor — SCHEDULE 샘플 데이터 (e2e 검증용)
-- 전제: supabase/schedule.sql 먼저 적용.
-- 효과:
--   - fc-strive: 이번 달 + 다음 달 경기 2건 + 1주 훈련 플랜
--   - personal-SoloKim: 이번 달 경기 1건 + 1주 개인 훈련 플랜

-- =========================================================================
-- 기존 샘플 정리 (idempotent 재실행 지원)
-- =========================================================================
delete from public.match_schedule where team_id in ('fc-strive', 'personal-SoloKim');
delete from public.training_plan  where team_id in ('fc-strive', 'personal-SoloKim');

-- =========================================================================
-- fc-strive: 경기 2건 (이번 주말 + 2주 뒤)
-- =========================================================================
insert into public.match_schedule (team_id, match_date, kickoff_time, opponent, home_away, competition, venue, notes) values
  ('fc-strive',
   (date_trunc('week', (now() at time zone 'Asia/Seoul')::date) + interval '5 days')::date,
   '15:00',
   'FC Rival',
   'home',
   'K3 리그',
   '중앙공원 A구장',
   '중요 리그 경기 — 컨디션 피크 맞추기'),
  ('fc-strive',
   (date_trunc('week', (now() at time zone 'Asia/Seoul')::date) + interval '19 days')::date,
   '19:30',
   '상대팀 B',
   'away',
   'FA컵 16강',
   '원정 구장',
   null);

-- fc-strive 1주 훈련 플랜 (월~일, 월·수·목 훈련 · 화 보강 · 금 회복 · 토 경기 · 일 휴식)
with wk as (
  select date_trunc('week', (now() at time zone 'Asia/Seoul')::date)::date as mon
)
insert into public.training_plan (team_id, plan_date, session_type, title, duration_min, planned_rpe, description)
select 'fc-strive', (wk.mon + d.day_offset)::date, d.session_type, d.title, d.duration_min, d.planned_rpe, d.description
from wk,
     (values
       (0::int, 'training'::text, '전술 훈련'::text, 90::int, 6::int, '포지셔닝 · 빌드업 패턴'::text),
       (1,     'gym',      '하체 근력',       60,  5,  'Squat · RDL · Nordic 2세트'),
       (2,     'technical','기술 훈련',       75,  5,  '크로싱 · 피니싱 집중'),
       (3,     'training', '풀 세션',         95,  7,  '세트플레이 + 11v11 스캐무'),
       (4,     'recovery', '회복 세션',       40,  3,  '폼롤링 · 가동성 · 산책형 조깅'),
       (5,     'match',    '리그 경기',       90,  8,  'FC Rival 전 (홈)'),
       (6,     'rest',     '휴식',            null, null, '완전 휴식 — 능동적 회복 자율')
     ) as d(day_offset, session_type, title, duration_min, planned_rpe, description);

-- =========================================================================
-- personal-SoloKim: 이번 주 다음 주말 개인 경기 + 1주 개인 훈련
-- =========================================================================
insert into public.match_schedule (team_id, match_date, kickoff_time, opponent, home_away, competition, venue, notes) values
  ('personal-SoloKim',
   (date_trunc('week', (now() at time zone 'Asia/Seoul')::date) + interval '13 days')::date,
   '14:00',
   '동호회 토너먼트',
   'neutral',
   '동호회 리그',
   '시민구장',
   '첫 대회 출전 — 밸런스 유지');

-- 개인 훈련 플랜 (월·화·목·토 훈련 + 수·금 회복 + 일 휴식)
with wk as (
  select date_trunc('week', (now() at time zone 'Asia/Seoul')::date)::date as mon
)
insert into public.training_plan (team_id, plan_date, session_type, title, duration_min, planned_rpe, description)
select 'personal-SoloKim', (wk.mon + d.day_offset)::date, d.session_type, d.title, d.duration_min, d.planned_rpe, d.description
from wk,
     (values
       (0::int, 'training'::text, '유산소 러닝'::text,     45::int, 5::int, 'Zone 2 지속'::text),
       (1,     'gym',      '전신 근력',         50,  6,  'Push/Pull/Legs 복합 3세트'),
       (2,     'recovery', '회복 걷기',         30,  2,  '가벼운 산책 + 스트레칭'),
       (3,     'training', '인터벌',            40,  7,  '400m x 6회'),
       (4,     'recovery', '요가·모빌리티',      30,  2,  '가동성 중심 30분'),
       (5,     'training', '지구력 러닝',        60,  6,  'Zone 3 지속 60분'),
       (6,     'rest',     '휴식',              null, null, '완전 휴식')
     ) as d(day_offset, session_type, title, duration_min, planned_rpe, description);

-- =========================================================================
-- 확인 쿼리 (주석)
-- =========================================================================
--  select public.get_month_schedule('fc-strive',       to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM'));
--  select public.get_month_schedule('personal-SoloKim', to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM'));
