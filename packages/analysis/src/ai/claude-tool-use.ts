// Claude Anthropic API wrapper + Tool Use dispatcher.
//
// 설계 문서: agents/ai-query-architecture.md
// 사전 정의 semantic 함수는 SEMANTIC_TOOLS 에 등록돼 있고,
// Claude 가 tool_use 로 응답하면 dispatchTool() 이 SupabasePlayerDataStore 로 라우팅.
//
// agent loop:
//   1. user question + SEMANTIC_TOOLS + system prompt → Claude API
//   2. stop_reason='tool_use' 면 tool_result 들을 다음 턴 messages 에 넣고 재호출
//   3. stop_reason='end_turn' 이거나 maxIterations 도달하면 종료
//
// 안전:
//   • 알 수 없는 tool name → "unknown_tool" tool_result (hallucination 차단)
//   • maxIterations 기본 5 (루프 폭주 방지)
//   • player_id 는 options.playerIdWhitelist 로 제한 가능 (코치 컨텍스트)

import type { SupabasePlayerDataStore } from "../db/supabase-adapter.js";
import type { FetchLike } from "../db/bkend-adapter.js";

// =========================================================================
// Config
// =========================================================================
export type ClaudeConfig = {
  apiKey: string;
  model?: string; // 기본 claude-sonnet-4-6 (Haiku 로 바꾸면 비용 1/10)
  baseUrl?: string; // 기본 https://api.anthropic.com
  fetchImpl?: FetchLike;
  maxTokens?: number; // 기본 1024
};

export function claudeConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ClaudeConfig {
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "claudeConfigFromEnv: ANTHROPIC_API_KEY 환경변수 필요",
    );
  }
  return {
    apiKey,
    model: env.ANTHROPIC_MODEL || "claude-sonnet-4-6",
  };
}

// =========================================================================
// Tool 정의 (Claude API 스키마)
// =========================================================================
export type ToolSchema = {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required: string[];
  };
};

// Text-to-SQL fallback Tool — 기본 비활성.
// runAiQuery({enableTextToSql: true}) 로만 Claude 에게 노출됩니다.
// supabase/text-to-sql.sql 의 exec_readonly_sql 함수와 1:1 매칭.
export const TEXT_TO_SQL_TOOL: ToolSchema = {
  name: "exec_readonly_sql",
  description:
    "⚠️ Fallback 전용 — 사전 정의 tool 로 답할 수 없는 자유 문법 질문일 때만 사용하세요. " +
    "SELECT 또는 WITH 로 시작하는 단일 statement 만 허용, 1000행 cap, 3초 timeout, " +
    "DML/DDL/EXECUTE/시스템 스키마(auth, pg_catalog, information_schema) 접근 금지. " +
    "스키마:\n" +
    "  daily_inputs(player_id text, date date, payload jsonb, srpe_au numeric, " +
    "whoop_day_strain_load numeric, wellness_score numeric, injury_reported bool, " +
    "nordic_imbalance_pct numeric, is_test_day bool, submitted_at timestamptz)\n" +
    "  daily_reports(player_id, date, report jsonb, tier text, confidence text, " +
    "prescription_state text, medical_consult_recommended bool, acwr_rolling numeric, " +
    "monotony_7d numeric, hrv_vs_baseline_delta numeric, session_wellness_score numeric, " +
    "has_danger_flag bool)\n" +
    "  test_events(id uuid, player_id, date, test_type text, raw_data jsonb, latest_value numeric)\n" +
    "  players(id text pk, display_name text, team_id text, birthdate date, position text)\n" +
    "  player_configs(player_id pk, config jsonb)\n" +
    "jsonb 필드는 ->, ->>, @>, jsonb_array_elements 로 접근. " +
    "payload 예: payload->'external_load'->>'total_distance_m', payload->'session'->>'session_type', " +
    "payload->'whoop'->>'hrv_value_ms'. " +
    "쿼리는 player_id 를 WHERE 로 반드시 바인딩하고 ORDER BY date DESC + LIMIT 을 쓰세요.",
  input_schema: {
    type: "object",
    properties: {
      sql: {
        type: "string",
        description:
          "SELECT/WITH 쿼리. 세미콜론 없이, 최대 2000자. player_id 는 반드시 WHERE 로 필터.",
      },
      rationale: {
        type: "string",
        description: "왜 사전 정의 tool 로 안 되는지 1문장 설명 (디버그용, 선택).",
      },
    },
    required: ["sql"],
  },
};

