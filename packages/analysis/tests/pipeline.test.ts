import { describe, expect, it } from "vitest";
import {
  InMemoryPlayerDataStore,
  runDailyPipeline,
  shiftDate,
} from "../src/index.js";

describe("runDailyPipeline — end-to-end", () => {
  it("28일 축적 후 T1 선수 → regular 처방까지 자동", () => {
    const store = new InMemoryPlayerDataStore();
    store.upsertPlayerConfig("p1", { periodization_model: "TP" });
    store.recordTestEvent({
      player_id: "p1",
      date: "2026-11-05",
      test_type: "CMJ",
      raw_data: { latest_value: 38 },
    });

    // 28일 안정 훈련 (오늘 포함)
    const today = "2026-11-22";
    for (let i = 27; i >= 1; i--) {
      runDailyPipeline(store, "p1", shiftDate(today, -i), {
        internal_load: { rpe: 7, duration_min: 60 },
        external_load: { acd_load: 2000 },
        whoop: { day_strain: 14, hrv_rmssd_ms: 42 + (i % 2), resting_hr_bpm: 55 },
      });
    }
    // 오늘 입력 + 리포트 산출
    const r = runDailyPipeline(store, "p1", today, {
      internal_load: { rpe: 7, duration_min: 60, session_type: "field" },
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 14, hrv_rmssd_ms: 42, resting_hr_bpm: 55 },
    });

    expect(r.tier).toBe("T1");
    expect(r.confidence).toBe("high");
    expect(r.load_metric_source.primary).toBe("gps_acd_load");
    expect(r.prescription.state).toBe("regular");
    expect(r.prescription.periodization_overlay).toContain("Bordonau");
    // 저장 확인
    expect(store.getDailyReport("p1", today)).not.toBeNull();
  });

  it("축적 10일 → T1 이지만 confidence=medium (21일 미만)", () => {
    const store = new InMemoryPlayerDataStore();
    const today = "2026-11-22";
    for (let i = 9; i >= 0; i--) {
      runDailyPipeline(store, "p1", shiftDate(today, -i), {
        internal_load: { rpe: 6, duration_min: 60 },
        external_load: { acd_load: 1800 },
        whoop: { day_strain: 12, hrv_rmssd_ms: 45 },
      });
    }
    const r = store.getDailyReport("p1", today)!;
    expect(r.tier).toBe("T1");
    expect(r.confidence).toBe("medium");
  });

  it("test_baselines 로 TFI 자동 조립", () => {
    const store = new InMemoryPlayerDataStore();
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

    const r = runDailyPipeline(
      store,
      "p1",
      "2026-11-22",
      {
        internal_load: { rpe: 7, duration_min: 60 },
        external_load: { acd_load: 2000 },
        whoop: { day_strain: 14 },
      },
      {
        test_baselines: [
          {
            test_type: "CMJ",
            baseline_mean: 35,
            baseline_sd: 3,
            direction: "higher_is_better",
          },
          {
            test_type: "Nordic",
            baseline_mean: 350,
            baseline_sd: 25,
            direction: "higher_is_better",
          },
        ],
      },
    );
    expect(r.computed.test_fitness_index).not.toBeNull();
    // CMJ z=+1.0, Nordic z=+0.4, mean=0.7
    expect(r.computed.test_fitness_index!).toBeCloseTo(0.7, 4);
  });

  it("RHR 상승 → resting_hr_high 플래그 자동 발화 (store 가 baseline 계산)", () => {
    const store = new InMemoryPlayerDataStore();
    const today = "2026-11-22";
    // 과거 14일 RHR 55
    for (let i = 14; i >= 1; i--) {
      runDailyPipeline(store, "p1", shiftDate(today, -i), {
        internal_load: { rpe: 6, duration_min: 60 },
        external_load: { acd_load: 2000 },
        whoop: { day_strain: 13, hrv_rmssd_ms: 42, resting_hr_bpm: 55 },
      });
    }
    // 오늘 RHR 65 (baseline 55 + 10 > +7 임계)
    const r = runDailyPipeline(store, "p1", today, {
      internal_load: { rpe: 7, duration_min: 60 },
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 14, resting_hr_bpm: 65 },
    });
    expect(r.aggregated_flags.active_flags).toContain("resting_hr_high");
  });

  it("최근 30일 테스트 없음 → T4 로 강등", () => {
    const store = new InMemoryPlayerDataStore();
    const today = "2026-11-22";
    runDailyPipeline(store, "p1", today, {
      internal_load: { rpe: 6, duration_min: 60 },
    });
    const r = store.getDailyReport("p1", today)!;
    expect(r.tier).toBe("T4");
    expect(r.confidence).toBe("advisory_only");
  });

  it("danger 플래그 저장 → 다음 날 pipeline 호출 시 danger_days_bitmap 집계", () => {
    const store = new InMemoryPlayerDataStore();
    // 2일 전 danger (injury_reported)
    runDailyPipeline(store, "p1", "2026-11-20", {
      internal_load: { rpe: 6, duration_min: 60 },
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 13 },
      injury_reported: true,
    });
    // 어제 — 정상
    runDailyPipeline(store, "p1", "2026-11-21", {
      internal_load: { rpe: 7, duration_min: 60 },
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 14 },
    });
    // 오늘 — 또 injury
    const r = runDailyPipeline(store, "p1", "2026-11-22", {
      internal_load: { rpe: 7, duration_min: 60 },
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 14 },
      injury_reported: true,
    });
    // bitmap: 지난 7일 중 11-20(T), 11-21(F), 11-22(T) → 2일만 (3일 미만)
    expect(r.aggregated_flags.danger_days_in_last_7).toBeGreaterThanOrEqual(2);
    // 오늘도 injury → medical consult 자동
    expect(r.prescription.medical_consult_recommended).toBe(true);
  });

  it("report 저장 후 재조회 — 동일 객체", () => {
    const store = new InMemoryPlayerDataStore();
    const r = runDailyPipeline(store, "p1", "2026-11-22", {
      internal_load: { rpe: 6, duration_min: 60 },
    });
    expect(store.getDailyReport("p1", "2026-11-22")).toBe(r);
  });
});
