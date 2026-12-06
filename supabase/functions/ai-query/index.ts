// Supabase Edge Function — AI 자연어 쿼리 엔드포인트.
//
// 배포:
//   supabase functions deploy ai-query
//
// 로컬 실행:
//   supabase functions serve ai-query --env-file ./supabase/.env
//
// 라우트:
//   POST /functions/v1/ai-query             — 질문 처리
//   GET  /functions/v1/ai-query/tools       — 노출된 tool 카탈로그
//   GET  /functions/v1/ai-query/health      — 헬스체크
//
// 환경변수 (Supabase secrets):
//   SUPABASE_URL                 ← 자동 주입
//   SUPABASE_ANON_KEY            ← 자동 주입
//   SUPABASE_SERVICE_ROLE_KEY    ← 자동 주입
//   ANTHROPIC_API_KEY            ← 수동: supabase secrets set ANTHROPIC_API_KEY=...
//   ANTHROPIC_MODEL              ← 선택 (기본 claude-sonnet-4-6)
//   AI_ALLOWED_ORIGINS           ← 선택 ('*' 또는 쉼표 구분)

import {
  handleAiQuery,
  handleAiTools,
  handleAiFeedback,
  handleAiHistory,
  type HandlerEnv,
} from "../_shared/handler.ts";

function loadEnv(): HandlerEnv {
  const require = (k: string): string => {
    const v = Deno.env.get(k);
    if (!v) throw new Error(`missing env: ${k}`);
    return v;
  };
  return {
    SUPABASE_URL: require("SUPABASE_URL"),
    SUPABASE_ANON_KEY: require("SUPABASE_ANON_KEY"),
    SUPABASE_SERVICE_ROLE_KEY: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    ANTHROPIC_API_KEY: require("ANTHROPIC_API_KEY"),
    ANTHROPIC_MODEL: Deno.env.get("ANTHROPIC_MODEL"),
    AI_ALLOWED_ORIGINS: Deno.env.get("AI_ALLOWED_ORIGINS"),
  };
}

let cachedEnv: HandlerEnv | null = null;
function env(): HandlerEnv {
  if (cachedEnv) return cachedEnv;
  cachedEnv = loadEnv();
  return cachedEnv;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const url = new URL(req.url);
  // Supabase Edge Function 라우트: /functions/v1/<name>/<rest>
  // `url.pathname` 은 보통 `/ai-query`, `/ai-query/tools` 처럼 들어옴.
  const parts = url.pathname.split("/").filter(Boolean);
  const subroute = parts[parts.length - 1]; // 'ai-query' | 'tools' | 'health'

  try {
    if (subroute === "tools") {
      return handleAiTools(req, env());
    }
    if (subroute === "feedback") {
      return await handleAiFeedback(req, env());
    }
    if (subroute === "history") {
      return await handleAiHistory(req, env());
    }
    if (subroute === "health") {
      return new Response(
        JSON.stringify({
          ok: true,
          model: Deno.env.get("ANTHROPIC_MODEL") ?? "claude-sonnet-4-6",
          hasAnthropicKey: !!Deno.env.get("ANTHROPIC_API_KEY"),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    // 기본 (또는 'ai-query') → 질의 처리
    return await handleAiQuery(req, env());
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return new Response(
      JSON.stringify({ ok: false, error: "env_or_boot_error", message }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
});