// 클라이언트 측 1차 regex 가드 — DB 가드 전 빠른 거부 (UX·비용 절감).
// DB 함수가 최종 안전 보증이지만, 명백한 위반은 네트워크 안 가도 됨.
export function preValidateSql(sql: string): { ok: true } | {
  ok: false;
  error: string;
  message: string;
} {
  if (typeof sql !== "string") {
    return { ok: false, error: "invalid_type", message: "sql must be string" };
  }
  const trimmed = sql.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: "empty_query", message: "SQL is empty" };
  }
  if (trimmed.length > 2000) {
    return {
      ok: false,
      error: "query_too_long",
      message: `max 2000 chars (got ${trimmed.length})`,
    };
  }
  if (!/^(select|with)\s/i.test(trimmed)) {
    return {
      ok: false,
      error: "only_select_allowed",
      message: "SQL must start with SELECT or WITH",
    };
  }
  // 세미콜론 1개 이하 (마지막 외 불가)
  const semiStripped = trimmed.replace(/;\s*$/, "");
  if (semiStripped.includes(";")) {
    return {
      ok: false,
      error: "multiple_statements",
      message: "multiple statements not allowed",
    };
  }
  if (
    /\b(insert|update|delete|drop|truncate|create|alter|grant|revoke|copy|vacuum|analyze|execute|call|do|listen|notify|lock|reindex|cluster|comment)\b/i.test(
      semiStripped,
    )
  ) {
    return {
      ok: false,
      error: "forbidden_keyword",
      message: "DML/DDL keyword detected",
    };
  }
  if (
    /\b(pg_catalog|information_schema|pg_sleep|pg_read_file|pg_ls_dir|current_setting|set_config)\b/i.test(
      semiStripped,
    ) ||
    /\bauth\./i.test(semiStripped)
  ) {
    return {
      ok: false,
      error: "forbidden_schema",
      message: "system schema access denied",
    };
  }
  return { ok: true };
}

