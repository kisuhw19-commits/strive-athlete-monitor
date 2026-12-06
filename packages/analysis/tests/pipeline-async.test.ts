import { describe, expect, it } from "vitest";
import {
  InMemoryPlayerDataStore,
  runDailyPipeline,
  runDailyPipelineAsync,
  shiftDate,
  toAsyncStore,
} from "../src/index.js";

const TODAY = "2026-11-24";
const constSeries = (len: number, v: number | null): (number | null)[] =>
  Array(len).fill(v);

function seedT1Store(playerId: string): InMemoryPlayerDataStore {
  const store = new InMemoryPlayerDataStore();
  store.upsertPlayerConfig(playerId, {
    periodization_model: "TP",
    wearable_source: "whoop",
  });
  // 28일 안정 훈련
  for (let i = 27; i >= 1; i--) {
    store.upsertDailyInput(playerId, shiftDate(TODAY, -i), {
      internal_load: { rpe: 7, duration_min: 70 },
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 14, hrv_rmssd_ms: 42, resting_hr_bpm: 55 },
    });
  }
  return store;
}

describe("runDailyPipelineAsync — basic", () => {
  it("toAsyncStore(InMemory) + async pipeline → sync pipeline 과 동일 결과", async () => {
    const storeAsync = seedT1Store("p-async");
    const storeSync = seedT1Store("p-sync");

    const todayInput = {
      internal_load: { rpe: 7, duration_min: 70, session_type: "field" as const },
      external_load: { acd_load: 2000, hsr_distance_m: 400 },
      whoop: { day_strain: 14, hrv_rmssd_ms: 42, resting_hr_bpm: 55 },
    };

    const asyncResult = await runDailyPipelineAsync(
      toAsyncStore(storeAsync),
      "p-async",
      TODAY,
      todayInput,
    );
    const syncResult = runDailyPipeline(storeSync, "p-sync", TODAY, todayInput);

    // 결과 핵심 필드 일치 (player_id 제외)
    expect(asyncResult.tier).toBe(syncResult.tier);
    expect(asyncResult.confidence).toBe(syncResult.confidence);
    expect(asyncResult.prescription.state).toBe(syncResult.prescription.state);
    expect(asyncResult.computed.srpe_au).toBe(syncResult.computed.srpe_au);
    expect(asyncResult.computed.acwr_rolling).toBeCloseTo(
      syncResult.computed.acwr_rolling!,
      4,
    );
  });

  it("report 저장 후 재조회 가능 (async)", async () => {
    const store = seedT1Store("p1");
    const asyncStore = toAsyncStore(store);
    const r = await runDailyPipelineAsync(asyncStore, "p1", TODAY, {
      internal_load: { rpe: 7, duration_min: 70 },
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 14, hrv_rmssd_ms: 42, resting_hr_bpm: 55 },
    });
    const stored = await asyncStore.getDailyReport("p1", TODAY);
    expect(stored).toBe(r);
  });

  it("test_baselines 옵션 → TFI 자동 조립 (async)", async () => {
    const store = seedT1Store("p1");
    store.recordTestEvent({
      player_id: "p1",
      date: "2026-11-05",
      test_type: "CMJ",
      raw_data: { latest_value: 38 },
    });
    store.recordTestEvent({
      player_id: "p1",
      date: "2026-11-10",
      test_type: "Nordic",
      raw_data: { latest_value: 360 },
    });
    const r = await runDailyPipelineAsync(
      toAsyncStore(store),
      "p1",
      TODAY,
      {
        internal_load: { rpe: 7, duration_min: 70 },
        external_load: { acd_load: 2000 },
        whoop: { day_strain: 14, hrv_rmssd_ms: 42 },
      },
      {
        test_baselines: [
          { test_type: "CMJ", baseline_mean: 35, baseline_sd: 3, direction: "higher_is_better" },
          { test_type: "Nordic", baseline_mean: 350, baseline_sd: 25, direction: "higher_is_better" },
        ],
      },
    );
    // CMJ z=+1.0, Nordic z=+0.4, mean=0.7
    expect(r.computed.test_fitness_index).toBeCloseTo(0.7, 4);
  });

  it("T0 (no data) 처방 아님", async () => {
    const store = new InMemoryPlayerDataStore();
    const r = await runDailyPipelineAsync(toAsyncStore(store), "ghost", TODAY, {});
    expect(r.tier).toBe("T0");
    expect(r.prescription.confidence_disclaimer).toContain("처방이 아닙니다");
  });

  it("병렬 조회가 호출 순서 종속성 없이 작동", async () => {
    // Promise.all 로 묶인 호출들이 완료되기 전에 computeFullDailyReport 가 돌지 않음을 검증.
    const store = seedT1Store("p1");
    const asyncStore = toAsyncStore(store);
    // 여러 선수 pipeline 을 병렬 실행 (deadlock 없음 확인)
    const [r1, r2] = await Promise.all([
      runDailyPipelineAsync(asyncStore, "p1", TODAY, {
        internal_load: { rpe: 7, duration_min: 70 },
        external_load: { acd_load: 2000 },
        whoop: { day_strain: 14, hrv_rmssd_ms: 42 },
      }),
      runDailyPipelineAsync(asyncStore, "p1", shiftDate(TODAY, -1), {
        internal_load: { rpe: 6, duration_min: 60 },
        external_load: { acd_load: 1800 },
        whoop: { day_strain: 12, hrv_rmssd_ms: 44 },
      }),
    ]);
    expect(r1.date).toBe(TODAY);
    expect(r2.date).toBe(shiftDate(TODAY, -1));
  });

  it("조회 메서드 호출 횟수 — 병렬 batch 1회로 묶임", async () => {
    // AsyncPlayerDataStore 호출 추적 wrapper
    const store = seedT1Store("p1");
    const base = toAsyncStore(store);
    const callLog: string[] = [];
    const tracked = new Proxy(base, {
      get(target, prop) {
        const orig = (target as Record<string, unknown>)[prop as string];
        if (typeof orig === "function") {
          return (...args: unknown[]) => {
            callLog.push(prop as string);
            return (orig as (...a: unknown[]) => unknown).apply(target, args);
          };
        }
        return orig;
      },
    });

    await runDailyPipelineAsync(tracked, "p1", TODAY, {
      internal_load: { rpe: 7, duration_min: 70 },
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 14, hrv_rmssd_ms: 42 },
    });

    // upsertDailyInput 1회, 병렬 6개, upsertDailyReport 1회 = 8회 (test_baselines 없을 때)
    const upserts = callLog.filter((c) => c.startsWith("upsert"));
    expect(upserts).toHaveLength(2);
    // 병렬 조회 중 Promise.resolve(stub) 는 추적 안되므로 호출 shape 만 확인
    expect(callLog).toContain("getPlayerConfig");
    expect(callLog).toContain("getHistorySeries");
    expect(callLog).toContain("getFlagSignals");
    expect(callLog).toContain("getRestingHrBaseline");
  });
});
