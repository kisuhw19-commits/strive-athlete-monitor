import { describe, expect, it, vi } from "vitest";
import {
  SupabasePlayerDataStore,
  runAiQuery,
  dispatchTool,
  buildSystemPrompt,
  SEMANTIC_TOOLS,
} from "../src/index.js";
import type {
  AiQueryOptions,
  ClaudeContentBlock,
  FetchLike,
} from "../src/index.js";

// =========================================================================
// 공용 mock 유틸
// =========================================================================
type ClaudeCall = {
  body: {
    model: string;
    max_tokens: number;
    system: string;
    tools: unknown[];
    messages: Array<{ role: string; content: unknown }>;
  };
  headers: Record<string, string>;
};

function claudeMock(
  responses: Array<{
    content: ClaudeContentBlock[];
    stop_reason: "end_turn" | "tool_use" | "max_tokens";
  }>,
): { fetch: FetchLike; calls: ClaudeCall[] } {
  const calls: ClaudeCall[] = [];
  let i = 0;
  const fn: FetchLike = async (_url, init = {}) => {
    const body = JSON.parse(init.body as string);
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ body, headers });
    const next = responses[i++];
    if (!next) {
      return new Response(JSON.stringify({ error: "no mock response" }), {
        status: 500,
      });
    }
    return new Response(
      JSON.stringify({
        id: `msg_${i}`,
        type: "message",
        role: "assistant",
        model: "claude-mock",
        content: next.content,
        stop_reason: next.stop_reason,
        stop_sequence: null,
        usage: { input_tokens: 100, output_tokens: 50 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  return { fetch: fn, calls };
}

function makeStore(fetchImpl: FetchLike): SupabasePlayerDataStore {
  return new SupabasePlayerDataStore({
    url: "https://x.supabase.co",
    anonKey: "anon",
    fetchImpl,
  });
}

function baseOptions(
  claudeFetch: FetchLike,
  store: SupabasePlayerDataStore,
  overrides: Partial<AiQueryOptions> = {},
): AiQueryOptions {
  return {
    claude: {
      apiKey: "sk-ant-test",
      fetchImpl: claudeFetch,
    },
    store,
    todayIso: "2026-11-24",
    ...overrides,
  };
}

// =========================================================================
// SEMANTIC_TOOLS 구조 검증
// =========================================================================
describe("SEMANTIC_TOOLS", () => {
  it("등록된 tool 은 모두 input_schema 를 가짐 (팀 집계 tool 은 date 만, 선수 tool 은 player_id 필수)", () => {
    expect(SEMANTIC_TOOLS.length).toBeGreaterThanOrEqual(2);
    for (const t of SEMANTIC_TOOLS) {
      expect(t.input_schema.type).toBe("object");
      // 팀/일자 기반 tool (date 로 전원 조회) vs 선수 tool 구분.
      const isDateBased = ["get_team_day_summary", "get_morning_readiness"].includes(t.name);
      if (isDateBased) {
        expect(t.input_schema.required).toContain("date");
      } else {
        expect(t.input_schema.required).toContain("player_id");
      }
    }
  });

  it("get_distance_stats · get_hrv_on_days_before_matches 모두 포함", () => {
    const names = SEMANTIC_TOOLS.map((t) => t.name);
    expect(names).toContain("get_distance_stats");
    expect(names).toContain("get_hrv_on_days_before_matches");
  });
});

// =========================================================================
// buildSystemPrompt
// =========================================================================
describe("buildSystemPrompt", () => {
  it("선수 role 이면 §6.2 Q8 처방 미노출 문구 포함", () => {
    const p = buildSystemPrompt({ todayIso: "2026-11-24", role: "player" });
    expect(p).toContain("처방");
    expect(p).toContain("§6.2 Q8");
  });

  it("코치 role 이 기본 + 오늘 날짜 포함", () => {
    const p = buildSystemPrompt({ todayIso: "2026-11-24" });
    expect(p).toContain("코치");
    expect(p).toContain("2026-11-24");
  });

  it("currentPlayerId 있으면 안내", () => {
    const p = buildSystemPrompt({
      todayIso: "2026-11-24",
      currentPlayerId: "A-Minjun",
    });
    expect(p).toContain("A-Minjun");
  });
});

// =========================================================================
// dispatchTool (store mock)
// =========================================================================
describe("dispatchTool", () => {
  it("get_distance_stats → store 메서드 호출 + JSON 직렬화", async () => {
    const store = {
      getDistanceStats: vi.fn().mockResolvedValue({
        player_id: "A-Minjun",
        avg_m: 2143,
        unit: "meters",
      }),
    } as unknown as SupabasePlayerDataStore;
    const r = await dispatchTool(
      "get_distance_stats",
      {
        player_id: "A-Minjun",
        start_date: "2026-11-17",
        end_date: "2026-11-23",
      },
      { store },
    );
    expect(r.is_error).toBe(false);
    expect(JSON.parse(r.content).avg_m).toBe(2143);
    expect(store.getDistanceStats).toHaveBeenCalledWith(
      "A-Minjun",
      "2026-11-17",
      "2026-11-23",
    );
  });

  it("get_hrv_on_days_before_matches — 디폴트 (2, 3) 적용", async () => {
    const store = {
      getHrvOnDaysBeforeMatches: vi.fn().mockResolvedValue({
        samples: [],
        matches_found: 0,
      }),
    } as unknown as SupabasePlayerDataStore;
    await dispatchTool(
      "get_hrv_on_days_before_matches",
      { player_id: "A-Minjun" },
      { store },
    );
    expect(store.getHrvOnDaysBeforeMatches).toHaveBeenCalledWith(
      "A-Minjun",
      2,
      3,
    );
  });

  it("unknown tool → is_error + 사용 가능 목록 안내", async () => {
    const store = {} as SupabasePlayerDataStore;
    const r = await dispatchTool("get_everything", { player_id: "A" }, { store });
    expect(r.is_error).toBe(true);
    expect(JSON.parse(r.content).error).toBe("unknown_tool");
  });

  it("playerIdWhitelist 밖이면 forbidden_player", async () => {
    const store = {
      getDistanceStats: vi.fn(),
    } as unknown as SupabasePlayerDataStore;
    const r = await dispatchTool(
      "get_distance_stats",
      { player_id: "X-Hacker", start_date: "2026-01-01", end_date: "2026-01-07" },
      { store, playerIdWhitelist: ["A-Minjun", "B-Chanhee"] },
    );
    expect(r.is_error).toBe(true);
    expect(JSON.parse(r.content).error).toBe("forbidden_player");
    expect(store.getDistanceStats).not.toHaveBeenCalled();
  });

  it("store 예외 → tool_execution_error 로 변환 (loop 중단 안 함)", async () => {
    const store = {
      getDistanceStats: vi.fn().mockRejectedValue(new Error("db timeout")),
    } as unknown as SupabasePlayerDataStore;
    const r = await dispatchTool(
      "get_distance_stats",
      { player_id: "A-Minjun", start_date: "2026-11-17", end_date: "2026-11-23" },
      { store },
    );
    expect(r.is_error).toBe(true);
    const parsed = JSON.parse(r.content);
    expect(parsed.error).toBe("tool_execution_error");
    expect(parsed.message).toMatch(/db timeout/);
  });
});

// =========================================================================
// runAiQuery — agent loop
// =========================================================================
describe("runAiQuery — agent loop", () => {
  it("1 round: tool_use 없이 end_turn → 바로 finalText", async () => {
    const claude = claudeMock([
      {
        content: [{ type: "text", text: "데이터가 없어서 답할 수 없습니다." }],
        stop_reason: "end_turn",
      },
    ]);
    const store = makeStore(async () => new Response("[]", { status: 200 }));
    const r = await runAiQuery(
      "지난 7일 평균 이동거리",
      baseOptions(claude.fetch, store),
    );
    expect(r.iterations).toBe(1);
    expect(r.stopReason).toBe("end_turn");
    expect(r.finalText).toContain("답할 수 없습니다");
    expect(r.toolCalls).toHaveLength(0);
    // Claude API 헤더 확인
    expect(claude.calls[0]!.headers["x-api-key"]).toBe("sk-ant-test");
    expect(claude.calls[0]!.headers["anthropic-version"]).toBe("2023-06-01");
  });

  it("2 round: tool_use → store 호출 → tool_result → end_turn", async () => {
    // Supabase RPC mock: get_distance_stats
    const supabaseFetch: FetchLike = async (url, _init) => {
      expect(String(url)).toContain("/rpc/get_distance_stats");
      return new Response(
        JSON.stringify({
          player_id: "A-Minjun",
          start_date: "2026-11-18",
          end_date: "2026-11-24",
          sample_count: 5,
          avg_m: 6120,
          stddev_m: 1867.35,
          unit: "meters",
        }),
        { status: 200 },
      );
    };
    const store = makeStore(supabaseFetch);

    const claude = claudeMock([
      {
        content: [
          { type: "text", text: "계산해보겠습니다." },
          {
            type: "tool_use",
            id: "toolu_1",
            name: "get_distance_stats",
            input: {
              player_id: "A-Minjun",
              start_date: "2026-11-18",
              end_date: "2026-11-24",
            },
          },
        ],
        stop_reason: "tool_use",
      },
      {
        content: [
          {
            type: "text",
            text: "지난 7일 평균 6,120m, 편차 ±1,867m 입니다.",
          },
        ],
        stop_reason: "end_turn",
      },
    ]);

    const r = await runAiQuery(
      "A-Minjun 지난 7일 평균 이동거리 알려줘",
      baseOptions(claude.fetch, store, { currentPlayerId: "A-Minjun" }),
    );
    expect(r.iterations).toBe(2);
    expect(r.stopReason).toBe("end_turn");
    expect(r.toolCalls).toHaveLength(1);
    expect(r.toolCalls[0]!.name).toBe("get_distance_stats");
    expect(r.toolCalls[0]!.is_error).toBe(false);
    expect(JSON.parse(r.toolCalls[0]!.result).avg_m).toBe(6120);
    expect(r.finalText).toContain("6,120m");
    // 두 번째 Claude 호출의 messages 에 assistant + tool_result user 포함
    const secondCall = claude.calls[1]!;
    expect(secondCall.body.messages).toHaveLength(3); // user / assistant / user(tool_result)
    expect(secondCall.body.messages[2]!.role).toBe("user");
  });

  it("3 round: 두 개 tool 연속 호출 (distance → hrv) 시나리오", async () => {
    const supabaseFetch: FetchLike = async (url) => {
      const u = String(url);
      if (u.includes("get_distance_stats")) {
        return new Response(JSON.stringify({ avg_m: 6120 }), { status: 200 });
      }
      if (u.includes("get_hrv_on_days_before_matches")) {
        return new Response(
          JSON.stringify({ matches_found: 3, avg_hrv_ms: 59 }),
          { status: 200 },
        );
      }
      return new Response("[]", { status: 200 });
    };
    const store = makeStore(supabaseFetch);

    const claude = claudeMock([
      {
        content: [
          {
            type: "tool_use",
            id: "t1",
            name: "get_distance_stats",
            input: {
              player_id: "A-Minjun",
              start_date: "2026-11-18",
              end_date: "2026-11-24",
            },
          },
        ],
        stop_reason: "tool_use",
      },
      {
        content: [
          {
            type: "tool_use",
            id: "t2",
            name: "get_hrv_on_days_before_matches",
            input: { player_id: "A-Minjun", days_before: 2, last_n_matches: 3 },
          },
        ],
        stop_reason: "tool_use",
      },
      {
        content: [{ type: "text", text: "이동거리 평균 6,120m, 경기 전 HRV 평균 59ms." }],
        stop_reason: "end_turn",
      },
    ]);
    const r = await runAiQuery(
      "A-Minjun 이번 주 이동거리랑 경기 2일전 HRV 알려줘",
      baseOptions(claude.fetch, store),
    );
    expect(r.iterations).toBe(3);
    expect(r.toolCalls).toHaveLength(2);
    expect(r.toolCalls.map((c) => c.name)).toEqual([
      "get_distance_stats",
      "get_hrv_on_days_before_matches",
    ]);
  });

  it("maxIterations 소진 — stopReason = max_iterations, 마지막 요약 1회 추가 호출", async () => {
    const supabaseFetch: FetchLike = async () =>
      new Response(JSON.stringify({ avg_m: 1 }), { status: 200 });
    const store = makeStore(supabaseFetch);

    // 2 iteration 모두 tool_use → 종료 후 1회 요약
    const claude = claudeMock([
      {
        content: [
          {
            type: "tool_use",
            id: "a",
            name: "get_distance_stats",
            input: {
              player_id: "A",
              start_date: "2026-11-18",
              end_date: "2026-11-24",
            },
          },
        ],
        stop_reason: "tool_use",
      },
      {
        content: [
          {
            type: "tool_use",
            id: "b",
            name: "get_distance_stats",
            input: {
              player_id: "A",
              start_date: "2026-11-18",
              end_date: "2026-11-24",
            },
          },
        ],
        stop_reason: "tool_use",
      },
      {
        content: [{ type: "text", text: "요약: 평균 1m." }],
        stop_reason: "end_turn",
      },
    ]);
    const r = await runAiQuery(
      "A 이동거리",
      baseOptions(claude.fetch, store, { maxIterations: 2 }),
    );
    expect(r.stopReason).toBe("max_iterations");
    expect(r.iterations).toBe(2);
    expect(r.toolCalls).toHaveLength(2);
    // 마지막 요약 호출은 tools=[] 로 전달
    const finalCall = claude.calls[2]!;
    expect(finalCall.body.tools).toEqual([]);
    expect(finalCall.body.system).toContain("더 이상 tool 호출이 불가합니다");
  });

  it("unknown tool 이 반환되도 디스패처가 에러 tool_result 로 처리 → 루프 지속", async () => {
    const store = makeStore(async () => new Response("[]"));
    const claude = claudeMock([
      {
        content: [
          {
            type: "tool_use",
            id: "x",
            name: "get_everything",
            input: { player_id: "A" },
          },
        ],
        stop_reason: "tool_use",
      },
      {
        content: [{ type: "text", text: "해당 쿼리는 지원되지 않습니다." }],
        stop_reason: "end_turn",
      },
    ]);
    const r = await runAiQuery("뭐든 다 보여줘", baseOptions(claude.fetch, store));
    expect(r.toolCalls).toHaveLength(1);
    expect(r.toolCalls[0]!.is_error).toBe(true);
    expect(JSON.parse(r.toolCalls[0]!.result).error).toBe("unknown_tool");
    expect(r.finalText).toContain("지원되지 않습니다");
  });

  it("playerIdWhitelist 적용 — 권한 밖 선수 → forbidden_player", async () => {
    const store = makeStore(async () => new Response("[]"));
    const claude = claudeMock([
      {
        content: [
          {
            type: "tool_use",
            id: "x",
            name: "get_distance_stats",
            input: {
              player_id: "X-Hacker",
              start_date: "2026-01-01",
              end_date: "2026-01-07",
            },
          },
        ],
        stop_reason: "tool_use",
      },
      {
        content: [{ type: "text", text: "권한 없음." }],
        stop_reason: "end_turn",
      },
    ]);
    const r = await runAiQuery(
      "X-Hacker 통계",
      baseOptions(claude.fetch, store, {
        playerIdWhitelist: ["A-Minjun", "B-Chanhee"],
      }),
    );
    expect(r.toolCalls[0]!.is_error).toBe(true);
    expect(JSON.parse(r.toolCalls[0]!.result).error).toBe("forbidden_player");
  });

  it("Claude API 500 응답 → Error throw", async () => {
    const claude: FetchLike = async () =>
      new Response(JSON.stringify({ error: "rate_limit" }), { status: 500 });
    const store = makeStore(async () => new Response("[]"));
    await expect(
      runAiQuery("질문", baseOptions(claude, store)),
    ).rejects.toThrow(/Claude API 500/);
  });

  it("todayIso 가 system prompt 에 주입됨", async () => {
    const claude = claudeMock([
      { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" },
    ]);
    const store = makeStore(async () => new Response("[]"));
    await runAiQuery(
      "오늘 날짜?",
      baseOptions(claude.fetch, store, { todayIso: "2027-03-15" }),
    );
    expect(claude.calls[0]!.body.system).toContain("2027-03-15");
  });
});