export const SEMANTIC_TOOLS: ToolSchema[] = [
  {
    name: "get_metric_ranking",
    description:
      "선수의 지난 N일 중 특정 metric 상위/하위 K일 — 결정적 랭킹. " +
      "자연어 예시: '지난 10일 중 sleep_performance 가장 낮은 3일', 'srpe_au 가장 높은 5일', 'RPE 상위'. " +
      "whitelist metric: srpe_au, whoop_day_strain_load, wellness_score, injury_reported, rpe, duration_min, " +
      "total_distance_m, hsr_distance_m, sprint_distance_m, acd_load, hrv_value_ms(=hrv_ms), resting_hr_bpm, " +
      "recovery_score, sleep_performance, sleep_hours, mood, muscle_soreness, stress.",
    input_schema: {
      type: "object",
      properties: {
        player_id: { type: "string" },
        metric: { type: "string", description: "whitelist 중 하나" },
        days: { type: "integer", description: "1-90, 기본 7" },
        direction: { type: "string", description: "'asc' (낮은순) 또는 'desc' (높은순), 기본 desc" },
        limit: { type: "integer", description: "1-30, 기본 3" },
      },
      required: ["player_id", "metric"],
    },
  },
  {
    name: "get_player_full_context",
    description:
      "선수의 **복합 처방 질문** 용 풍부한 context — 오늘 활동 + 지난 7/14일 요약 + 최근 처방 이력 + 지난 30일 부상 이력 + 최신 테스트 스냅샷 + 선수 config (tier/wearable) 를 한 번에. " +
      "자연어 예시: '보강운동 뭐 좋을까?', '내일 훈련 어떻게 설계할까?', '전반적 상태 분석해줘'. " +
      "open-ended 처방 질문엔 이 tool 하나로 Claude 가 바로 종합 응답.",
    input_schema: {
      type: "object",
      properties: {
        player_id: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD (기본 오늘)" },
      },
      required: ["player_id"],
    },
  },
  {
    name: "get_morning_readiness",
    description:
      "선수별 기상 지표 (HRV, RHR, sleep_performance, recovery_score, 자가 wellness) + 7일 baseline 편차. " +
      "자연어 예시: '오늘 컨디션 안 좋은 선수', '기상 후 상태', '지금 피곤해 보이는 선수들'. " +
      "복합 readiness 점수는 미제공 — raw signals + delta 로 해석. team_id 생략 가능.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD" },
        team_id: { type: "string", description: "선택" },
      },
      required: ["date"],
    },
  },
  {
    name: "get_metrics_before_matches",
    description:
      "한 선수의 최근 N경기 전 D일 날짜의 **전체 지표** (HRV/GPS/내부부하/wellness/부상 등) 를 jsonb 로. " +
      "자연어 예시: '경기 3일전 GPS', '경기 2일전 컨디션 추이', '경기 전날 수면'. " +
      "HRV 만 알고 싶으면 get_hrv_on_days_before_matches 사용.",
    input_schema: {
      type: "object",
      properties: {
        player_id: { type: "string" },
        days_before: { type: "integer", description: "0-14 (기본 2)" },
        last_n_matches: { type: "integer", description: "1-20 (기본 3)" },
      },
      required: ["player_id"],
    },
  },
  {
    name: "get_team_day_summary",
    description:
      "팀 전체 선수의 특정 날짜 요약 — 선수별 세션 종류/RPE/통증/부상/sRPE/wellness/이동거리 등을 한 번에 반환. " +
      "자연어 예시: '선수별로 오늘 세션 비교', '오늘 팀 전체 어땠어', '어제 뭐 했는지 선수별로', '선수별 오늘 통증 현황'. " +
      "선수 ID 명시 없이 비교/목록 요청일 때 반드시 이 tool 을 사용하세요 (되묻지 말고). team_id 는 생략 가능 (알파는 단일 팀).",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD" },
        team_id: { type: "string", description: "선택 — 생략 시 전체" },
      },
      required: ["date"],
    },
  },
  {
    name: "get_day_activity",
    description:
      "선수의 특정 날짜 활동 전체 요약: 세션 종류(session_type), RPE, 지속시간, sRPE, 통증 부위, 부상 신고, 웰니스 점수, WHOOP 스트레인/회복/HRV/RHR, GPS 이동거리/HSR/스프린트 등을 평탄화해서 한 번에 반환. " +
      "자연어 예시: '오늘 뭐 했어', 'X 선수 어제 훈련 어땠어', '방금 입력한 세션 요약'. " +
      "has_data=false 면 해당 날짜 입력 없음.",
    input_schema: {
      type: "object",
      properties: {
        player_id: { type: "string", description: "선수 ID" },
        date: { type: "string", description: "YYYY-MM-DD. '오늘' 은 system 의 todayIso 로 계산." },
      },
      required: ["player_id", "date"],
    },
  },
  {
    name: "get_distance_stats",
    description:
      "선수의 지정 기간 내 총 이동거리(total_distance_m) 통계: 평균·표준편차·최소·최대·p25·p75·합계·샘플 수·누락 일수. " +
      "자연어 예시: '지난 7일 평균 이동거리', '11월 동안 뛴 거리 편차', '원정 주간 min/max'.",
    input_schema: {
      type: "object",
      properties: {
        player_id: {
          type: "string",
          description: "선수 ID (예: A-Minjun). 코치 컨텍스트의 current player 가 있으면 그 값을 쓰세요.",
        },
        start_date: {
          type: "string",
          description: "시작 날짜 YYYY-MM-DD. 상대 표현('지난 7일')은 오늘(system prompt 주입) 기준으로 계산하세요.",
        },
        end_date: {
          type: "string",
          description: "종료 날짜 YYYY-MM-DD. 지정 없으면 오늘.",
        },
      },
      required: ["player_id", "start_date", "end_date"],
    },
  },
  {
    name: "get_hrv_on_days_before_matches",
    description:
      "최근 N경기 기준, 각 경기 D일 전의 HRV(ms) 값 배열. " +
      "경기는 daily_inputs 의 session_type='match' 로 식별. " +
      "자연어 예시: '지난 3경기 2일전 HRV', '다음 경기 준비 주 HRV 추이'.",
    input_schema: {
      type: "object",
      properties: {
        player_id: { type: "string" },
        days_before: {
          type: "integer",
          description: "경기 며칠 전 (0-14, 기본 2)",
        },
        last_n_matches: {
          type: "integer",
          description: "몇 경기 거슬러 볼지 (1-20, 기본 3)",
        },
      },
      required: ["player_id"],
    },
  },
];

