// Deno 호환 agent loop + dispatcher + system prompt.
// packages/analysis/src/ai/claude-tool-use.ts 의 runAiQuery / dispatchTool / buildSystemPrompt 포팅.

import {
  SEMANTIC_TOOLS,
  TEXT_TO_SQL_TOOL,
  preValidateSql,
  type ToolSchema,
} from "./tools.ts";
import type { EdgeSupabaseStore } from "./store.ts";

export type ClaudeContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };

export type ClaudeMessage = {
  role: "user" | "assistant";
  content: string | ClaudeContentBlock[];
};

type ClaudeApiResponse = {
  id: string;
  content: ClaudeContentBlock[];
  stop_reason: "end_turn" | "tool_use" | "max_tokens" | "stop_sequence";
  usage: { input_tokens: number; output_tokens: number };
};

export type DispatchContext = {
  store: EdgeSupabaseStore;
  playerIdWhitelist?: string[];
  teamRoster?: string[]; // 정규화용 — AI 가 대소문자 틀린 player_id 보내도 roster 와 매칭
  teamRosterNames?: Record<string, string>; // player_id → display_name (한글 이름 매칭)
};

export async function dispatchTool(
  name: string,
  input: Record<string, unknown>,
  ctx: DispatchContext,
): Promise<{ content: string; is_error: boolean }> {
  // player_id 정규화 — AI 가 보낸 ID 를 roster 와 매칭해서 정확한 표기로 치환.
  // 매칭 순서: (1) exact (2) case-insensitive exact (3) suffix after '-' (4) substring
  // 예: 'sunghwankim' → 'FCSTRIVE-SunghwanKim', 'a-minjun' → 'A-Minjun', 'minjun' → 'A-Minjun'
  const rawPlayerId = typeof input.player_id === "string" ? input.player_id : undefined;
  if (ctx.teamRoster && rawPlayerId && rawPlayerId.length >= 3) {
    const rawLower = rawPlayerId.toLowerCase();
    let match =
      ctx.teamRoster.find((p) => p === rawPlayerId) ||
      ctx.teamRoster.find((p) => p.toLowerCase() === rawLower) ||
      ctx.teamRoster.find((p) => {
        const pLower = p.toLowerCase();
        const dashIdx = pLower.lastIndexOf("-");
        return dashIdx >= 0 && pLower.slice(dashIdx + 1) === rawLower;
      });
    // substring fallback — 여러 개 매칭되면 모호하니 매칭 포기 (AI 가 되묻게).
    if (!match) {
      const subMatches = ctx.teamRoster.filter((p) => p.toLowerCase().includes(rawLower));
      if (subMatches.length === 1) match = subMatches[0];
    }
    // 한글 display_name 매칭. 예: '김성환' → 'FCSTRIVE-SunghwanKim'
    if (!match && ctx.teamRosterNames) {
      const byExactName = Object.entries(ctx.teamRosterNames).find(
        ([, name]) => name === rawPlayerId,
      );
      if (byExactName) match = byExactName[0];
      if (!match) {
        const bySubName = Object.entries(ctx.teamRosterNames).filter(
          ([, name]) => typeof name === "string" && name.includes(rawPlayerId),
        );
        if (bySubName.length === 1) match = bySubName[0][0];
      }
    }
    if (match && match !== rawPlayerId) {
      input = { ...input, player_id: match };
    }
  }
  const playerId = input.player_id as string | undefined;
  if (ctx.playerIdWhitelist && playerId && !ctx.playerIdWhitelist.includes(playerId)) {
    return {
      content: JSON.stringify({
        error: "forbidden_player",
        message: `player_id '${playerId}' 는 현재 사용자 권한 밖입니다.`,
      }),
      is_error: true,
    };
  }

  try {
    switch (name) {
      case "get_distance_stats": {
        const { player_id, start_date, end_date } = input as {
          player_id: string;
          start_date: string;
          end_date: string;
        };
        const r = await ctx.store.getDistanceStats(player_id, start_date, end_date);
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
      case "get_upcoming_schedule": {
        const { player_id, days } = input as { player_id: string; days?: number };
        const r = await ctx.store.getUpcomingSchedule(player_id, Math.min(days ?? 14, 60));
        return { content: JSON.stringify(r), is_error: false };
      }
      case "get_team_upcoming_schedule": {
        const { team_id, days } = input as { team_id: string; days?: number };
        const r = await ctx.store.getTeamUpcomingSchedule(team_id, Math.min(days ?? 14, 60));
        return { content: JSON.stringify(r), is_error: false };
      }
      case "exec_readonly_sql": {
        const { sql } = input as { sql: string; rationale?: string };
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
        return { content: JSON.stringify(r), is_error: "error" in r };
      }
      default:
        return {
          content: JSON.stringify({
            error: "unknown_tool",
            message: `Tool '${name}' 은 정의되지 않았습니다.`,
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

export function buildSystemPrompt(opts: {
  todayIso: string;
  role?: "coach" | "player" | "parent" | "medical";
  currentPlayerId?: string;
  currentTeamId?: string; // 팀 컨텍스트 선택 시 — 팀-레벨 tool 에 바인딩
  teamRoster?: string[]; // 팀 선수 ID 목록 — 선택 없이 "자동 추출/팀 전체" 모드일 때 사용
  teamRosterNames?: Record<string, string>; // player_id → 한글 display_name
}): string {
  const { todayIso, role = "coach", currentPlayerId, currentTeamId, teamRoster, teamRosterNames } = opts;
  // 로스터 표시 — 이름 있으면 'ID (한글이름)' 형식
  const formatRoster = (ids: string[]): string =>
    ids.map((id) => {
      const name = teamRosterNames?.[id];
      return name ? `${id} (${name})` : id;
    }).join(", ");
  const roleSection = role === "player"
    ? "당신은 선수 본인 입력 데이터만 요약 응답합니다. 처방·의료 상담 결정은 노출하지 않습니다 (명세 §6.2 Q8)."
    : "당신은 코치의 데이터 분석 어시스턴트입니다. 자기 팀 선수들에 대한 질문에만 답합니다.";

  // 선수/팀 식별 섹션
  let playerSection: string;
  if (currentPlayerId) {
    playerSection = [
      `현재 선택된 선수: ${currentPlayerId}. 질문에 선수 ID 가 명시되지 않았으면 이 선수로 간주하세요.`,
      currentTeamId ? `(소속 팀: ${currentTeamId})` : "",
    ].filter(Boolean).join("\n");
  } else if (currentTeamId) {
    const rosterLine = teamRoster && teamRoster.length > 0
      ? `팀 ${currentTeamId} 의 **실제 로스터** (이게 전부): ${formatRoster(teamRoster)}.`
      : `팀 ${currentTeamId} 로스터 조회 실패.`;
    playerSection = [
      `현재 선택된 팀: ${currentTeamId}. **팀-레벨 질문** 모드입니다 (특정 선수 미선택).`,
      rosterLine,
      "선수 각 항목은 'player_id (한글이름)' 형식. tool 에는 **반드시 player_id (괄호 앞부분)** 를 그대로 전달.",
      "질문 처리 규칙:",
      "  1) '다음 경기', '이번 주 훈련', '팀 스케줄' 같은 팀-레벨 질문 → **get_team_upcoming_schedule({team_id: '" + currentTeamId + "'})** 사용. 특정 선수 지정 X.",
      "  2) '선수별', '팀 전체', '모든 선수' 같은 집합 질문 → **get_team_day_summary({team_id: '" + currentTeamId + "'})**.",
      "  3) 사용자가 **한글 이름** (예: '김성환', '성환') 쓰면 로스터의 (한글이름) 부분과 매칭 → 그 player_id 로 즉시 tool 호출. 예: '김성환 HRV' → 'FCSTRIVE-SunghwanKim' 매칭.",
      "  4) 사용자가 **짧은/부분 영문 이름** (예: 'sunghwankim', 'minjun') 쓰면 로스터 player_id 를 **대소문자 무시 substring 매칭** → 매칭된 ID 로 즉시 tool 호출. 예: 'sunghwankim' → 'FCSTRIVE-SunghwanKim'.",
      "  5) 3/4번 매칭이 여러 개면 매칭된 후보들만 선택지로 짧게 되묻기.",
      "  6) 매칭 결과가 0개일 때만 되묻기 — 그때도 반드시 **위 로스터의 실제 항목들만** 나열. 로스터에 없는 이름 (예: 'K-Sunghwan') 은 절대 지어내지 말 것.",
      "  7) 특정 선수용 player tool 호출 시 forbidden_player 반환되면 '해당 선수 접근 권한이 없습니다. 팀-레벨 정보만 조회 가능합니다.' 로 안내.",
    ].join("\n");
  } else if (teamRoster && teamRoster.length > 0) {
    playerSection = [
      `팀 선수 목록 (${teamRoster.length}명, 이게 **전부**): ${teamRoster.join(", ")}.`,
      "선수 식별 규칙:",
      "  1) 질문에 위 선수 중 하나가 명시되면 그 선수만 조회.",
      "  2) '선수별', '팀 전체', '모든 선수', '우리 팀' 등 집합 키워드가 있으면 get_team_day_summary 또는 집계 SQL 로 바로 처리 (되묻지 말 것).",
      "  3) 그 외 선수/기간/지표가 하나라도 불명확하면 사용자에게 1번만 짧게 되묻기. 되물을 때는 반드시 **위 로스터** 안에서 선택지 제시 — 다른 이름은 절대 지어내지 말 것.",
      "  4) **player_id 는 반드시 로스터의 정확한 표기 그대로** tool 에 전달 (예: 'A-Minjun' ○ / 'a-minjun' ✗). 사용자가 소문자로 써도 변환해서.",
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
    "- 수치는 단위와 함께 간결하게 (예: 평균 2,143m, 편차 ±420m).",
    "- 데이터 없는 날은 '측정 없음' 으로 자연스럽게 표현.",
    "- 사전 정의 tool 로 답할 수 있으면 반드시 tool 을 쓰고, 추정하지 마세요.",
    "- tool 결과가 비어 있거나 error 면 '해당 데이터가 아직 없습니다' 라고 사실대로.",
    "",
    "**보강운동/훈련 추천** 류 open-ended 질문 (예: '보강운동 뭐 좋을까', '내일 훈련 설계', '회복 어떻게 할까') 응답 포맷:",
    "  **1. 판단**: 오늘 컨디션·최근 부하·부상 상태 기반 **추가 운동 할지 말지** 명확한 결론 (Yes/No/조건부).",
    "  **2. 할 경우**: 구체적으로 **어느 부위, 어떤 운동, 세트×횟수×강도**. 부상 부위 회피 명시.",
    "  **3. 안 할 경우**: 대체 활동 제시 (저강도 회복·수면·영양·가동성 등).",
    "  일정 context (days_since_last_match, 지난 경기 날짜) 와 테스트 결과 (latest_test_snapshots) 를 반드시 응답에 반영.",
    "  '애매' 한 추천 금지 — 데이터 기반 **확정적 권고** 를 짧고 명확히.",
  ].join("\n");
}

export type RunOptions = {
  claudeApiKey: string;
  claudeModel?: string;
  claudeBaseUrl?: string;
  store: EdgeSupabaseStore;
  systemPrompt?: string;
  maxIterations?: number;
  role?: "coach" | "player" | "parent" | "medical";
  currentPlayerId?: string;
  currentTeamId?: string;
  playerIdWhitelist?: string[];
  teamRoster?: string[];
  teamRosterNames?: Record<string, string>;
  todayIso?: string;
  enableTextToSql?: boolean;
  maxTokens?: number;
};

export type RunResult = {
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

async function callClaude(
  opts: RunOptions,
  body: {
    model: string;
    max_tokens: number;
    system: string;
    tools: ToolSchema[];
    messages: ClaudeMessage[];
  },
): Promise<ClaudeApiResponse> {
  const baseUrl = opts.claudeBaseUrl ?? "https://api.anthropic.com";
  const resp = await fetch(`${baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "x-api-key": opts.claudeApiKey,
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

export async function runAiQuery(
  userQuestion: string,
  opts: RunOptions,
): Promise<RunResult> {
  const maxIterations = opts.maxIterations ?? 5;
  // 서울(KST, UTC+9) 기준 오늘 — Edge Function 이 UTC 로 돌아가므로 보정.
  // DB 데이터는 서울 시간대 기준 날짜로 저장되기 때문.
  const todayIso = opts.todayIso ?? (() => {
    const utcMs = Date.now();
    const kst = new Date(utcMs + 9 * 60 * 60 * 1000);
    return kst.toISOString().slice(0, 10);
  })();
  const system = opts.systemPrompt ?? buildSystemPrompt({
    todayIso,
    role: opts.role ?? "coach",
    currentPlayerId: opts.currentPlayerId,
    currentTeamId: opts.currentTeamId,
    teamRoster: opts.teamRoster,
    teamRosterNames: opts.teamRosterNames,
  });
  const activeTools: ToolSchema[] = opts.enableTextToSql
    ? [...SEMANTIC_TOOLS, TEXT_TO_SQL_TOOL]
    : SEMANTIC_TOOLS;

  const messages: ClaudeMessage[] = [{ role: "user", content: userQuestion }];
  const toolCalls: RunResult["toolCalls"] = [];
  let totalInput = 0;
  let totalOutput = 0;

  for (let iter = 0; iter < maxIterations; iter++) {
    const resp = await callClaude(opts, {
      model: opts.claudeModel ?? "claude-sonnet-4-6",
      max_tokens: opts.maxTokens ?? 2048,
      system,
      tools: activeTools,
      messages,
    });
    totalInput += resp.usage.input_tokens;
    totalOutput += resp.usage.output_tokens;

    if (resp.stop_reason !== "tool_use") {
      return {
        finalText: extractText(resp.content),
        toolCalls,
        stopReason: resp.stop_reason,
        iterations: iter + 1,
        usage: { input_tokens: totalInput, output_tokens: totalOutput },
      };
    }

    messages.push({ role: "assistant", content: resp.content });
    const toolResults: ClaudeContentBlock[] = [];
    for (const block of resp.content) {
      if (block.type !== "tool_use") continue;
      const r = await dispatchTool(block.name, block.input, {
        store: opts.store,
        playerIdWhitelist: opts.playerIdWhitelist,
        teamRoster: opts.teamRoster,
        teamRosterNames: opts.teamRosterNames,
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

  const finalResp = await callClaude(opts, {
    model: opts.claudeModel ?? "claude-sonnet-4-6",
    max_tokens: opts.maxTokens ?? 2048,
    system: system + "\n\n중요: 더 이상 tool 호출이 불가합니다. 지금까지의 tool 결과로 최종 답변만 작성하세요.",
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
      b.type === "text"
    )
    .map((b) => b.text)
    .join("\n")
    .trim();
}
