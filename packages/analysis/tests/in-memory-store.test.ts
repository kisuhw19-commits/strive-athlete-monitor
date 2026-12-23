import { describe, expect, it } from "vitest";
import {
  InMemoryPlayerDataStore,
  diffDays,
  shiftDate,
  windowDates,
} from "../src/index.js";
import type { DailyInputPayload, TestEvent } from "../src/index.js";

describe("date-util", () => {
  it("shiftDate: 2026-11-22 -3 → 2026-11-19", () => {
    expect(shiftDate("2026-11-22", -3)).toBe("2026-11-19");
  });
  it("shiftDate: 월 넘어가기", () => {
    expect(shiftDate("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftDate("2026-02-28", 1)).toBe("2026-03-01");
  });
  it("diffDays: 29일차 수 계산", () => {
    expect(diffDays("2026-11-22", "2026-10-25")).toBe(28);
  });
  it("windowDates: 7일 창", () => {
    const w = windowDates("2026-11-22", 7);
    expect(w).toHaveLength(7);
    expect(w[0]).toBe("2026-11-16");
    expect(w[6]).toBe("2026-11-22");
  });
  it("windowDates: 0일은 빈 배열", () => {
    expect(windowDates("2026-11-22", 0)).toEqual([]);
  });
});

describe("InMemoryPlayerDataStore — 기본 CRUD", () => {
  it("config upsert/get", () => {
    const s = new InMemoryPlayerDataStore();
    expect(s.getPlayerConfig("p1")).toBeNull();
    s.upsertPlayerConfig("p1", { default_tier_cap: "T2", periodization_model: "TP" });
    const cfg = s.getPlayerConfig("p1");
    expect(cfg?.default_tier_cap).toBe("T2");
    expect(cfg?.periodization_model).toBe("TP");
  });

  it("daily input 저장 시 srpe_au 자동 계산", () => {
    const s = new InMemoryPlayerDataStore();
    s.upsertDailyInput("p1", "2026-11-22", {
      internal_load: { rpe: 7, duration_min: 75 },
    });
    const rec = s.getDailyInput("p1", "2026-11-22");
    expect(rec?.srpe_au).toBe(525);
  });

  it("WHOOP strain 저장 시 whoop_day_strain_load 자동 변환", () => {
    const s = new InMemoryPlayerDataStore();
    s.upsertDailyInput("p1", "2026-11-22", {
      internal_load: { rpe: 7, duration_min: 60 },
      whoop: { day_strain: 14.7 },
    });
    const rec = s.getDailyInput("p1", "2026-11-22");
    // (14.7/21) × 100 × (60/60) = 70.0
    expect(rec?.whoop_day_strain_load).toBeCloseTo(70.0, 2);
  });

  it("wellness_self_report 저장 시 wellness_score 자동 계산", () => {
    const s = new InMemoryPlayerDataStore();
    s.upsertDailyInput("p1", "2026-11-22", {
      wellness_self_report: {
        sleep_hours: 7.5,
        mood: 4,
        muscle_soreness: 2,
        stress: 3,
      },
    });
    expect(s.getDailyInput("p1", "2026-11-22")?.wellness_score).toBeCloseTo(68.75, 2);
  });

  it("WHOOP strain 범위 밖(22) → null 저장 (예외 삼킴)", () => {
    const s = new InMemoryPlayerDataStore();
    s.upsertDailyInput("p1", "2026-11-22", {
      whoop: { day_strain: 22 },
      internal_load: { duration_min: 60 },
    });
    expect(s.getDailyInput("p1", "2026-11-22")?.whoop_day_strain_load).toBeNull();
  });

  it("daily report upsert/get", () => {
    const s = new InMemoryPlayerDataStore();
    const dummy = { player_id: "p1", date: "2026-11-22" } as never;
    s.upsertDailyReport("p1", "2026-11-22", dummy);
    expect(s.getDailyReport("p1", "2026-11-22")).toBe(dummy);
  });
});

describe("InMemoryPlayerDataStore — getHistorySeries", () => {
  it("28일 창에 빠진 날은 null 로 채워짐", () => {
    const s = new InMemoryPlayerDataStore();
    // 7일만 입력
    for (let i = 0; i < 7; i++) {
      const d = shiftDate("2026-11-22", -i);
      s.upsertDailyInput("p1", d, {
        internal_load: { rpe: 6, duration_min: 60 },
        external_load: { acd_load: 2000 },
      });
    }
    const h = s.getHistorySeries("p1", "2026-11-22", 28);
    expect(h.internal_duration_min).toHaveLength(28);
    // 처음 21일은 null, 마지막 7일은 60
    expect(h.internal_duration_min.slice(0, 21).every((v) => v === null)).toBe(true);
    expect(h.internal_duration_min.slice(21).every((v) => v === 60)).toBe(true);
    expect(h.srpe_au.slice(21).every((v) => v === 360)).toBe(true);
    expect(h.gps_acd_load!.slice(21).every((v) => v === 2000)).toBe(true);
  });

  it("고속 0 m 는 0, 값이 아예 없으면 null (D-07)", () => {
    const s = new InMemoryPlayerDataStore();
    s.upsertDailyInput("p1", "2026-11-21", { external_load: { total_distance_m: 3000, hsr_distance_m: 0, sprint_distance_m: 0 } });
    s.upsertDailyInput("p1", "2026-11-22", { external_load: { total_distance_m: 3000 } });
    const h = s.getHistorySeries("p1", "2026-11-22", 3);
    expect(h.gps_hsr_sprint).toEqual([null, 0, null]);
    expect(h.gps_total_distance).toEqual([null, 3000, 3000]);
  });

  it("gps_hsr_sprint 는 hsr + sprint 합산", () => {
    const s = new InMemoryPlayerDataStore();
    s.upsertDailyInput("p1", "2026-11-22", {
      external_load: { hsr_distance_m: 400, sprint_distance_m: 150 },
    });
    const h = s.getHistorySeries("p1", "2026-11-22", 7);
    expect(h.gps_hsr_sprint![6]).toBe(550);
  });

  it("rmssd_history 는 whoop.hrv_rmssd_ms 에서 추출", () => {
    const s = new InMemoryPlayerDataStore();
    s.upsertDailyInput("p1", "2026-11-22", {
      whoop: { hrv_rmssd_ms: 42 },
    });
    const h = s.getHistorySeries("p1", "2026-11-22", 7);
    expect(h.rmssd_history![6]).toBe(42);
  });

  it("endDate 보다 미래의 데이터는 포함 안됨", () => {
    const s = new InMemoryPlayerDataStore();
    s.upsertDailyInput("p1", "2026-11-25", {
      internal_load: { rpe: 9, duration_min: 90 },
    });
    s.upsertDailyInput("p1", "2026-11-22", {
      internal_load: { rpe: 6, duration_min: 60 },
    });
    const h = s.getHistorySeries("p1", "2026-11-22", 7);
    // 창이 2026-11-16 ~ 2026-11-22 → 11-25 데이터는 포함 안됨
    expect(h.srpe_au[6]).toBe(360);
    expect(h.srpe_au.every((v) => v !== 810)).toBe(true);
  });
});

describe("InMemoryPlayerDataStore — getFlagSignals", () => {
  it("sleep_performance / resting_hr / wellness_score 추출", () => {
    const s = new InMemoryPlayerDataStore();
    for (let i = 0; i < 3; i++) {
      const d = shiftDate("2026-11-22", -i);
      s.upsertDailyInput("p1", d, {
        whoop: {
          sleep_performance: 60 + i,
          resting_hr_bpm: 55 + i,
          recovery_score: 40 + i,
        },
        wellness_self_report: { sleep_hours: 6, mood: 3 },
      });
    }
    const sig = s.getFlagSignals("p1", "2026-11-22", 7);
    expect(sig.sleep_performance_history).toEqual([
      null, null, null, null, 62, 61, 60,
    ]);
    expect(sig.resting_hr_today).toBe(55);
    expect(sig.whoop_recovery_today).toBe(40);
  });

  it("danger_days_bitmap — report.flags severity=danger 반영", () => {
    const s = new InMemoryPlayerDataStore();
    // 3일간 report 저장, 그중 2일만 danger
    const mkReport = (hasDanger: boolean) =>
      ({
        flags: hasDanger ? [{ type: "injury_reported", severity: "danger" }] : [],
        aggregated_flags: { flag_details: [] },
        computed: {},
      } as never);
    s.upsertDailyReport("p1", "2026-11-20", mkReport(true));
    s.upsertDailyReport("p1", "2026-11-21", mkReport(false));
    s.upsertDailyReport("p1", "2026-11-22", mkReport(true));
    const sig = s.getFlagSignals("p1", "2026-11-22", 7);
    expect(sig.danger_days_bitmap?.slice(-3)).toEqual([true, false, true]);
  });
});

describe("InMemoryPlayerDataStore — 테스트 이벤트", () => {
  const ev = (date: string, type: TestEvent["test_type"], value: number): TestEvent => ({
    player_id: "p1",
    date,
    test_type: type,
    raw_data: { latest_value: value },
  });

  it("recordTestEvent / listTestEvents", () => {
    const s = new InMemoryPlayerDataStore();
    s.recordTestEvent(ev("2026-11-01", "CMJ", 38));
    s.recordTestEvent(ev("2026-11-10", "Nordic", 360));
    expect(s.listTestEvents("p1")).toHaveLength(2);
    expect(s.listTestEvents("p1", "2026-11-05")).toHaveLength(1);
  });

  it("hasRecentTestWithin30d: 30일 안이면 true", () => {
    const s = new InMemoryPlayerDataStore();
    s.recordTestEvent(ev("2026-11-01", "CMJ", 38));
    expect(s.hasRecentTestWithin30d("p1", "2026-11-22")).toBe(true);
    // 32일 지난 테스트 → false
    s.recordTestEvent(ev("2026-09-01", "Nordic", 350));
    expect(s.hasRecentTestWithin30d("p2", "2026-11-22")).toBe(false);
  });

  it("getLatestTestSnapshots: 타입별 최신값만", () => {
    const s = new InMemoryPlayerDataStore();
    s.recordTestEvent(ev("2026-10-01", "CMJ", 35));
    s.recordTestEvent(ev("2026-11-01", "CMJ", 38));
    s.recordTestEvent(ev("2026-11-10", "Nordic", 360));
    const snaps = s.getLatestTestSnapshots("p1", "2026-11-22");
    const cmj = snaps.find((x) => x.test_type === "CMJ");
    expect(cmj?.latest_value).toBe(38);
    expect(cmj?.measured_at).toBe("2026-11-01");
    const nordic = snaps.find((x) => x.test_type === "Nordic");
    expect(nordic?.latest_value).toBe(360);
  });

  it("지원하지 않는 test_type (FMS, Forceframe) 는 TFI snapshot 에서 제외", () => {
    const s = new InMemoryPlayerDataStore();
    s.recordTestEvent(ev("2026-11-01", "FMS" as never, 15));
    s.recordTestEvent(ev("2026-11-01", "CMJ", 38));
    const snaps = s.getLatestTestSnapshots("p1", "2026-11-22");
    expect(snaps.map((s) => s.test_type).sort()).toEqual(["CMJ"]);
  });
});

describe("InMemoryPlayerDataStore — 축적 일수 + RHR baseline", () => {
  it("getDaysAccumulated: first input ~ endDate 포함 일수", () => {
    const s = new InMemoryPlayerDataStore();
    s.upsertDailyInput("p1", "2026-11-01", { internal_load: { rpe: 5, duration_min: 60 } });
    s.upsertDailyInput("p1", "2026-11-22", { internal_load: { rpe: 6, duration_min: 60 } });
    expect(s.getDaysAccumulated("p1", "2026-11-22")).toBe(22);
  });

  it("getDaysAccumulated: 데이터 없으면 0", () => {
    const s = new InMemoryPlayerDataStore();
    expect(s.getDaysAccumulated("p1", "2026-11-22")).toBe(0);
  });

  it("getRestingHrBaseline: 당일 제외 14일 평균", () => {
    const s = new InMemoryPlayerDataStore();
    for (let i = 1; i <= 14; i++) {
      const d = shiftDate("2026-11-22", -i);
      s.upsertDailyInput("p1", d, { whoop: { resting_hr_bpm: 55 } });
    }
    // 당일에는 다른 값 넣어도 baseline 에 안 들어감
    s.upsertDailyInput("p1", "2026-11-22", { whoop: { resting_hr_bpm: 70 } });
    expect(s.getRestingHrBaseline("p1", "2026-11-22")).toBe(55);
  });

  it("RHR 유효값 없으면 null", () => {
    const s = new InMemoryPlayerDataStore();
    expect(s.getRestingHrBaseline("p1", "2026-11-22")).toBeNull();
  });
});