// =========================================================================
// Claude API 메시지 타입
// =========================================================================
export type ClaudeContentBlock =
  | { type: "text"; text: string }
  | {
      type: "tool_use";
      id: string;
      name: string;
      input: Record<string, unknown>;
    }
  | {
      type: "tool_result";
      tool_use_id: string;
      content: string;
      is_error?: boolean;
    };

export type ClaudeMessage = {
  role: "user" | "assistant";
  content: string | ClaudeContentBlock[];
};

type ClaudeApiResponse = {
  id: string;
  type: "message";
  role: "assistant";
  model: string;
  content: ClaudeContentBlock[];
  stop_reason: "end_turn" | "tool_use" | "max_tokens" | "stop_sequence";
  stop_sequence: string | null;
  usage: { input_tokens: number; output_tokens: number };
};

// =========================================================================
// 디스패처: tool_use → SupabasePlayerDataStore
// =========================================================================
export type ToolDispatchContext = {
  store: SupabasePlayerDataStore;
  playerIdWhitelist?: string[]; // 코치가 자기 팀 선수만 허용할 때
};

export async function dispatchTool(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolDispatchContext,
): Promise<{ content: string; is_error: boolean }> {
  // player_id 화이트리스트 체크
  const playerId = input.player_id as string | undefined;
  if (ctx.playerIdWhitelist && playerId) {
    if (!ctx.playerIdWhitelist.includes(playerId)) {
      return {
        content: JSON.stringify({
          error: "forbidden_player",
          message: `player_id '${playerId}' 는 현재 사용자 권한 밖입니다.`,
        }),
        is_error: true,
      };
    }
  }

  try {
    switch (name) {
      case "get_distance_stats": {
        const { player_id, start_date, end_date } = input as {
          player_id: string;
          start_date: string;
          end_date: string;
        };
        const r = await ctx.store.getDistanceStats(
          player_id,
          start_date,
          end_date,
        );
        return { content: JSON.stringify(r), is_error: false };
      }
      case "get_team_day_summary": {
        const { date, team_id } = input as { date: string; team_id?: string };
        const r = await ctx.store.getTeamDaySummary(date, team_id);
        return { content: JSON.stringify(r), is_error: false };
      }
      case "get_metric_ranking": {
        const { player_id, metric, days, direction, limit } = input as {
          player_id: string;
          metric: string;
          days?: number;
          direction?: "asc" | "desc";
          limit?: number;
        };
        const r = await ctx.store.getMetricRanking(
          player_id, metric, days ?? 7, direction ?? "desc", limit ?? 3,
        );
        return { content: JSON.stringify(r), is_error: false };
      }
      case "get_player_full_context": {
        const { player_id, date } = input as { player_id: string; date?: string };
        const r = await ctx.store.getPlayerFullContext(player_id, date);
        return { content: JSON.stringify(r), is_error: false };
      }
      case "get_morning_readiness": {
        const { date, team_id } = input as { date: string; team_id?: string };
        const r = await ctx.store.getMorningReadiness(date, team_id);
        return { content: JSON.stringify(r), is_error: false };
      }
      case "get_metrics_before_matches": {
        const { player_id, days_before, last_n_matches } = input as {
          player_id: string;
          days_before?: number;
          last_n_matches?: number;
        };
        const r = await ctx.store.getMetricsBeforeMatches(
          player_id,
          days_before ?? 2,
          last_n_matches ?? 3,
        );
        return { content: JSON.stringify(r), is_error: false };
      }
      case "get_day_activity": {
        const { player_id, date } = input as { player_id: string; date: string };
        const r = await ctx.store.getDayActivity(player_id, date);
        return { content: JSON.stringify(r), is_error: false };
      }
      case "get_hrv_on_days_before_matches": {
        const { player_id, days_before, last_n_matches } = input as {
          player_id: string;
          days_before?: number;
          last_n_matches?: number;
        };
        const r = await ctx.store.getHrvOnDaysBeforeMatches(
          player_id,
          days_before ?? 2,
          last_n_matches ?? 3,
        );
        return { content: JSON.stringify(r), is_error: false };
      }
      case "exec_readonly_sql": {
        const { sql } = input as { sql: string; rationale?: string };
        // 클라이언트 1차 가드 (네트워크 왕복 전 빠른 거부)
        const v = preValidateSql(sql);
        if (!v.ok) {
          return {
            content: JSON.stringify({
              error: v.error,
              message: v.message,
              stage: "client_guard",
            }),
            is_error: true,
          };
        }
        const r = await ctx.store.execReadonlySql(sql);
        const isDbError = "error" in r;
        return {
          content: JSON.stringify(r),
          is_error: isDbError,
        };
      }
      default:
        return {
          content: JSON.stringify({
            error: "unknown_tool",
            message: `Tool '${name}' 은 정의되지 않았습니다. 사용 가능: ${SEMANTIC_TOOLS.map((t) => t.name).join(", ")}`,
          }),
          is_error: true,
        };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: JSON.stringify({ error: "tool_execution_error", message }),
      is_error: true,
    };
  }
}

