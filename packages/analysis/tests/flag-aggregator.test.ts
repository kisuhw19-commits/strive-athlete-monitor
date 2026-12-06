import { describe, expect, it } from "vitest";
import { aggregateFlags } from "../src/index.js";
import type { FlagAggregationInput } from "../src/index.js";

const baseT1: FlagAggregationInput = { tier: "T1" };

describe("aggregateFlags — 당일 단발 신호", () => {
  it("monotony > 2.0 → monotony_high", () => {
    const r = aggregateFlags({
      ...baseT1,
      today: { monotony: 2.1 },
    });
    expect(r.active_flags).toContain("monotony_high");
  });

  it("monotony 경계 2.0 정확히 → 발동 안함 (> 2.0)", () => {
    const r = aggregateFlags({ ...baseT1, today: { monotony: 2.0 } });
    expect(r.active_flags).not.toContain("monotony_high");
  });

  it("strain_percentile > 90 → strain_high (T4)", () => {
    const r = aggregateFlags({
      tier: "T4",
      today: { strain_percentile: 92 },
    });
    expect(r.active_flags).toContain("strain_high");
  });

  it("nordic_imbalance > 10% → nordic_imbalance", () => {
    const r = aggregateFlags({
      ...baseT1,
      today: { nordic_imbalance_pct: 11.76 },
    });
    expect(r.active_flags).toContain("nordic_imbalance");
  });

  it("nordic 임계 설정 override 20% → 11.76%는 미발동", () => {
    const r = aggregateFlags({
      ...baseT1,
      today: { nordic_imbalance_pct: 11.76 },
      thresholds: { nordic_imbalance_pct_max: 20 },
    });
    expect(r.active_flags).not.toContain("nordic_imbalance");
  });

  it("injury_reported → injury_reported + severity danger", () => {
    const r = aggregateFlags({
      ...baseT1,
      today: { injury_reported: true },
    });
    expect(r.active_flags).toContain("injury_reported");
    expect(r.injury_reported).toBe(true);
    const f = r.flag_details.find((x) => x.type === "injury_reported")!;
    expect(f.severity).toBe("danger");
  });

  it("resting_hr > baseline + 7 → resting_hr_high", () => {
    const r = aggregateFlags({
      ...baseT1,
      today: { resting_hr: 65 },
      resting_hr_baseline: 55, // 55+7=62 초과
    });
    expect(r.active_flags).toContain("resting_hr_high");
  });

  it("resting_hr 경계 baseline+7 정확히 → 미발동", () => {
    const r = aggregateFlags({
      ...baseT1,
      today: { resting_hr: 62 },
      resting_hr_baseline: 55,
    });
    expect(r.active_flags).not.toContain("resting_hr_high");
  });

  it("whoop_recovery < 34 → recovery_red", () => {
    const r = aggregateFlags({
      ...baseT1,
      today: { whoop_recovery: 30 },
    });
    expect(r.active_flags).toContain("recovery_red");
  });
});

describe("aggregateFlags — 지속일 플래그", () => {
  it("HRV 3일 연속 triggered → hrv_low", () => {
    const r = aggregateFlags({
      ...baseT1,
      history: {
        hrv_daily_triggered: [false, false, true, true, true],
      },
    });
    expect(r.active_flags).toContain("hrv_low");
    const f = r.flag_details.find((x) => x.type === "hrv_low")!;
    expect(f.evidence.consecutive_days).toBe(3);
  });

  it("HRV 2일만 연속 → 미발동", () => {
    const r = aggregateFlags({
      ...baseT1,
      history: {
        hrv_daily_triggered: [false, true, true],
      },
    });
    expect(r.active_flags).not.toContain("hrv_low");
  });

  it("HRV 당일 미충족 → reset, 과거 3일 연속이어도 미발동", () => {
    const r = aggregateFlags({
      ...baseT1,
      history: {
        hrv_daily_triggered: [true, true, true, false],
      },
    });
    expect(r.active_flags).not.toContain("hrv_low");
  });

  it("Sleep Performance < 70 연속 2일 → sleep_low (T1)", () => {
    const r = aggregateFlags({
      tier: "T1",
      history: { sleep_performance: [80, 60, 65] },
    });
    expect(r.active_flags).toContain("sleep_low");
  });

  it("Sleep Performance 1일만 → 미발동", () => {
    const r = aggregateFlags({
      tier: "T1",
      history: { sleep_performance: [80, 85, 60] },
    });
    expect(r.active_flags).not.toContain("sleep_low");
  });

  it("Wellness < 60 연속 3일 (T3) → wellness_low", () => {
    const r = aggregateFlags({
      tier: "T3",
      history: { wellness_score: [70, 55, 50, 45] },
    });
    expect(r.active_flags).toContain("wellness_low");
  });

  it("자가보고 수면 < 6h 연속 2일 (T3) → self_sleep_low", () => {
    const r = aggregateFlags({
      tier: "T3",
      history: { self_sleep_hours: [7, 5.5, 5.0] },
    });
    expect(r.active_flags).toContain("self_sleep_low");
  });

  it("null 값은 predicate false 처리 → 연속 끊김", () => {
    const r = aggregateFlags({
      tier: "T3",
      history: { wellness_score: [50, 50, null, 50, 50] },
    });
    // 마지막 2일만 연속, 3일 미달 → 미발동
    expect(r.active_flags).not.toContain("wellness_low");
  });

  it("지속일 임계 override — HRV 2일로 낮춤", () => {
    const r = aggregateFlags({
      ...baseT1,
      history: { hrv_daily_triggered: [false, true, true] },
      thresholds: { hrv_persistence_days: 2 },
    });
    expect(r.active_flags).toContain("hrv_low");
  });
});

