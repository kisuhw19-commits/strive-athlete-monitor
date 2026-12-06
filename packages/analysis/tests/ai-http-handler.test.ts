import { describe, expect, it } from "vitest";
import {
  SupabasePlayerDataStore,
  handleAiQuery,
  handleAiToolsCatalog,
} from "../src/index.js";
import type { AiHandlerDeps, FetchLike } from "../src/index.js";

function supabaseMock(responder: (url: string) => unknown): FetchLike {
  return async (url) =>
    new Response(JSON.stringify(responder(String(url))), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
}

function makeDeps(
  partial: Partial<AiHandlerDeps> = {},
  supabaseFetch: FetchLike = supabaseMock(() => []),
): AiHandlerDeps {
  return {
    store: new SupabasePlayerDataStore({
      url: "https://x.supabase.co",
      anonKey: "anon",
      fetchImpl: supabaseFetch,
    }),
    todayIso: () => "2026-11-24",
    ...partial,
  };
}

function postJson(body: unknown): Request {
  return new Request("http://localhost/ai/query", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost" },
    body: JSON.stringify(body),
  });
}

describe("handleAiQuery — 입력 검증", () => {
  it("OPTIONS preflight → 204 + CORS 헤더", async () => {
    const r = await handleAiQuery(
      new Request("http://localhost/ai/query", {
        method: "OPTIONS",
        headers: { Origin: "http://localhost" },
      }),
      makeDeps(),
    );
    expect(r.status).toBe(204);
    expect(r.headers.get("Access-Control-Allow-Methods")).toContain("POST");
  });

  it("GET → 405", async () => {
    const r = await handleAiQuery(
      new Request("http://localhost/ai/query", { method: "GET" }),
      makeDeps(),
    );
    expect(r.status).toBe(405);
  });

  it("invalid JSON → 400 invalid_json", async () => {
    const r = await handleAiQuery(
      new Request("http://localhost/ai/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "not-json",
      }),
      makeDeps(),
    );
    expect(r.status).toBe(400);
    const j = await r.json();
    expect(j.error).toBe("invalid_json");
  });

  it("question 누락 → 400 missing_question", async () => {
    const r = await handleAiQuery(postJson({}), makeDeps());
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe("missing_question");
  });

  it("question 너무 긴 경우 → 400 question_too_long", async () => {
    const r = await handleAiQuery(
      postJson({ question: "a".repeat(1001) }),
      makeDeps(),
    );
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe("question_too_long");
  });
});

describe("handleAiQuery — Mock-Claude 모드 (ANTHROPIC_API_KEY 없음)", () => {
  it("'이동거리' 키워드 → get_distance_stats 호출 + 한국어 포맷 응답", async () => {
    const supa = supabaseMock((url) => {
      if (url.includes("/rpc/get_distance_stats")) {
        return {
          player_id: "A-Minjun",
          start_date: "2026-11-18",
          end_date: "2026-11-24",
          sample_count: 5,
          missing_days: 2,
          avg_m: 6120,
          stddev_m: 1867,
          min_m: 3200,
          max_m: 8200,
          p25_m: 5800,
          p75_m: 7100,
          sum_m: 30600,
          unit: "meters",
        };
      }
      return [];
    });
    const deps = makeDeps({}, supa);
    const r = await handleAiQuery(
      postJson({ question: "지난 7일 이동거리 평균", playerId: "A-Minjun" }),
      deps,
    );
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.ok).toBe(true);
    expect(j.mode).toBe("mock");
    expect(j.toolCalls).toHaveLength(1);
    expect(j.toolCalls[0].name).toBe("get_distance_stats");
    expect(j.finalText).toContain("6,120m");
    expect(j.finalText).toContain("±1,867m");
    expect(j.finalText).toContain("샘플 5일");
  });

  it("'HRV' 키워드 → get_hrv_on_days_before_matches + 샘플 리스트 포맷", async () => {
    const supa = supabaseMock((url) => {
      if (url.includes("/rpc/get_hrv_on_days_before_matches")) {
        return {
          player_id: "A-Minjun",
          days_before: 2,
          last_n_matches: 3,
          matches_found: 3,
          samples: [
            { match_date: "2026-11-17", target_date: "2026-11-15", hrv_ms: 56.2 },
            { match_date: "2026-11-10", target_date: "2026-11-08", hrv_ms: null },
            { match_date: "2026-11-03", target_date: "2026-11-01", hrv_ms: 61.8 },
          ],
          avg_hrv_ms: 59,
          unit: "ms",
        };
      }
      return [];
    });
    const r = await handleAiQuery(
      postJson({ question: "지난 3경기 2일전 HRV", playerId: "A-Minjun" }),
      makeDeps({}, supa),
    );
    const j = await r.json();
    expect(j.toolCalls[0].name).toBe("get_hrv_on_days_before_matches");
    expect(j.finalText).toContain("56.2");
    expect(j.finalText).toContain("측정 없음");
    expect(j.finalText).toContain("61.8");
    expect(j.finalText).toContain("평균: 59");
  });

  it("매칭 키워드 없으면 가이드 문구", async () => {
    const r = await handleAiQuery(
      postJson({ question: "안녕?", playerId: "A-Minjun" }),
      makeDeps(),
    );
    const j = await r.json();
    expect(j.finalText).toContain("질문을 더 구체적으로");
    expect(j.toolCalls).toHaveLength(0);
  });

  it("데이터 없는 날 → '측정 없음' 처리", async () => {
    const supa = supabaseMock((url) => {
      if (url.includes("/rpc/get_distance_stats")) {
        return { sample_count: 0, missing_days: 7, unit: "meters" };
      }
      return [];
    });
    const r = await handleAiQuery(
      postJson({ question: "이동거리 7일", playerId: "A-Minjun" }),
      makeDeps({}, supa),
    );
    const j = await r.json();
    expect(j.finalText).toContain("데이터가 없습니다");
  });
});