// =========================================================================
// System prompt
// =========================================================================
export function buildSystemPrompt(options: {
  todayIso: string;
  role?: "coach" | "player" | "parent" | "medical";
  currentPlayerId?: string;
  teamRoster?: string[];
}): string {
  const { todayIso, role = "coach", currentPlayerId, teamRoster } = options;
  const roleSection =
    role === "player"
      ? `당신은 선수 본인 입력 데이터만 요약 응답합니다. 처방·의료 상담 결정은 노출하지 않습니다 (명세 §6.2 Q8).`
      : `당신은 코치의 데이터 분석 어시스턴트입니다. 자기 팀 선수들에 대한 질문에만 답합니다.`;

  let playerSection: string;
  if (currentPlayerId) {
    playerSection = `현재 선택된 선수: ${currentPlayerId}. 질문에 선수 ID 가 명시되지 않았으면 이 선수로 간주하세요.`;
  } else if (teamRoster && teamRoster.length > 0) {
    playerSection = [
      `팀 선수 목록 (5명, 이게 **전부**): ${teamRoster.join(", ")}.`,
      "선수 식별 규칙:",
      "  1) 질문에 위 5명 중 하나가 명시되면 그 선수만 조회.",
      "  2) '선수별', '팀 전체', '모든 선수', '우리 팀' 등 집합 키워드가 있으면 get_team_day_summary 또는 집계 SQL 로 바로 처리 (되묻지 말 것).",
      "  3) 그 외 선수/기간/지표가 하나라도 불명확하면 사용자에게 1번만 짧게 되묻기. 되물을 때는 반드시 **위 5명** 안에서 선택지 제시 — 다른 이름은 절대 지어내지 말 것.",
      "  4) 되묻기 예시: '어떤 선수를 볼까요? (A-Minjun / B-Chanhee / C-Jihoo / D-Mongyu / E-Woosung)'. 가짜 이름 생성 금지.",
    ].join("\n");
  } else {
    playerSection = "선수 ID 가 명시되지 않았으면 사용자에게 어떤 선수인지 되묻습니다.";
  }

  return [
    "당신은 Strive Athlete Monitor 의 AI 쿼리 어시스턴트입니다.",
    roleSection,
    playerSection,
    `오늘은 ${todayIso} 입니다. '지난 7일', '이번 주' 같은 상대 표현은 이 날짜 기준으로 계산하세요.`,
    "답변 원칙:",
    "- 수치는 단위와 함께 간결하게 표시 (예: 평균 2,143m, 편차 ±420m).",
    "- 데이터가 없는 날은 null 로 들어오니, '측정 없음' 으로 자연스럽게 표현하세요.",
    "- 사전 정의 tool 로 답할 수 있으면 반드시 tool 을 쓰고, 추정하지 마세요.",
    "- tool 결과가 비어 있거나 error 면 '해당 데이터가 아직 없습니다' 라고 사실대로 답하세요.",
    "",
    "**보강운동/훈련 추천** 류 open-ended 질문 (예: '보강운동 뭐 좋을까', '내일 훈련 설계', '회복 어떻게 할까') 응답 포맷:",
    "  **1. 판단**: 오늘 컨디션·최근 부하·부상 상태 기반 **추가 운동 할지 말지** 명확한 결론 (Yes/No/조건부).",
    "  **2. 할 경우**: 구체적으로 **어느 부위, 어떤 운동, 세트×횟수×강도**. 부상 부위 회피 명시.",
    "  **3. 안 할 경우**: 대체 활동 제시 (저강도 회복·수면·영양·가동성 등).",
    "  일정 context (days_since_last_match, 지난 경기 날짜) 와 테스트 결과 (latest_test_snapshots) 를 반드시 응답에 반영.",
    "  '애매' 한 추천 금지 — 데이터 기반 **확정적 권고** 를 짧고 명확히.",
  ].join("\n");
}

