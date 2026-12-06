// AI 자연어 쿼리 HTTP 핸들러.
//
// 두 가지 모드:
//   • 실 Claude API 모드 — ANTHROPIC_API_KEY 설정 시 자동
//   • Mock-Claude 모드   — 키 없을 때 keyword routing 으로 두 사용자 예시가 작동 (데모용)
//
// Web API 호환 (Request → Response) → Deno Edge Function 으로 이식 용이.
// Node 에서는 nodeAdapter(handleAiQuery) 로 http.createServer 와 바로 결합.

import type { FetchLike } from "../db/bkend-adapter.js";
import {
  SupabasePlayerDataStore,
  supabaseConfigFromEnv,
} from "../db/supabase-adapter.js";
import {
  runAiQuery,
  dispatchTool,
  SEMANTIC_TOOLS,
  buildSystemPrompt,
} from "./claude-tool-use.js";
import type { AiQueryResult, ClaudeConfig } from "./claude-tool-use.js";

// =========================================================================
// 요청/응답 스키마
// =========================================================================
export type AiQueryHttpRequest = {
  question: string;
  playerId?: string;
  role?: "coach" | "player" | "parent" | "medical";
  playerIdWhitelist?: string[];
  enableTextToSql?: boolean; // 기본 false — Text-to-SQL fallback opt-in
};

export type AiQueryHttpResponse = {
  ok: true;
  finalText: string;
  toolCalls: AiQueryResult["toolCalls"];
  stopReason: AiQueryResult["stopReason"];
  iterations: number;
  usage: AiQueryResult["usage"];
  mode: "claude" | "mock";
};

export type AiQueryHttpError = {
  ok: false;
  error: string;
  message: string;
};

// =========================================================================
// Handler 설정
// =========================================================================
export type AiHandlerDeps = {
  store: SupabasePlayerDataStore;
  claudeApiKey?: string;        // 있으면 실 Claude, 없으면 Mock
  claudeModel?: string;
  claudeFetchImpl?: FetchLike;  // 테스트 주입용
  allowedOrigins?: string[];    // CORS 화이트리스트
  todayIso?: () => string;      // 테스트에서 고정 가능
};

export function depsFromEnv(env: NodeJS.ProcessEnv = process.env): AiHandlerDeps {
  const store = new SupabasePlayerDataStore(supabaseConfigFromEnv(env));
  return {
    store,
    claudeApiKey: env.ANTHROPIC_API_KEY,
    claudeModel: env.ANTHROPIC_MODEL,
    allowedOrigins: (env.AI_ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim()),
  };
}

// =========================================================================
// Mock-Claude — ANTHROPIC_API_KEY 없을 때 데모 동작
// =========================================================================
// keyword → tool 매핑으로 최소 자연어 라우팅을 흉내 냄.
// 이 Mock 은 Phase 7-2차-α 의 agent loop 는 거치지 않고 직접 dispatchTool 호출.
async function runAiQueryMock(
  question: string,
  deps: AiHandlerDeps,
  playerId: string,
  todayIso: string,
): Promise<AiQueryHttpResponse> {
  const q = question.toLowerCase();
  const toolCalls: AiQueryResult["toolCalls"] = [];
  let finalText: string;

  // 매우 단순한 keyword 라우팅
  if (q.includes("이동거리") || q.includes("뛴") || q.includes("distance")) {
    const end = todayIso;
    const start = shiftIso(todayIso, -6);
    const r = await dispatchTool(
      "get_distance_stats",
      { player_id: playerId, start_date: start, end_date: end },
      { store: deps.store },
    );
    toolCalls.push({
      name: "get_distance_stats",
      input: { player_id: playerId, start_date: start, end_date: end },
      result: r.content,
      is_error: r.is_error,
    });
    if (r.is_error) {
      finalText = `(mock) 데이터 조회 실패: ${JSON.parse(r.content).message ?? "unknown"}`;
    } else {
      const j = JSON.parse(r.content);
      finalText =
        j.sample_count > 0
          ? `(mock) ${playerId} 지난 7일 (${start}~${end}) 평균 이동거리 ${formatM(j.avg_m)}, 편차 ±${formatM(j.stddev_m)}, min ${formatM(j.min_m)} / max ${formatM(j.max_m)}, 샘플 ${j.sample_count}일 / 누락 ${j.missing_days}일.`
          : `(mock) ${playerId} 지난 7일 이동거리 데이터가 없습니다.`;
    }
  } else if (q.includes("hrv") || q.includes("경기") || q.includes("match")) {
    const r = await dispatchTool(
      "get_hrv_on_days_before_matches",
      { player_id: playerId, days_before: 2, last_n_matches: 3 },
      { store: deps.store },
    );
    toolCalls.push({
      name: "get_hrv_on_days_before_matches",
      input: { player_id: playerId, days_before: 2, last_n_matches: 3 },
      result: r.content,
      is_error: r.is_error,
    });
    if (r.is_error) {
      finalText = `(mock) 데이터 조회 실패: ${JSON.parse(r.content).message ?? "unknown"}`;
    } else {
      const j = JSON.parse(r.content);
      if (j.matches_found === 0) {
        finalText = `(mock) ${playerId} 의 최근 경기 기록이 없습니다.`;
      } else {
        const lines = j.samples
          .map(
            (s: { match_date: string; target_date: string; hrv_ms: number | null }) =>
              `  • 경기 ${s.match_date} / 2일전(${s.target_date}) HRV: ${s.hrv_ms ?? "측정 없음"}${s.hrv_ms ? " ms" : ""}`,
          )
          .join("\n");
        finalText = `(mock) ${playerId} 최근 ${j.matches_found}경기 2일전 HRV:\n${lines}\n평균: ${j.avg_hrv_ms ?? "n/a"} ms`;
      }
    }
  } else {
    finalText =
      "(mock) 질문을 더 구체적으로 — '이동거리' 또는 'HRV' 키워드를 포함해보세요. (실 Claude 모드에서는 자유 문법 가능)";
  }

  return {
    ok: true,
    finalText,
    toolCalls,
    stopReason: "end_turn",
    iterations: 1,
    usage: { input_tokens: 0, output_tokens: 0 },
    mode: "mock",
  };
}

