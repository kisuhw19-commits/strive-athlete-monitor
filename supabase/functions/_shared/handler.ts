// Deno 호환 HTTP 핸들러 — Edge Function 과 테스트 양쪽에서 재사용.

import { EdgeSupabaseStore } from "./store.ts";
import { runAiQuery } from "./agent-loop.ts";
import { SEMANTIC_TOOLS, TEXT_TO_SQL_TOOL } from "./tools.ts";
import { logQuery } from "./log.ts";
import { isAdminCaller } from "./admin-auth.ts";

// Supabase Edge Runtime — fire-and-forget 비동기 태스크 지원.
// `EdgeRuntime.waitUntil(promise)` 는 응답 전송 후에도 promise 완료까지 워커 유지.
// 타입 선언만 추가 (런타임에 전역으로 주입됨).
// deno-lint-ignore no-explicit-any
declare const EdgeRuntime: { waitUntil(promise: Promise<any>): void } | undefined;

function fireAndForget(promise: Promise<unknown>): void {
  try {
    if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) {
      EdgeRuntime.waitUntil(promise.catch(() => {}));
    } else {
      // 로컬/테스트 fallback — 그냥 await 없이 실행 (실패 조용히)
      promise.catch(() => {});
    }
  } catch {
    /* no-op */
  }
}

export type AiRequestBody = {
  question: string;
  playerId?: string;
  teamId?: string; // 팀 컨텍스트 선택 시 — 팀-레벨 tool 에 바인딩
  role?: "coach" | "player" | "parent" | "medical";
  playerIdWhitelist?: string[];
  enableTextToSql?: boolean;
  queryId?: string; // UI pre-generate (uuid v4) — 로그 row.id 로 재사용 → feedback 참조
};

export type AiResponseOk = {
  ok: true;
  finalText: string;
  toolCalls: Array<{
    name: string;
    input: Record<string, unknown>;
    result: string;
    is_error: boolean;
  }>;
  stopReason: string;
  iterations: number;
  usage: { input_tokens: number; output_tokens: number };
  mode: "claude";
  authContext: "user_jwt";
  queryId: string; // 피드백 업데이트 참조용 — 응답에 echo
};

export type AiResponseError = {
  ok: false;
  error: string;
  message: string;
};

// 알파 데모 fallback 로스터 — body.teamId 로 동적 조회 실패 시에만 사용.
const KNOWN_PLAYERS_FALLBACK = [
  "A-Minjun",
  "B-Chanhee",
  "C-Jihoo",
  "D-Mongyu",
  "E-Woosung",
];

export type HandlerEnv = {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  ANTHROPIC_API_KEY: string;
  ANTHROPIC_MODEL?: string;
  AI_ALLOWED_ORIGINS?: string;
};

