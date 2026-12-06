import { describe, expect, it } from "vitest";
import {
  SupabasePlayerDataStore,
  supabaseConfigFromEnv,
} from "../src/index.js";
import type { FetchLike } from "../src/index.js";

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
    const noBody = status === 204 || status === 304;
    return new Response(noBody || body == null ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetch: fn, calls };
}

const baseConfig = {
  url: "https://xyz.supabase.co",
  anonKey: "anon-key-123",
};

describe("SupabasePlayerDataStore — HTTP shape", () => {
  it("getPlayerConfig → PostgREST /rest/v1/player_configs with filter", async () => {
    const mock = makeMock(() => ({
      body: [{ config: { periodization_model: "TP" } }],
    }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const cfg = await store.getPlayerConfig("A-Minjun");
    expect(mock.calls).toHaveLength(1);
    const c = mock.calls[0]!;
    expect(c.url).toContain("/rest/v1/player_configs");
    expect(c.url).toContain("player_id=eq.A-Minjun");
    expect(c.url).toContain("select=config");
    expect(c.method).toBe("GET");
    expect(c.headers.apikey).toBe("anon-key-123");
    expect(c.headers.Authorization).toBe("Bearer anon-key-123");
    expect(cfg?.periodization_model).toBe("TP");
  });

  it("getPlayerConfig 빈 결과 → null", async () => {
    const mock = makeMock(() => ({ body: [] }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const cfg = await store.getPlayerConfig("ghost");
    expect(cfg).toBeNull();
  });

  it("upsertPlayerConfig → POST with Prefer: merge-duplicates", async () => {
    const mock = makeMock(() => ({ status: 201 }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    await store.upsertPlayerConfig("A-Minjun", {
      periodization_model: "FP",
      wearable_source: "whoop",
    });
    const c = mock.calls[0]!;
    expect(c.method).toBe("POST");
    expect(c.url).toContain("/rest/v1/player_configs");
    expect(c.headers.Prefer).toContain("resolution=merge-duplicates");
    expect(c.body).toMatchObject({
      player_id: "A-Minjun",
      config: { periodization_model: "FP", wearable_source: "whoop" },
    });
  });

  it("upsertDailyInput → raw payload jsonb + injury/nordic 플래그 평탄화", async () => {
    const mock = makeMock(() => ({ status: 201 }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    await store.upsertDailyInput("A-Minjun", "2026-11-24", {
      internal_load: { rpe: 7, duration_min: 70 },
      injury_reported: true,
      nordic_imbalance_pct: 11.5,
    });
    const c = mock.calls[0]!;
    expect(c.method).toBe("POST");
    expect(c.url).toContain("/rest/v1/daily_inputs");
    expect(c.body).toMatchObject({
      player_id: "A-Minjun",
      date: "2026-11-24",
      injury_reported: true,
      nordic_imbalance_pct: 11.5,
    });
    // payload 는 raw input 전체 포함
    expect((c.body as any).payload.internal_load.rpe).toBe(7);
  });

  it("getDailyInput → payload + generated columns unpack", async () => {
    const mock = makeMock(() => ({
      body: [{
        payload: { internal_load: { rpe: 7, duration_min: 70 } },
        srpe_au: 490,
        whoop_day_strain_load: null,
        wellness_score: null,
      }],
    }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const rec = await store.getDailyInput("A-Minjun", "2026-11-24");
    expect(rec?.srpe_au).toBe(490);
    expect(rec?.player_id).toBe("A-Minjun");
    expect(rec?.date).toBe("2026-11-24");
  });

  it("getHistorySeries → RPC POST with p_ prefixed params", async () => {
    const mock = makeMock(() => ({
      body: {
        internal_duration_min: [60],
        srpe_au: [420],
        gps_acd_load: [2000],
        gps_hsr_sprint: [550],
        whoop_day_strain_load: [70],
        rmssd_history: [42],
      },
    }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const h = await store.getHistorySeries("p1", "2026-11-24", 28);
    const c = mock.calls[0]!;
    expect(c.method).toBe("POST");
    expect(c.url).toContain("/rest/v1/rpc/get_history_series");
    expect(c.body).toEqual({
      p_player_id: "p1",
      p_end_date: "2026-11-24",
      p_days: 28,
    });
    expect(h.srpe_au).toEqual([420]);
  });

  it("hasRecentTestWithin30d → RPC returns scalar boolean", async () => {
    const mock = makeMock(() => ({ body: true }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const r = await store.hasRecentTestWithin30d("p1", "2026-11-24");
    expect(r).toBe(true);
    expect(mock.calls[0]!.url).toContain("rpc/has_recent_test_within_30d");
  });

  it("getDaysAccumulated → RPC returns scalar int", async () => {
    const mock = makeMock(() => ({ body: 25 }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const d = await store.getDaysAccumulated("p1", "2026-11-24");
    expect(d).toBe(25);
  });

  it("getRestingHrBaseline → RPC with window_days param", async () => {
    const mock = makeMock(() => ({ body: 55 }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const b = await store.getRestingHrBaseline("p1", "2026-11-24", 14);
    expect(b).toBe(55);
    expect(mock.calls[0]!.body).toEqual({
      p_player_id: "p1",
      p_end_date: "2026-11-24",
      p_window_days: 14,
    });
  });

  it("listTestEvents → 날짜 역순 + 선택적 afterDate 필터", async () => {
    const mock = makeMock(() => ({ body: [] }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    await store.listTestEvents("p1", "2026-11-01");
    const c = mock.calls[0]!;
    expect(c.url).toContain("player_id=eq.p1");
    expect(c.url).toContain("order=date.desc");
    expect(c.url).toContain("date=gte.2026-11-01");
  });

  it("serviceKey 설정 시 apikey 로 service_role 전달", async () => {
    const mock = makeMock(() => ({ body: [] }));
    const store = new SupabasePlayerDataStore({
      ...baseConfig,
      serviceKey: "service-xyz",
      fetchImpl: mock.fetch,
    });
    await store.getPlayerConfig("p1");
    expect(mock.calls[0]!.headers.apikey).toBe("service-xyz");
    expect(mock.calls[0]!.headers.Authorization).toBe("Bearer service-xyz");
  });

  it("jwt 설정 시 Authorization 만 jwt, apikey 는 anonKey 유지", async () => {
    const mock = makeMock(() => ({ body: [] }));
    const store = new SupabasePlayerDataStore({
      ...baseConfig,
      jwt: "user-jwt-token",
      fetchImpl: mock.fetch,
    });
    await store.getPlayerConfig("p1");
    expect(mock.calls[0]!.headers.apikey).toBe("anon-key-123");
    expect(mock.calls[0]!.headers.Authorization).toBe("Bearer user-jwt-token");
  });

  it("non-OK 응답은 Error throw with status + body", async () => {
    const mock = makeMock(() => ({ status: 500, body: { message: "db error" } }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    await expect(store.getPlayerConfig("p1")).rejects.toThrow(/500/);
  });

  it("404 응답은 null 반환 (예외 없음)", async () => {
    const mock = makeMock(() => ({ status: 404 }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const r = await store.getPlayerConfig("p1");
    expect(r).toBeNull();
  });
});

describe("SupabasePlayerDataStore — AI semantic RPC", () => {
  it("getDistanceStats → RPC /rpc/get_distance_stats with p_ prefix", async () => {
    const mock = makeMock(() => ({
      body: {
        player_id: "A-Minjun",
        start_date: "2026-11-17",
        end_date: "2026-11-23",
        sample_count: 6,
        missing_days: 1,
        avg_m: 2143.5,
        stddev_m: 420.1,
        min_m: 1200,
        max_m: 2800,
        p25_m: 1950,
        p75_m: 2400,
        sum_m: 12861,
        unit: "meters",
      },
    }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const stats = await store.getDistanceStats(
      "A-Minjun",
      "2026-11-17",
      "2026-11-23",
    );
    const c = mock.calls[0]!;
    expect(c.method).toBe("POST");
    expect(c.url).toContain("/rest/v1/rpc/get_distance_stats");
    expect(c.body).toEqual({
      p_player_id: "A-Minjun",
      p_start_date: "2026-11-17",
      p_end_date: "2026-11-23",
    });
    expect(stats.avg_m).toBe(2143.5);
    expect(stats.stddev_m).toBe(420.1);
    expect(stats.sample_count).toBe(6);
    expect(stats.unit).toBe("meters");
  });

  it("getDistanceStats null 응답 → Error", async () => {
    const mock = makeMock(() => ({ status: 204 }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    await expect(
      store.getDistanceStats("p1", "2026-11-17", "2026-11-23"),
    ).rejects.toThrow(/get_distance_stats/);
  });

  it("getHrvOnDaysBeforeMatches → RPC with days_before/last_n_matches", async () => {
    const mock = makeMock(() => ({
      body: {
        player_id: "A-Minjun",
        days_before: 2,
        last_n_matches: 3,
        matches_found: 3,
        samples: [
          { match_date: "2026-11-15", target_date: "2026-11-13", hrv_ms: 56.2 },
          { match_date: "2026-11-08", target_date: "2026-11-06", hrv_ms: null },
          { match_date: "2026-11-01", target_date: "2026-10-30", hrv_ms: 61.8 },
        ],
        avg_hrv_ms: 59.0,
        unit: "ms",
      },
    }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const r = await store.getHrvOnDaysBeforeMatches("A-Minjun", 2, 3);
    const c = mock.calls[0]!;
    expect(c.method).toBe("POST");
    expect(c.url).toContain("/rest/v1/rpc/get_hrv_on_days_before_matches");
    expect(c.body).toEqual({
      p_player_id: "A-Minjun",
      p_days_before: 2,
      p_last_n_matches: 3,
    });
    expect(r.matches_found).toBe(3);
    expect(r.samples).toHaveLength(3);
    expect(r.samples[0]!.hrv_ms).toBe(56.2);
    expect(r.samples[1]!.hrv_ms).toBeNull();
    expect(r.avg_hrv_ms).toBe(59.0);
  });

  it("getHrvOnDaysBeforeMatches 디폴트 인자 — daysBefore=2, lastN=3", async () => {
    const mock = makeMock(() => ({
      body: {
        player_id: "p1",
        days_before: 2,
        last_n_matches: 3,
        matches_found: 0,
        samples: [],
        avg_hrv_ms: null,
        unit: "ms",
      },
    }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    await store.getHrvOnDaysBeforeMatches("p1");
    expect(mock.calls[0]!.body).toEqual({
      p_player_id: "p1",
      p_days_before: 2,
      p_last_n_matches: 3,
    });
  });

  it("execReadonlySql → RPC /rpc/exec_readonly_sql with p_sql", async () => {
    const mock = makeMock(() => ({
      body: { ok: true, rows: [{ x: 1 }], row_count: 1 },
    }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const r = await store.execReadonlySql("select 1 as x from daily_inputs limit 1");
    const c = mock.calls[0]!;
    expect(c.method).toBe("POST");
    expect(c.url).toContain("/rest/v1/rpc/exec_readonly_sql");
    expect(c.body).toEqual({
      p_sql: "select 1 as x from daily_inputs limit 1",
    });
    expect("ok" in r && r.ok).toBe(true);
  });

  it("execReadonlySql — DB 가드 거부 응답 형태 유지", async () => {
    const mock = makeMock(() => ({
      body: { error: "forbidden_keyword", message: "DDL 금지" },
    }));
    const store = new SupabasePlayerDataStore({ ...baseConfig, fetchImpl: mock.fetch });
    const r = await store.execReadonlySql("drop table players");
    expect("error" in r && r.error).toBe("forbidden_keyword");
  });
});

describe("supabaseConfigFromEnv", () => {
  it("URL + anonKey 있으면 config 생성", () => {
    const cfg = supabaseConfigFromEnv({
      SUPABASE_URL: "https://x.supabase.co",
      SUPABASE_ANON_KEY: "anon",
    } as NodeJS.ProcessEnv);
    expect(cfg.url).toBe("https://x.supabase.co");
    expect(cfg.anonKey).toBe("anon");
    expect(cfg.serviceKey).toBeUndefined();
  });

  it("serviceKey 선택적 포함", () => {
    const cfg = supabaseConfigFromEnv({
      SUPABASE_URL: "https://x.supabase.co",
      SUPABASE_ANON_KEY: "anon",
      SUPABASE_SERVICE_KEY: "svc",
    } as NodeJS.ProcessEnv);
    expect(cfg.serviceKey).toBe("svc");
  });

  it("URL 또는 anonKey 빠지면 throw", () => {
    expect(() =>
      supabaseConfigFromEnv({ SUPABASE_URL: "x" } as NodeJS.ProcessEnv),
    ).toThrow(/SUPABASE_/);
  });
});