// =========================================================================
// Claude API 호출
// =========================================================================
async function callClaude(
  cfg: ClaudeConfig,
  body: {
    model: string;
    max_tokens: number;
    system: string;
    tools: ToolSchema[];
    messages: ClaudeMessage[];
  },
): Promise<ClaudeApiResponse> {
  const fetchImpl =
    cfg.fetchImpl ??
    ((input, init) => fetch(input, init as RequestInit) as Promise<Response>);
  const baseUrl = cfg.baseUrl ?? "https://api.anthropic.com";
  const resp = await fetchImpl(`${baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "x-api-key": cfg.apiKey,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => "");
    throw new Error(`Claude API ${resp.status}: ${txt || resp.statusText}`);
  }
  return (await resp.json()) as ClaudeApiResponse;
}

// =========================================================================
// Agent loop
// =========================================================================
export type AiQueryOptions = {
  claude: ClaudeConfig;
  store: SupabasePlayerDataStore;
  systemPrompt?: string;
  maxIterations?: number;
  role?: "coach" | "player" | "parent" | "medical";
  currentPlayerId?: string;
  playerIdWhitelist?: string[];
  teamRoster?: string[];
  todayIso?: string; // 테스트에서 고정 가능
  enableTextToSql?: boolean; // 기본 false — true 일 때만 TEXT_TO_SQL_TOOL 노출
};

export type AiQueryResult = {
  finalText: string;
  toolCalls: Array<{
    name: string;
    input: Record<string, unknown>;
    result: string;
    is_error: boolean;
  }>;
  stopReason: ClaudeApiResponse["stop_reason"] | "max_iterations";
  iterations: number;
  usage: { input_tokens: number; output_tokens: number };
};

export async function runAiQuery(
  userQuestion: string,
  options: AiQueryOptions,
): Promise<AiQueryResult> {
  const {
    claude,
    store,
    maxIterations = 5,
    role = "coach",
    currentPlayerId,
    playerIdWhitelist,
    todayIso = new Date().toISOString().slice(0, 10),
  } = options;

  const system =
    options.systemPrompt ??
    buildSystemPrompt({ todayIso, role, currentPlayerId, teamRoster: options.teamRoster });

  // Tool list 조립 — Text-to-SQL 은 opt-in
  const activeTools: ToolSchema[] = options.enableTextToSql
    ? [...SEMANTIC_TOOLS, TEXT_TO_SQL_TOOL]
    : SEMANTIC_TOOLS;

  const messages: ClaudeMessage[] = [{ role: "user", content: userQuestion }];
  const toolCalls: AiQueryResult["toolCalls"] = [];
  let totalInput = 0;
  let totalOutput = 0;

  for (let iter = 0; iter < maxIterations; iter++) {
    const resp = await callClaude(claude, {
      model: claude.model ?? "claude-sonnet-4-6",
      max_tokens: claude.maxTokens ?? 2048,
      system,
      tools: activeTools,
      messages,
    });
    totalInput += resp.usage.input_tokens;
    totalOutput += resp.usage.output_tokens;

    if (resp.stop_reason !== "tool_use") {
      const finalText = extractText(resp.content);
      return {
        finalText,
        toolCalls,
        stopReason: resp.stop_reason,
        iterations: iter + 1,
        usage: { input_tokens: totalInput, output_tokens: totalOutput },
      };
    }

    // assistant turn 을 messages 에 추가
    messages.push({ role: "assistant", content: resp.content });

    // 모든 tool_use 를 디스패치
    const toolResults: ClaudeContentBlock[] = [];
    for (const block of resp.content) {
      if (block.type !== "tool_use") continue;
      const r = await dispatchTool(block.name, block.input, {
        store,
        playerIdWhitelist,
      });
      toolCalls.push({
        name: block.name,
        input: block.input,
        result: r.content,
        is_error: r.is_error,
      });
      toolResults.push({
        type: "tool_result",
        tool_use_id: block.id,
        content: r.content,
        is_error: r.is_error,
      });
    }
    messages.push({ role: "user", content: toolResults });
  }

  // maxIterations 소진 — 마지막 messages 로 한번 더 (tool 없이) 요청해 요약 받기
  const finalResp = await callClaude(claude, {
    model: claude.model ?? "claude-sonnet-4-6",
    max_tokens: claude.maxTokens ?? 1024,
    system:
      system +
      "\n\n중요: 더 이상 tool 호출이 불가합니다. 지금까지의 tool 결과로 최종 답변만 작성하세요.",
    tools: [],
    messages,
  });
  totalInput += finalResp.usage.input_tokens;
  totalOutput += finalResp.usage.output_tokens;

  return {
    finalText: extractText(finalResp.content),
    toolCalls,
    stopReason: "max_iterations",
    iterations: maxIterations,
    usage: { input_tokens: totalInput, output_tokens: totalOutput },
  };
}

function extractText(content: ClaudeContentBlock[]): string {
  return content
    .filter((b): b is Extract<ClaudeContentBlock, { type: "text" }> =>
      b.type === "text",
    )
    .map((b) => b.text)
    .join("\n")
    .trim();
}
