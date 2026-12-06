# Supabase 셋업 가이드

Strive Athlete Monitor 의 BaaS 는 **Supabase (Postgres + PostgREST + Auth + Edge Functions + RLS)** 입니다.

## 1. Supabase 프로젝트 생성

1. https://supabase.com 접속 → 회원가입 / 로그인
2. **New Project**
   - Name: `strive-athlete-monitor`
   - DB Password: 안전한 비번 (저장)
   - Region: `Northeast Asia (Seoul)` 권장
   - Plan: Free (알파) → Pro $25/월 (500명 이상)
3. 프로젝트 생성 완료 후 **Project Settings → API** 에서:
   - `Project URL` (= `SUPABASE_URL`)
   - `anon public` key (= `SUPABASE_ANON_KEY`)
   - `service_role` key (= `SUPABASE_SERVICE_KEY`, 서버사이드 전용)

## 2. 스키마 적용

Supabase Dashboard → **SQL Editor** → 새 쿼리 → 아래 파일 순서대로 복붙 실행:

```
1. supabase/schema.sql    → 테이블 5종 생성
2. supabase/rls.sql       → Row-Level Security 정책
3. supabase/rpc.sql       → Postgres RPC 함수 (history / flag_signals / 등)
```

또는 Supabase CLI 사용 시:
```bash
supabase link --project-ref <ref>
supabase db push
```

## 3. 환경변수 설정

프로젝트 루트에 `.env.local` (git ignore 대상) 생성:

```bash
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_ANON_KEY=<anon_public_key>
SUPABASE_SERVICE_KEY=<service_role_key>   # 서버사이드만, 클라이언트 노출 금지
```

## 4. 어댑터 사용

```typescript
import {
  SupabasePlayerDataStore,
  supabaseConfigFromEnv,
  runDailyPipelineAsync,
} from "@strive/analysis";

const store = new SupabasePlayerDataStore(supabaseConfigFromEnv());
const report = await runDailyPipelineAsync(store, "A-Minjun", "2026-11-24", {
  internal_load: { rpe: 7, duration_min: 70 },
  external_load: { acd_load: 2000 },
  whoop: { day_strain: 14, hrv_rmssd_ms: 42 },
});
```

## 5. 권한·보안 체크리스트

- [ ] `.env.local` 을 `.gitignore` 에 추가
- [ ] `service_role` key 는 서버사이드에서만 사용 (프론트엔드 번들에 포함 금지)
- [ ] 프론트엔드는 `anon public` key + 사용자 JWT 사용 → RLS 로 자동 권한 체크
- [ ] 코치/선수/학부모 **auth.users** 생성 후 `team_members` 테이블에 role 등록
- [ ] `players.team_id` 가 올바르게 셋업돼 있어야 RLS 작동

## 6. AI 자연어 쿼리 레이어 (다음 단계)

- Supabase Edge Function 생성 → Claude Anthropic API 호출
- Tool Use 로 `/rest/v1/rpc/*` 함수 노출
- Text-to-SQL fallback: read-only Postgres user + row limit + timeout
- 자세한 설계는 `agents/sports-science-advisor.md §7.x` (추후 추가)

## 7. 알려진 제한

- **Generated columns** 는 immutable function 만 사용 가능. `computeWhoopStrainToLoad` 는 duration 폴백 체인 때문에 애플리케이션 레벨에서 계산 후 저장.
- **RLS policies** 는 완전 테스트 전까지 알파 전에 Supabase `supabase inspect` + penetration test 권장.
- **백업** 은 Free tier 7일, Pro 티어 30일. 중요 데이터는 외부 export job 권장.
