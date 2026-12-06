import { describe, expect, it } from "vitest";
import {
  BkendPlayerDataStore,
  InMemoryPlayerDataStore,
  bkendConfigFromEnv,
  toAsyncStore,
} from "../src/index.js";
import type { FetchLike } from "../src/index.js";

// fetch mock — 각 call 을 캡쳐해 테스트가 URL/method/headers/body 검증 가능
type Call = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
};

function makeMock(
  responder: (call: Call) => { status?: number; body?: unknown },
): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fn: FetchLike = async (url, init = {}) => {
    const call: Call = {
      url: String(url),
      method: (init.method ?? "GET").toUpperCase(),
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(init.body as string) : null,
    };
    calls.push(call);
    const { status = 200, body = null } = responder(call);
    // 204 / 304 는 body 없이 생성해야 함 (Response 사양)
    const noBodyStatus = status === 204 || status === 304;
    const bodyText = noBodyStatus || body == null ? null : JSON.stringify(body);
    return new Response(bodyText, {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetch: fn, calls };
}

const baseConfig = {
  apiUrl: "https://api.bkend.ai/v1",
  token: "test-token",
  projectId: "proj-xyz",
};

describe("BkendPlayerDataStore — HTTP shape", () => {
  it("getPlayerConfig → GET /players/:id/config + Bearer + Project header", async () => {
    const mock = makeMock(() => ({ body: { periodization_model: "TP" } }));
    const store = new BkendPlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const cfg = await store.getPlayerConfig("A-Minjun");
    expect(mock.calls).toHaveLength(1);
    const c = mock.calls[0]!;
    expect(c.url).toBe("https://api.bkend.ai/v1/players/A-Minjun/config");
    expect(c.method).toBe("GET");
    expect(c.headers.Authorization).toBe("Bearer test-token");
    expect(c.headers["X-Project-Id"]).toBe("proj-xyz");
    expect(cfg?.periodization_model).toBe("TP");
  });

  it("getPlayerConfig 404 → null", async () => {
    const mock = makeMock(() => ({ status: 404 }));
    const store = new BkendPlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const cfg = await store.getPlayerConfig("missing");
    expect(cfg).toBeNull();
  });

  it("upsertPlayerConfig → PUT /players/:id/config + body", async () => {
    const mock = makeMock(() => ({ status: 204 }));
    const store = new BkendPlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    await store.upsertPlayerConfig("A-Minjun", {
      periodization_model: "FP",
      wearable_source: "whoop",
    });
    const c = mock.calls[0]!;
    expect(c.method).toBe("PUT");
    expect(c.url).toContain("/players/A-Minjun/config");
    expect(c.body).toEqual({
      periodization_model: "FP",
      wearable_source: "whoop",
    });
  });

  it("upsertDailyInput → PUT /players/:id/daily-inputs/:date", async () => {
    const mock = makeMock(() => ({ status: 204 }));
    const store = new BkendPlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    await store.upsertDailyInput("A-Minjun", "2026-11-24", {
      internal_load: { rpe: 7, duration_min: 70 },
    });
    const c = mock.calls[0]!;
    expect(c.method).toBe("PUT");
    expect(c.url).toContain("/players/A-Minjun/daily-inputs/2026-11-24");
    expect(c.body).toMatchObject({
      internal_load: { rpe: 7, duration_min: 70 },
    });
  });

  it("getHistorySeries → GET with query string end/days", async () => {
    const mock = makeMock(() => ({
      body: {
        internal_duration_min: [60],
        srpe_au: [420],
      },
    }));
    const store = new BkendPlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const h = await store.getHistorySeries("p1", "2026-11-24", 28);
    const c = mock.calls[0]!;
    expect(c.url).toContain("/players/p1/history");
    expect(c.url).toContain("end=2026-11-24");
    expect(c.url).toContain("days=28");
    expect(h.srpe_au).toEqual([420]);
  });

  it("recordTestEvent → POST /test-events + body", async () => {
    const mock = makeMock(() => ({ status: 201 }));
    const store = new BkendPlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    await store.recordTestEvent({
      player_id: "A-Minjun",
      date: "2026-11-05",
      test_type: "CMJ",
      raw_data: { latest_value: 38 },
    });
    const c = mock.calls[0]!;
    expect(c.method).toBe("POST");
    expect(c.url).toContain("/test-events");
    expect(c.body).toMatchObject({ player_id: "A-Minjun", test_type: "CMJ" });
  });

  it("hasRecentTestWithin30d → unwraps { has_recent }", async () => {
    const mock = makeMock(() => ({ body: { has_recent: true } }));
    const store = new BkendPlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const r = await store.hasRecentTestWithin30d("p1", "2026-11-24");
    expect(r).toBe(true);
  });

  it("hasRecentTestWithin30d 404 → false", async () => {
    const mock = makeMock(() => ({ status: 404 }));
    const store = new BkendPlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const r = await store.hasRecentTestWithin30d("p1", "2026-11-24");
    expect(r).toBe(false);
  });

  it("getDaysAccumulated → unwraps { days }", async () => {
    const mock = makeMock(() => ({ body: { days: 25 } }));
    const store = new BkendPlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const d = await store.getDaysAccumulated("p1", "2026-11-24");
    expect(d).toBe(25);
  });

  it("getRestingHrBaseline → unwraps { baseline_bpm } + window query", async () => {
    const mock = makeMock(() => ({ body: { baseline_bpm: 55 } }));
    const store = new BkendPlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const b = await store.getRestingHrBaseline("p1", "2026-11-24", 14);
    expect(b).toBe(55);
    expect(mock.calls[0]!.url).toContain("window=14");
  });

  it("non-OK non-404 응답은 Error throw", async () => {
    const mock = makeMock(() => ({ status: 500, body: { error: "boom" } }));
    const store = new BkendPlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    await expect(store.getPlayerConfig("p1")).rejects.toThrow(/500/);
  });

  it("listTestEvents 빈 응답 → []", async () => {
    const mock = makeMock(() => ({ status: 404 }));
    const store = new BkendPlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const events = await store.listTestEvents("p1");
    expect(events).toEqual([]);
  });

  it("apiUrl 끝 슬래시 유무 무관하게 동작", async () => {
    for (const url of [
      "https://api.bkend.ai/v1",
      "https://api.bkend.ai/v1/",
    ]) {
      const mock = makeMock(() => ({ body: null }));
      const store = new BkendPlayerDataStore({
        ...baseConfig,
        apiUrl: url,
        fetchImpl: mock.fetch,
      });
      await store.getPlayerConfig("p1");
      expect(mock.calls[0]!.url).toContain("api.bkend.ai/v1/players/");
    }
  });
});

describe("bkendConfigFromEnv", () => {
  it("환경변수 3개 전부 있으면 config 생성", () => {
    const cfg = bkendConfigFromEnv({
      BKEND_API_URL: "https://x/v1",
      BKEND_TOKEN: "t",
      BKEND_PROJECT_ID: "p",
    } as NodeJS.ProcessEnv);
    expect(cfg.apiUrl).toBe("https://x/v1");
    expect(cfg.token).toBe("t");
    expect(cfg.projectId).toBe("p");
  });

  it("하나라도 빠지면 throw", () => {
    expect(() =>
      bkendConfigFromEnv({ BKEND_API_URL: "x" } as NodeJS.ProcessEnv),
    ).toThrow(/BKEND_/);
  });
});

describe("toAsyncStore — sync InMemory → async wrapper", () => {
  it("모든 메서드가 Promise 반환, 값은 그대로", async () => {
    const sync = new InMemoryPlayerDataStore();
    sync.upsertPlayerConfig("p1", { periodization_model: "TP" });
    sync.upsertDailyInput("p1", "2026-11-22", {
      internal_load: { rpe: 7, duration_min: 70 },
    });
    const async = toAsyncStore(sync);

    const cfg = await async.getPlayerConfig("p1");
    expect(cfg?.periodization_model).toBe("TP");

    const rec = await async.getDailyInput("p1", "2026-11-22");
    expect(rec?.srpe_au).toBe(490);  // 7*70
  });

  it("실제 analysis 플로우에 투입 가능 (Promise.all 호환)", async () => {
    const sync = new InMemoryPlayerDataStore();
    const async = toAsyncStore(sync);
    const results = await Promise.all([
      async.getPlayerConfig("p1"),
      async.getDailyReport("p1", "2026-11-22"),
    ]);
    expect(results).toEqual([null, null]);
  });
});
