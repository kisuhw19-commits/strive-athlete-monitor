// AI 쿼리 로그 기록 — fire-and-forget (실패해도 사용자 응답은 성공).
// ai_query_log 테이블 schema: supabase/ai-query-log.sql
//
// 전략:
//   • service_role_key 로 PostgREST POST → RLS bypass (내부 로깅)
//   • tool_calls 의 각 result 는 500자 cap (저장소 절약)
//   • 실패 시 console.warn 만, 예외 throw 안 함

const RESULT_PREVIEW_MAX = 500;

type ToolCallIn = {
  name: string;
  input: Record<string, unknown>;
  result: string;
  is_error: boolean;
};

type ToolCallStored = {
  name: string;
  input: Record<string, unknown>;
  result_preview: string;
  is_error: boolean;
  result_truncated: boolean;
};

export type LogEnv = {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
};

export type LogEntry = {
  id?: string; // uuid — UI pre-generate 지원 (피드백 업데이트용)
  question: string;
  player_id?: string;
  role?: string;
  enable_text_to_sql: boolean;
  mode?: string;
  auth_context?: string;
  iterations?: number;
  stop_reason?: string;
  input_tokens?: number;
  output_tokens?: number;
  tool_calls?: ToolCallIn[];
  final_text?: string;
  http_status?: number;
  error_code?: string;
  error_message?: string;
};

function truncateToolCalls(calls: ToolCallIn[] | undefined): ToolCallStored[] | undefined {
  if (!calls) return undefined;
  return calls.map((c) => {
    const truncated = c.result.length > RESULT_PREVIEW_MAX;
    return {
      name: c.name,
      input: c.input,
      result_preview: truncated
        ? c.result.slice(0, RESULT_PREVIEW_MAX) + "…[truncated]"
        : c.result,
      is_error: c.is_error,
      result_truncated: truncated,
    };
  });
}

/**
 * ai_query_log 에 insert. 실패해도 조용히 넘김.
 * Edge Function 에서 `EdgeRuntime.waitUntil(logQuery(...))` 로 호출 권장.
 */
export async function logQuery(env: LogEnv, entry: LogEntry): Promise<void> {
  try {
    if (!env.SUPABASE_SERVICE_ROLE_KEY) {
      console.warn("[ai_query_log] service_role_key 없음 — 로깅 skip");
      return;
    }
    const body: Record<string, unknown> = {
      question: entry.question,
      player_id: entry.player_id ?? null,
      role: entry.role ?? null,
      enable_text_to_sql: entry.enable_text_to_sql,
      mode: entry.mode ?? null,
      auth_context: entry.auth_context ?? null,
      iterations: entry.iterations ?? null,
      stop_reason: entry.stop_reason ?? null,
      input_tokens: entry.input_tokens ?? null,
      output_tokens: entry.output_tokens ?? null,
      tool_calls: truncateToolCalls(entry.tool_calls) ?? null,
      final_text: entry.final_text ?? null,
      http_status: entry.http_status ?? null,
      error_code: entry.error_code ?? null,
      error_message: entry.error_message ?? null,
    };
    if (entry.id) body.id = entry.id;
    const resp = await fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/ai_query_log`, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      console.warn(`[ai_query_log] insert ${resp.status}: ${txt.slice(0, 200)}`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[ai_query_log] insert exception: ${message}`);
  }
}
