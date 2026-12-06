-- Strive Athlete Monitor — AI 쿼리 로그 테이블
-- 적용 전제: schema.sql + rls.sql 적용 완료
-- 목적: 매 질문을 자산화 → 어떤 질문이 많이/못 풀리는지 분석 → 다음 semantic 함수 우선순위 결정.
--
-- Phase 9-1차 피드백 루프 인프라.
-- 다음 단계 (옵션): 👍👎 평점 column 추가 (Phase 9-2차), 주간 디gest (Phase 9-3차).

create table if not exists public.ai_query_log (
  id uuid primary key default gen_random_uuid(),

  -- 요청 식별
  question text not null,
  player_id text,
  role text,                  -- 'coach'|'player'|'parent'|'medical'
  enable_text_to_sql boolean not null default false,

  -- 응답 메타
  mode text,                  -- 'claude' | 'mock'
  auth_context text,          -- 'user_jwt' | 'service_role_fallback'
  iterations int,
  stop_reason text,
  input_tokens int,
  output_tokens int,

  -- 상세 (분석용)
  tool_calls jsonb,           -- [{name, input, result_preview, is_error}]
  final_text text,

  -- 에러 케이스
  http_status int,
  error_code text,
  error_message text,

  created_at timestamptz not null default now()
);

create index if not exists idx_ai_query_log_created on public.ai_query_log(created_at desc);
create index if not exists idx_ai_query_log_player on public.ai_query_log(player_id, created_at desc);
create index if not exists idx_ai_query_log_tool on public.ai_query_log((tool_calls->0->>'name'));

-- =========================================================================
-- RLS
--   • anon + authenticated : insert 만 가능 (앱/Edge Function 에서 로그 기록)
--   • select/update/delete : service_role 만 (Supabase SQL Editor 를 통한 분석)
-- =========================================================================
alter table public.ai_query_log enable row level security;

drop policy if exists "ai_query_log insert all" on public.ai_query_log;
create policy "ai_query_log insert all" on public.ai_query_log
  for insert with check (true);

-- select 는 정책 없음 → anon/authenticated 거부, service_role 는 bypass.

-- =========================================================================
-- 조회 예시 (service_role 로 실행)
-- =========================================================================
-- 최근 20개:
--   select created_at, player_id, question, mode, iterations,
--          (tool_calls->0->>'name') as first_tool,
--          substring(final_text from 1 for 120) as preview
--   from public.ai_query_log
--   order by created_at desc limit 20;
--
-- Tool 별 빈도:
--   select tool_call->>'name' as tool, count(*) as n
--   from public.ai_query_log, jsonb_array_elements(tool_calls) as tool_call
--   group by 1 order by n desc;
--
-- '데이터 없음' 류 (text-to-sql 로 간 짧은 응답):
--   select question, final_text from public.ai_query_log
--   where final_text ilike '%데이터가%없%' or final_text ilike '%측정 없음%'
--   order by created_at desc limit 20;
--
-- 토큰 비용 집계 (Sonnet 4.6 기준 대략 $0.003/1K in · $0.015/1K out):
--   select date_trunc('day', created_at) as day,
--          count(*) as queries,
--          sum(input_tokens) as in_tok,
--          sum(output_tokens) as out_tok,
--          round((sum(input_tokens)*0.000003 + sum(output_tokens)*0.000015)::numeric, 3) as est_usd
--   from public.ai_query_log group by 1 order by 1 desc;