function shiftIso(iso: string, days: number): string {
  const d = new Date(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function formatM(v: number | null | undefined): string {
  if (v == null) return "n/a";
  return `${Math.round(v).toLocaleString("ko-KR")}m`;
}

// =========================================================================
// Handler 코어 (Web API 호환)
// =========================================================================
export async function handleAiQuery(
  request: Request,
  deps: AiHandlerDeps,
): Promise<Response> {
  const cors = corsHeaders(request, deps.allowedOrigins);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  if (request.method !== "POST") {
    return json(
      {
        ok: false,
        error: "method_not_allowed",
        message: "POST only",
      } satisfies AiQueryHttpError,
      405,
      cors,
    );
  }

  let body: AiQueryHttpRequest;
  try {
    body = (await request.json()) as AiQueryHttpRequest;
  } catch {
    return json(
      {
        ok: false,
        error: "invalid_json",
        message: "request body must be valid JSON",
      } satisfies AiQueryHttpError,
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
      } satisfies AiQueryHttpError,
      400,
      cors,
    );
  }
  if (body.question.length > 1000) {
    return json(
      {
        ok: false,
        error: "question_too_long",
        message: "max 1000 chars",
      } satisfies AiQueryHttpError,
      400,
      cors,
    );
  }

  const todayIso = (deps.todayIso ?? defaultTodayIso)();
  const playerId = body.playerId ?? "A-Minjun"; // 데모 기본값

  try {
    if (!deps.claudeApiKey) {
      const resp = await runAiQueryMock(
        body.question,
        deps,
        playerId,
        todayIso,
      );
      return json(resp, 200, cors);
    }

    const claude: ClaudeConfig = {
      apiKey: deps.claudeApiKey,
      model: deps.claudeModel,
      fetchImpl: deps.claudeFetchImpl,
    };
    const result = await runAiQuery(body.question, {
      claude,
      store: deps.store,
      role: body.role ?? "coach",
      currentPlayerId: body.playerId,
      playerIdWhitelist: body.playerIdWhitelist,
      todayIso,
      enableTextToSql: body.enableTextToSql === true,
    });
    const resp: AiQueryHttpResponse = {
      ok: true,
      finalText: result.finalText,
      toolCalls: result.toolCalls,
      stopReason: result.stopReason,
      iterations: result.iterations,
      usage: result.usage,
      mode: "claude",
    };
    return json(resp, 200, cors);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return json(
      {
        ok: false,
        error: "internal_error",
        message,
      } satisfies AiQueryHttpError,
      500,
      cors,
    );
  }
}

function defaultTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function json(
  body: unknown,
  status: number,
  extraHeaders: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

function corsHeaders(
  req: Request,
  allowed: string[] | undefined,
): Record<string, string> {
  const origin = req.headers.get("origin") ?? "*";
  const allowedOrigin =
    allowed == null || allowed.includes("*") || allowed.includes(origin)
      ? origin
      : "null";
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

// =========================================================================
// 노출용 — tools 카탈로그 응답 (UI 디버그/도움말)
// =========================================================================
export function handleAiToolsCatalog(
  request: Request,
  deps: AiHandlerDeps,
): Response {
  const cors = corsHeaders(request, deps.allowedOrigins);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  return json(
    {
      ok: true,
      tools: SEMANTIC_TOOLS,
      mode: deps.claudeApiKey ? "claude" : "mock",
      systemPromptPreview: buildSystemPrompt({
        todayIso: (deps.todayIso ?? defaultTodayIso)(),
        role: "coach",
      }),
    },
    200,
    cors,
  );
}