function corsHeaders(request: Request, allowed?: string): Record<string, string> {
  const origin = request.headers.get("origin") ?? "*";
  const list = (allowed ?? "*").split(",").map((s) => s.trim());
  const allowedOrigin =
    list.includes("*") || list.includes(origin) ? origin : "null";
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

/**
 * JWT 패스스루 전략:
 *   • Supabase Edge Function 은 JWT 검증 후 `Authorization: Bearer <jwt>` 를 받음.
 *   • 이 JWT 를 그대로 Postgres 요청에 Bearer 로 전달 → RLS 가 auth.uid() 로 사용자 식별.
 *   • apikey 는 anon 유지 (Supabase 요구사항 — 모든 요청에 apikey 필요).
 */
export async function handleAiQuery(request: Request, env: HandlerEnv): Promise<Response> {
  const cors = corsHeaders(request, env.AI_ALLOWED_ORIGINS);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  if (request.method !== "POST") {
    return json(
      { ok: false, error: "method_not_allowed", message: "POST only" },
      405,
      cors,
    );
  }

  let body: AiRequestBody;
  try {
    body = (await request.json()) as AiRequestBody;
  } catch {
    return json(
      { ok: false, error: "invalid_json", message: "body must be JSON" },
      400,
      cors,
    );
  }
  if (!body.question || typeof body.question !== "string") {
    return json(
      {
        ok: false,
        error: "missing_question",
        message: "body.question (string) is required",
      },
      400,
      cors,
    );
  }
  if (body.question.length > 1000) {
    return json(
      { ok: false, error: "question_too_long", message: "max 1000 chars" },
      400,
      cors,
    );
  }

  // JWT 추출 — 'Bearer <jwt>' 형태
  const authHeader = request.headers.get("authorization");
  const jwt = authHeader?.replace(/^Bearer\s+/i, "") ?? undefined;
  const isAnonJwt = jwt === env.SUPABASE_ANON_KEY;
  const hasUserJwt = !!jwt && !isAnonJwt;

  // Phase 7-2차-δ-2: 사용자 JWT 필수.
  // 서버사이드 파이프라인 (Node CLI) 은 Edge Function 을 거치지 않고 Supabase 직접 호출하므로 영향 없음.
  if (!hasUserJwt) {
    return json(
      {
        ok: false,
        error: "auth_required",
        message: "로그인이 필요합니다. 코치/선수 계정으로 로그인해주세요.",
      },
      401,
      cors,
    );
  }

  const authContext: "user_jwt" = "user_jwt";

  const store = new EdgeSupabaseStore({
    url: env.SUPABASE_URL,
    anonKey: env.SUPABASE_ANON_KEY,
    jwt,
  });

  // 구단 관계자(열람 전용)와 의무 트레이너에게는 AI 질문을 열지 않는다. 확인하지 못하면 막는다
  const staff = await store.getStaffAccess(body.teamId).catch(() => null);
  if (!staff || !staff.allowed) {
    return json({ ok: false, error: "not_allowed", message: "이 계정은 AI 질문을 쓸 수 없습니다." }, 403, cors);
  }

  // queryId — 클라이언트가 pre-generate 했으면 그대로, 아니면 서버 생성.
  // 로그 row.id 와 응답 queryId 가 일치 → 피드백 업데이트 참조.
  const queryId = isValidUuid(body.queryId)
    ? body.queryId!
    : crypto.randomUUID();

  try {
    // 팀 로스터 — body.teamId 있으면 Supabase 에서 동적 조회, 실패 시 fallback.
    let teamRoster = KNOWN_PLAYERS_FALLBACK;
    let teamRosterNames: Record<string, string> = {};
    let rosterSource: "dynamic" | "fallback" | "fallback_rpc_error" | "fallback_rpc_empty" | "fallback_no_teamid" = "fallback_no_teamid";
    let rosterError: string | undefined;
    if (body.teamId) {
      rosterSource = "fallback_rpc_empty";
      try {
        const rosterResp = await store.getTeamRoster(body.teamId);
        console.log(`[ai-query] roster fetch for ${body.teamId}:`, JSON.stringify(rosterResp));
        if (rosterResp?.ok && Array.isArray(rosterResp.players) && rosterResp.players.length > 0) {
          teamRoster = rosterResp.players.map((p) => p.id);
          teamRosterNames = Object.fromEntries(
            rosterResp.players
              .filter((p) => p.display_name)
              .map((p) => [p.id, p.display_name as string]),
          );
          rosterSource = "dynamic";
        } else if (!rosterResp?.ok) {
          rosterSource = "fallback_rpc_error";
          rosterError = rosterResp?.error || "unknown";
        }
      } catch (e) {
        rosterSource = "fallback_rpc_error";
        rosterError = e instanceof Error ? e.message : String(e);
        console.warn(`[ai-query] team roster fetch failed for ${body.teamId}`, e);
      }
    }
    console.log(`[ai-query] teamRoster (${rosterSource}, n=${teamRoster.length}):`, teamRoster);

    const result = await runAiQuery(body.question, {
      claudeApiKey: env.ANTHROPIC_API_KEY,
      claudeModel: env.ANTHROPIC_MODEL,
      store,
      role: body.role ?? "coach",
      currentPlayerId: body.playerId || undefined, // 빈 문자열이면 teamRoster 모드
      currentTeamId: body.teamId || undefined,
      playerIdWhitelist: body.playerIdWhitelist,
      teamRoster,
      teamRosterNames,
      enableTextToSql: body.enableTextToSql === true,
    });
    const resp = {
      ok: true as const,
      finalText: result.finalText,
      toolCalls: result.toolCalls,
      stopReason: result.stopReason,
      iterations: result.iterations,
      usage: result.usage,
      mode: "claude" as const,
      authContext,
      queryId,
      rosterSource,
      rosterLen: teamRoster.length,
      rosterError,
    };
    fireAndForget(logQuery(
      { SUPABASE_URL: env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY },
      {
        id: queryId,
        question: body.question,
        player_id: body.playerId,
        role: body.role,
        enable_text_to_sql: body.enableTextToSql === true,
        mode: "claude",
        auth_context: authContext,
        iterations: result.iterations,
        stop_reason: String(result.stopReason),
        input_tokens: result.usage.input_tokens,
        output_tokens: result.usage.output_tokens,
        tool_calls: result.toolCalls,
        final_text: result.finalText,
        http_status: 200,
      },
    ));
    return json(resp, 200, cors);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    fireAndForget(logQuery(
      { SUPABASE_URL: env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY },
      {
        id: queryId,
        question: body.question,
        player_id: body.playerId,
        role: body.role,
        enable_text_to_sql: body.enableTextToSql === true,
        http_status: 500,
        error_code: "internal_error",
        error_message: message,
      },
    ));
    return json(
      { ok: false, error: "internal_error", message, queryId },
      500,
      cors,
    );
  }
}

function requireUserJwt(request: Request, env: HandlerEnv): boolean {
  const authHeader = request.headers.get("authorization");
  const jwt = authHeader?.replace(/^Bearer\s+/i, "") ?? undefined;
  return !!jwt && jwt !== env.SUPABASE_ANON_KEY;
}

function isValidUuid(s: unknown): s is string {
  return typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

// =========================================================================
// POST /ai-query/feedback — 로그 row 에 rating/expected_answer/expected_tool/notes 업데이트
// =========================================================================
export type FeedbackBody = {
  queryId: string;
  rating?: -1 | 0 | 1;
  expectedAnswer?: string;
  expectedTool?: string;
  notes?: string;
  annotatedBy?: string;
};

export async function handleAiFeedback(request: Request, env: HandlerEnv): Promise<Response> {
  const cors = corsHeaders(request, env.AI_ALLOWED_ORIGINS);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, cors);
  }
  if (!requireUserJwt(request, env)) {
    return json({ ok: false, error: "auth_required", message: "로그인 필요" }, 401, cors);
  }

  let body: FeedbackBody;
  try {
    body = (await request.json()) as FeedbackBody;
  } catch {
    return json({ ok: false, error: "invalid_json" }, 400, cors);
  }
  if (!isValidUuid(body.queryId)) {
    return json({ ok: false, error: "missing_query_id", message: "valid queryId required" }, 400, cors);
  }
  if (body.rating != null && ![-1, 0, 1].includes(body.rating)) {
    return json({ ok: false, error: "invalid_rating", message: "rating must be -1/0/1" }, 400, cors);
  }
  if (!env.SUPABASE_SERVICE_ROLE_KEY) {
    return json({ ok: false, error: "no_service_role" }, 500, cors);
  }

  const patch: Record<string, unknown> = {
    annotated_at: new Date().toISOString(),
  };
  if (body.rating != null) patch.rating = body.rating;
  if (body.expectedAnswer != null) patch.expected_answer = body.expectedAnswer;
  if (body.expectedTool != null) patch.expected_tool = body.expectedTool;
  if (body.notes != null) patch.notes = body.notes;
  if (body.annotatedBy != null) patch.annotated_by = body.annotatedBy;

  const url = `${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/ai_query_log?id=eq.${body.queryId}`;
  const resp = await fetch(url, {
    method: "PATCH",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(patch),
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => "");
    return json({ ok: false, error: "patch_failed", message: txt.slice(0, 200) }, 500, cors);
  }
  return json({ ok: true, queryId: body.queryId }, 200, cors);
}

