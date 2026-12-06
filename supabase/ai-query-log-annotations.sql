-- Strive Athlete Monitor — ai_query_log 에 annotation 컬럼 추가 (Phase 9-2차)
-- 적용 전제: ai-query-log.sql 적용 완료.
--
-- UI (AI Lab) 가 질문 직후 로그 row 를 업데이트 할 수 있도록:
--   rating          : -1 (나쁨) / 0 (중립) / 1 (좋음), null = 미평가
--   expected_answer : 코치가 기대한 답 (서술형)
--   expected_tool   : 어떤 tool/semantic 함수가 쓰였어야 하는지
--   notes           : 자유 메모 ("이 질문 자주 와요" 등)
--   annotated_at    : 피드백 저장 시각
--   annotated_by    : 선택 — 누가 평가했는지 (없으면 null)

alter table public.ai_query_log
  add column if not exists rating smallint,
  add column if not exists expected_answer text,
  add column if not exists expected_tool text,
  add column if not exists notes text,
  add column if not exists annotated_at timestamptz,
  add column if not exists annotated_by text;

-- rating check 제약
alter table public.ai_query_log
  drop constraint if exists ai_query_log_rating_check;
alter table public.ai_query_log
  add constraint ai_query_log_rating_check check (rating in (-1, 0, 1));

-- annotation 여부로 빠르게 필터
create index if not exists idx_ai_query_log_annotated
  on public.ai_query_log(annotated_at desc)
  where annotated_at is not null;

-- 저평점/미해결 질문 빠른 조회 인덱스
create index if not exists idx_ai_query_log_bad_rating
  on public.ai_query_log(created_at desc)
  where rating = -1;

-- =========================================================================
-- RLS 보강: annotation 업데이트는 service_role 만 (Edge Function 경유)
-- insert/select 는 기존 정책 그대로.
-- =========================================================================
-- 새로운 정책은 필요 없음 (update 정책이 없으면 기본 차단 → service_role 만 bypass).
-- 추가로 "select 특정 안전 컬럼" 을 anon 에게 허용하려면 뷰를 쓰는게 깔끔하지만
-- 지금은 Edge Function 이 service_role 로 조회해 반환하는 모델 유지.

-- =========================================================================
-- 조회 예시
-- =========================================================================
-- 미평가 최근 10개:
--   select id, created_at, question, (tool_calls->0->>'name') as first_tool
--   from public.ai_query_log where annotated_at is null
--   order by created_at desc limit 10;
--
-- 저평점 + 기대답 함께:
--   select created_at, question, final_text, expected_answer, expected_tool, notes
--   from public.ai_query_log where rating = -1 order by created_at desc;
--
-- Tool 별 평가 (좋은 비율):
--   select
--     (tool_calls->0->>'name') as tool,
--     count(*) filter (where rating = 1) as good,
--     count(*) filter (where rating = -1) as bad,
--     count(*) filter (where rating is not null) as rated
--   from public.ai_query_log group by 1 order by bad desc;