describe("aggregateFlags — Tier 별 enabled 플래그 필터링 (§6.0)", () => {
  it("T3: HRV 3일 연속이어도 hrv_low 비활성", () => {
    const r = aggregateFlags({
      tier: "T3",
      history: { hrv_daily_triggered: [true, true, true] },
    });
    expect(r.active_flags).not.toContain("hrv_low");
  });

  it("T3: sleep_performance 2일 → T1 에서만 발동, T3 에서는 self_sleep_low 로만", () => {
    const r = aggregateFlags({
      tier: "T3",
      history: { sleep_performance: [60, 60] },
    });
    // T3 enabled 에 sleep_low 없음
    expect(r.active_flags).not.toContain("sleep_low");
  });

  it("T4: monotony 외에는 전부 비활성 (strain·injury 제외)", () => {
    const r = aggregateFlags({
      tier: "T4",
      today: {
        monotony: 2.5,
        injury_reported: true,
        whoop_recovery: 30, // 비활성
        resting_hr: 100,
      },
      resting_hr_baseline: 50,
      history: { hrv_daily_triggered: [true, true, true] },
    });
    expect(r.active_flags.sort()).toEqual(
      ["injury_reported", "monotony_high"].sort(),
    );
  });

  it("T2: HRV / Sleep / RHR / Recovery 모두 활성", () => {
    const r = aggregateFlags({
      tier: "T2",
      today: { whoop_recovery: 30, resting_hr: 65 },
      resting_hr_baseline: 55,
      history: {
        hrv_daily_triggered: [true, true, true],
        sleep_performance: [60, 60],
      },
    });
    expect(r.active_flags.sort()).toEqual(
      ["hrv_low", "recovery_red", "resting_hr_high", "sleep_low"].sort(),
    );
  });
});

describe("aggregateFlags — §D-02 danger 7일 비연속 합계", () => {
  it("danger 3일 (비연속) → danger_days_in_last_7 = 3", () => {
    const r = aggregateFlags({
      ...baseT1,
      history: {
        danger_days_bitmap: [true, false, true, false, false, true, false],
      },
    });
    expect(r.danger_days_in_last_7).toBe(3);
  });

  it("danger 2일 → 2 (medical consult 트리거 미달)", () => {
    const r = aggregateFlags({
      ...baseT1,
      history: {
        danger_days_bitmap: [true, false, false, false, false, true, false],
      },
    });
    expect(r.danger_days_in_last_7).toBe(2);
  });

  it("8일 이전 danger 는 7일 창에 포함되지 않음", () => {
    const r = aggregateFlags({
      ...baseT1,
      history: {
        // 8일 전(true) + 최근 7일 중 1일만 true
        danger_days_bitmap: [true, false, false, false, false, false, false, true],
      },
    });
    // 뒤에서 7개: [false×6, true] → count 1
    expect(r.danger_days_in_last_7).toBe(1);
  });

  it("danger 창 옵션 변경 가능 (14일)", () => {
    const r = aggregateFlags({
      ...baseT1,
      history: {
        danger_days_bitmap: [true, true, false, false, false, false, false, false, false, false],
      },
      thresholds: { danger_window_days: 14 },
    });
    expect(r.danger_days_in_last_7).toBe(2);
  });

  it("빈 bitmap → 0", () => {
    const r = aggregateFlags({ ...baseT1 });
    expect(r.danger_days_in_last_7).toBe(0);
  });
});

describe("aggregateFlags — 조합 시나리오", () => {
  it("T1 복합: HRV 3일 + Monotony 2.3 + injury → 3개 활성 + medical 트리거 조건", () => {
    const r = aggregateFlags({
      tier: "T1",
      today: { monotony: 2.3, injury_reported: true },
      history: {
        hrv_daily_triggered: [true, true, true, true],
        danger_days_bitmap: [true, false, true, false, false, true, false],
      },
    });
    expect(r.active_flags.sort()).toEqual(
      ["hrv_low", "injury_reported", "monotony_high"].sort(),
    );
    expect(r.injury_reported).toBe(true);
    expect(r.danger_days_in_last_7).toBe(3);
  });

  it("T3 복합: Wellness 3일 + self sleep 2일 → 두 플래그 모두 활성", () => {
    const r = aggregateFlags({
      tier: "T3",
      history: {
        wellness_score: [40, 45, 50],
        self_sleep_hours: [5.5, 5.0],
      },
    });
    expect(r.active_flags.sort()).toEqual(
      ["self_sleep_low", "wellness_low"].sort(),
    );
  });
});