describe("handleAiQuery — 실 Claude 모드 (ANTHROPIC_API_KEY 설정)", () => {
  it("claudeFetchImpl 로 mock Claude → finalText 반환 + mode=claude", async () => {
    // Supabase RPC mock
    const supa = supabaseMock((url) => {
      if (url.includes("/rpc/get_distance_stats")) {
        return { avg_m: 6120, sample_count: 5 };
      }
      return [];
    });
    // Claude API mock — 2 turns (tool_use → end_turn)
    let claudeCall = 0;
    const claudeFetch: FetchLike = async (url, init) => {
      claudeCall++;
      const body = JSON.parse((init as RequestInit).body as string);
      if (claudeCall === 1) {
        // Claude 가 tool_use 로 응답
        expect(body.tools.length).toBeGreaterThan(0);
        return new Response(
          JSON.stringify({
            id: "m1",
            type: "message",
            role: "assistant",
            model: "mock",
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
            stop_sequence: null,
            usage: { input_tokens: 200, output_tokens: 80 },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          id: "m2",
          type: "message",
          role: "assistant",
          model: "mock",
          content: [
            { type: "text", text: "이번 주 평균 이동거리 6,120m 입니다." },
          ],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 150, output_tokens: 40 },
        }),
        { status: 200 },
      );
    };
    const deps = makeDeps({
      claudeApiKey: "sk-ant-test",
      claudeFetchImpl: claudeFetch,
    }, supa);
    const r = await handleAiQuery(
      postJson({
        question: "A-Minjun 이번 주 이동거리",
        playerId: "A-Minjun",
      }),
      deps,
    );
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.mode).toBe("claude");
    expect(j.iterations).toBe(2);
    expect(j.finalText).toContain("6,120m");
    expect(j.toolCalls).toHaveLength(1);
    expect(j.usage.input_tokens).toBe(350);
  });

  it("Claude API 실패 → 500 internal_error (핸들러에서 포장)", async () => {
    const supa = supabaseMock(() => []);
    const claudeFetch: FetchLike = async () =>
      new Response("rate limit", { status: 429 });
    const r = await handleAiQuery(
      postJson({ question: "뭐든", playerId: "A-Minjun" }),
      makeDeps({ claudeApiKey: "sk", claudeFetchImpl: claudeFetch }, supa),
    );
    expect(r.status).toBe(500);
    expect((await r.json()).error).toBe("internal_error");
  });
});

describe("handleAiToolsCatalog", () => {
  it("SEMANTIC_TOOLS 전체 노출 + mode 플래그 + 시스템 프롬프트 미리보기", async () => {
    const r = handleAiToolsCatalog(
      new Request("http://localhost/ai/tools", { method: "GET" }),
      makeDeps(),
    );
    const j = await r.json();
    expect(j.ok).toBe(true);
    expect(j.mode).toBe("mock");
    expect(j.tools.length).toBeGreaterThanOrEqual(2);
    expect(j.systemPromptPreview).toContain("2026-11-24");
  });

  it("claudeApiKey 설정 시 mode=claude", async () => {
    const r = handleAiToolsCatalog(
      new Request("http://localhost/ai/tools", { method: "GET" }),
      makeDeps({ claudeApiKey: "sk" }),
    );
    expect((await r.json()).mode).toBe("claude");
  });
});

describe("CORS", () => {
  it("allowedOrigins 화이트리스트 밖 origin → null 반환", async () => {
    const r = await handleAiQuery(
      new Request("http://localhost/ai/query", {
        method: "OPTIONS",
        headers: { Origin: "http://evil.com" },
      }),
      makeDeps({ allowedOrigins: ["http://trusted.com"] }),
    );
    expect(r.headers.get("Access-Control-Allow-Origin")).toBe("null");
  });

  it("'*' 와일드카드 → 요청 origin 그대로 echo", async () => {
    const r = await handleAiQuery(
      new Request("http://localhost/ai/query", {
        method: "OPTIONS",
        headers: { Origin: "http://foo.com" },
      }),
      makeDeps({ allowedOrigins: ["*"] }),
    );
    expect(r.headers.get("Access-Control-Allow-Origin")).toBe("http://foo.com");
  });
});
