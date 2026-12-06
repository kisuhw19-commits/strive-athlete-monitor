# Supabase Edge Functions — ai-query

AI 자연어 쿼리 엔드포인트. Node 쪽 `packages/analysis/src/ai/http-handler.ts` 와 동일한 흐름을 Deno 로 포팅한 것.

## 구조

```
supabase/functions/
├── _shared/
│   ├── store.ts        ← EdgeSupabaseStore (RPC only, AI 전용 최소 메서드)
│   ├── tools.ts        ← SEMANTIC_TOOLS, TEXT_TO_SQL_TOOL, preValidateSql
│   ├── agent-loop.ts   ← runAiQuery, dispatchTool, buildSystemPrompt
│   └── handler.ts      ← handleAiQuery, handleAiTools (CORS · JWT 패스스루)
├── ai-query/
│   └── index.ts        ← Deno.serve 엔트리
└── deno.json           ← Deno 설정
```

## 1회 배포 셋업

### 1. Supabase CLI 설치

```bash
# macOS
brew install supabase/tap/supabase

# 설치 확인
supabase --version
```

### 2. 로그인 + 프로젝트 링크

```bash
supabase login
supabase link --project-ref zxmminqdsmyoafpudtqr
```

### 3. 비밀키 설정 (Anthropic API key)

```bash
# .env.local 에서 복사
supabase secrets set ANTHROPIC_API_KEY=sk-ant-...

# (선택) 모델 지정 — 기본 claude-sonnet-4-6
supabase secrets set ANTHROPIC_MODEL=claude-sonnet-4-6

# (선택) CORS 화이트리스트 — 기본 '*'
supabase secrets set AI_ALLOWED_ORIGINS=https://your-domain.com
```

`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` 는 Edge Function 런타임이 자동 주입.

## 배포

```bash
supabase functions deploy ai-query
```

성공하면 URL 안내:
```
https://zxmminqdsmyoafpudtqr.supabase.co/functions/v1/ai-query
```

## 검증

### 헬스체크 (Anthropic key 설정 확인)
```bash
curl https://zxmminqdsmyoafpudtqr.supabase.co/functions/v1/ai-query/health \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $SUPABASE_ANON_KEY"
# → {"ok":true,"model":"...","hasAnthropicKey":true}
```

### Tool 카탈로그
```bash
curl https://zxmminqdsmyoafpudtqr.supabase.co/functions/v1/ai-query/tools \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $SUPABASE_ANON_KEY"
```

### 질문 처리
```bash
curl -X POST https://zxmminqdsmyoafpudtqr.supabase.co/functions/v1/ai-query \
  -H "Content-Type: application/json" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $SUPABASE_ANON_KEY" \
  -d '{"question":"A-Minjun 지난 7일 이동거리","playerId":"A-Minjun","role":"coach"}'
```

## JWT 패스스루 → RLS 자동 적용

프론트엔드에서 `supabase-js` 로 로그인한 사용자의 JWT 를 그대로 `Authorization: Bearer <jwt>` 로 보내면:
1. Edge Function 이 JWT 를 검증 (기본 behavior)
2. 핸들러가 JWT 를 `EdgeSupabaseStore` 의 Bearer 로 재사용
3. Postgres 가 `auth.uid()` 로 사용자를 식별 → RLS 정책이 코치/선수/학부모/의료 권한 자동 체크

**service_role 은 Edge Function 에서 사용하지 않음** — AI 쿼리는 항상 사용자 컨텍스트 안에서 실행.

## 로컬 테스트 (선택)

Docker Desktop 필요:
```bash
supabase start  # 로컬 Supabase stack
supabase functions serve ai-query --env-file ./supabase/.env.functions
```

`.env.functions` 예시:
```
ANTHROPIC_API_KEY=sk-ant-...
ANTHROPIC_MODEL=claude-sonnet-4-6
```

로컬 URL: `http://localhost:54321/functions/v1/ai-query`

## 프론트엔드 연결

`frontend/coach-dashboard.html` 에서 엔드포인트 교체:

```html
<!-- 배포 직후 추가 -->
<script>
  window.STRIVE_AI_ENDPOINT = 'https://zxmminqdsmyoafpudtqr.supabase.co/functions/v1/ai-query';
  window.STRIVE_SUPABASE_ANON_KEY = '<sb_publishable_... anon key>';
</script>
```

브라우저 fetch 에서 `apikey` + `Authorization` 헤더를 anon key 로 전송하도록 UI 가 자동 처리.

## 비용 · 성능

- Claude Sonnet 4.6, 일반 질문 1000-1500 tokens in / 300-600 out
- Edge Function cold start ~400ms, warm ~50ms + Claude API latency 1-3s
- Anthropic 비용 (50명, 일 20질문): 월 ~$30 (`agents/ai-query-architecture.md` 참조)

## 질문 로그 조회 (Phase 9-1차)

`ai_query_log` 테이블 — 모든 AI 쿼리가 자동 기록됨 (fire-and-forget, 응답 레이턴시 영향 없음).

### 최근 20개 질문
```sql
select created_at, player_id, question, mode, iterations,
       (tool_calls->0->>'name') as first_tool,
       substring(final_text from 1 for 120) as preview
from public.ai_query_log
order by created_at desc limit 20;
```

### Tool 별 빈도
```sql
select tool_call->>'name' as tool, count(*) as n
from public.ai_query_log, jsonb_array_elements(tool_calls) as tool_call
group by 1 order by n desc;
```

### '데이터 없음' 류 응답 (추가 tool 후보)
```sql
select question, final_text from public.ai_query_log
where final_text ilike '%데이터가%없%' or final_text ilike '%측정 없음%'
order by created_at desc limit 20;
```

### 일별 토큰 비용 추정
```sql
select date_trunc('day', created_at) as day, count(*) as queries,
       sum(input_tokens) as in_tok, sum(output_tokens) as out_tok,
       round((sum(input_tokens)*0.000003 + sum(output_tokens)*0.000015)::numeric, 3) as est_usd
from public.ai_query_log group by 1 order by 1 desc;
```

## 롤백

```bash
supabase functions list                              # 버전 확인
supabase functions deploy ai-query --no-verify-jwt   # 또는 이전 코드로 재배포
```