// =========================================================================
// GET /ai-query/history?limit=N — 최근 N개 로그 (annotation 포함)
// =========================================================================
export async function handleAiHistory(request: Request, env: HandlerEnv): Promise<Response> {
  const cors = corsHeaders(request, env.AI_ALLOWED_ORIGINS);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "GET") {
    return json({ ok: false, error: "method_not_allowed" }, 405, cors);
  }
  if (!requireUserJwt(request, env)) {
    return json({ ok: false, error: "auth_required", message: "로그인 필요" }, 401, cors);
  }
  if (!env.SUPABASE_SERVICE_ROLE_KEY) {
    return json({ ok: false, error: "no_service_role" }, 500, cors);
  }
  // 서버 키로 모든 사용자의 질문을 읽는 곳이라 관리자만 연다
  if (!await isAdminCaller(request, "kisuhw19@gmail.com", { url: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY })) {
    return json({ ok: false, error: "forbidden", message: "관리자만 볼 수 있습니다." }, 403, cors);
  }
  const url = new URL(request.url);
  const limit = Math.min(parseInt(url.searchParams.get("limit") ?? "20", 10) || 20, 100);
  const select = [
    "id", "created_at", "question", "player_id", "mode", "iterations",
    "stop_reason", "input_tokens", "output_tokens", "tool_calls",
    "final_text", "rating", "expected_answer", "expected_tool",
    "notes", "annotated_at", "annotated_by", "http_status",
  ].join(",");
  const rest = `${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/ai_query_log?select=${select}&order=created_at.desc&limit=${limit}`;
  const resp = await fetch(rest, {
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    },
  });
  if (!resp.ok) {
    return json({ ok: false, error: "fetch_failed", status: resp.status }, 500, cors);
  }
  const rows = await resp.json();
  return json({ ok: true, rows, limit }, 200, cors);
}

export function handleAiTools(request: Request, env: HandlerEnv): Response {
  const cors = corsHeaders(request, env.AI_ALLOWED_ORIGINS);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  return json(
    {
      ok: true,
      tools: [...SEMANTIC_TOOLS, TEXT_TO_SQL_TOOL],
      mode: "claude",
    },
    200,
    cors,
  );
}
