import { describe, expect, it } from "vitest";
import {
  computeAcwr,
  computeDualAcwrDiscrepancy,
  computeHrvDaily,
  computeHrvWithPersistence,
  computeMonotony,
  computeNordicImbalance,
  computeSrpe,
  computeTestFitnessIndex,
  computeTier,
  computeTrimp,
  computeWellness,
  computeWhoopStrainToLoad,
  resolveLoadMetricSource,
} from "../src/index.js";
import type {
  LoadFallbackInput,
  TestFitnessComponent,
  TestFitnessTestType,
  Tier,
  TierBase,
  TierInput,
  TrimpHrSample,
  TrimpZoneMinutes,
} from "../src/index.js";
import { getFixtureById, loadFixtures } from "./fixture-loader.js";

const SPEC_VERSION = "sports-science-advisor@1.0.4";

const withinTolerance = (actual: number, expected: number, tolerance = 0) => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
};

describe("formulas.yaml meta", () => {
  it("spec_version matches current spec version", () => {
    expect(loadFixtures().meta.spec_version).toBe(SPEC_VERSION);
  });
});

describe("sRPE (§5.1)", () => {
  it("fixture: srpe-basic", () => {
    const f = getFixtureById("srpe-basic");
    const rpe = f.inputs.rpe!.value as number;
    const duration = f.inputs.duration_min!.value as number;
    const result = computeSrpe(rpe, duration);
    expect(result).not.toBeNull();
    withinTolerance(
      result!,
      f.expected_output.srpe_au!.value as number,
      f.expected_output.srpe_au!.tolerance!,
    );
  });

  it("returns null on missing inputs", () => {
    expect(computeSrpe(null, 75)).toBeNull();
    expect(computeSrpe(7, null)).toBeNull();
    expect(computeSrpe(null, null)).toBeNull();
  });
});

describe("Monotony (§5.3 + §5.5 B-01/D-01)", () => {
  it("fixture: monotony-7d-srpe (normal case)", () => {
    const f = getFixtureById("monotony-7d-srpe");
    const result = computeMonotony(
      f.inputs.daily_loads_7d!.value as (number | null)[],
    );
    expect(result.sum).toBe(f.expected_output.sum_7d!.value);
    withinTolerance(
      result.mean,
      f.expected_output.mean_7d!.value as number,
      f.expected_output.mean_7d!.tolerance!,
    );
    withinTolerance(
      result.sd,
      f.expected_output.sd_7d!.value as number,
      f.expected_output.sd_7d!.tolerance!,
    );
    expect(result.monotony).not.toBeNull();
    withinTolerance(
      result.monotony!,
      f.expected_output.monotony!.value as number,
      f.expected_output.monotony!.tolerance!,
    );
    expect(result.strain).not.toBeNull();
    withinTolerance(
      result.strain!,
      f.expected_output.strain_7d!.value as number,
      f.expected_output.strain_7d!.tolerance!,
    );
    expect(result.flags).toHaveLength(0);
  });

  it("fixture: monotony-sd-zero (§5.5 D-01)", () => {
    const f = getFixtureById("monotony-sd-zero");
    const result = computeMonotony(
      f.inputs.daily_loads_7d!.value as (number | null)[],
    );
    expect(result.mean).toBe(500);
    expect(result.sd).toBe(0);
    expect(result.monotony).toBeNull();
    expect(result.strain).toBeNull();
    expect(result.flags).toHaveLength(1);
    expect(result.flags[0]!.type).toBe("monotony_high");
    expect(result.flags[0]!.severity).toBe("warn");
    expect(result.flags[0]!.evidence.reason).toBe("sd_zero");
  });

  it("fixture: monotony-all-zero (§5.5 D-01)", () => {
    const f = getFixtureById("monotony-all-zero");
    const result = computeMonotony(
      f.inputs.daily_loads_7d!.value as (number | null)[],
    );
    expect(result.monotony).toBeNull();
    expect(result.strain).toBe(0);
    expect(result.flags).toHaveLength(0);
  });

  it("fixture: monotony-missing-3 (§5.5 D-01)", () => {
    const f = getFixtureById("monotony-missing-3");
    const result = computeMonotony(
      f.inputs.daily_loads_7d!.value as (number | null)[],
    );
    expect(result.monotony).toBeNull();
    expect(result.strain).toBeNull();
  });

  it("throws on wrong array length", () => {
    expect(() => computeMonotony([100, 200, 300])).toThrow();
    expect(() =>
      computeMonotony([1, 2, 3, 4, 5, 6, 7, 8]),
    ).toThrow();
  });
});

describe("Nordic Imbalance (§6.2 Q9 + §5.5 B-05)", () => {
  it("fixture: nordic-imbalance-normal (이찬희)", () => {
    const f = getFixtureById("nordic-imbalance-normal");
    const result = computeNordicImbalance(
      f.inputs.l_max_force_n!.value as number,
      f.inputs.r_max_force_n!.value as number,
    );
    withinTolerance(
      result.imbalance_pct,
      f.expected_output.imbalance_pct!.value as number,
      f.expected_output.imbalance_pct!.tolerance!,
    );
    expect(result.flag_triggered).toBe(false);
  });

  it("fixture: nordic-imbalance-flagged (10%+)", () => {
    const f = getFixtureById("nordic-imbalance-flagged");
    const result = computeNordicImbalance(
      f.inputs.l_max_force_n!.value as number,
      f.inputs.r_max_force_n!.value as number,
    );
    withinTolerance(
      result.imbalance_pct,
      f.expected_output.imbalance_pct!.value as number,
      f.expected_output.imbalance_pct!.tolerance!,
    );
    expect(result.flag_triggered).toBe(true);
    expect(result.threshold_used).toBe(10.0);
  });

  it("threshold is configurable", () => {
    // 11.76% imbalance with threshold 15 → not flagged
    const result = computeNordicImbalance(300, 340, 15);
    expect(result.flag_triggered).toBe(false);
    expect(result.threshold_used).toBe(15);
  });

  it("throws on non-positive forces", () => {
    expect(() => computeNordicImbalance(0, 300)).toThrow();
    expect(() => computeNordicImbalance(300, -5)).toThrow();
  });
});

describe("ACWR Rolling + EWMA (§5.3 + §5.5 B-02)", () => {
  it("fixture: acwr-rolling-ewma-step-spike (28d, 400×21 + 700×7)", () => {
    const f = getFixtureById("acwr-rolling-ewma-step-spike");
    const result = computeAcwr(
      f.inputs.loads_history!.value as (number | null)[],
    );
    expect(result.d).toBe(28);
    expect(result.acute_7_sum).toBe(4900);
    withinTolerance(
      result.chronic_daily_avg!,
      f.expected_output.chronic_daily_avg!.value as number,
      f.expected_output.chronic_daily_avg!.tolerance!,
    );
    withinTolerance(
      result.acwr_rolling!,
      f.expected_output.acwr_rolling!.value as number,
      f.expected_output.acwr_rolling!.tolerance!,
    );
    withinTolerance(
      result.ewma_a!,
      f.expected_output.ewma_a!.value as number,
      f.expected_output.ewma_a!.tolerance!,
    );
    withinTolerance(
      result.ewma_c!,
      f.expected_output.ewma_c!.value as number,
      f.expected_output.ewma_c!.tolerance!,
    );
    withinTolerance(
      result.acwr_ewma!,
      f.expected_output.acwr_ewma!.value as number,
      f.expected_output.acwr_ewma!.tolerance!,
    );
    expect(result.confidence_adjust).toBe(0);
    expect(result.flags).toHaveLength(0);
  });

  it("fixture: acwr-constant-28d (sanity, ACWR=1.0)", () => {
    const f = getFixtureById("acwr-constant-28d");
    const result = computeAcwr(
      f.inputs.loads_history!.value as (number | null)[],
    );
    withinTolerance(result.acwr_rolling!, 1.0, 0.0001);
    withinTolerance(result.acwr_ewma!, 1.0, 0.0001);
    withinTolerance(result.ewma_a!, 500, 0.0001);
    withinTolerance(result.ewma_c!, 500, 0.0001);
  });

  it("fixture: acwr-partial-history-14d (B-02, confidence-1)", () => {
    const f = getFixtureById("acwr-partial-history-14d");
    const result = computeAcwr(
      f.inputs.loads_history!.value as (number | null)[],
    );
    expect(result.d).toBe(14);
    withinTolerance(result.acwr_rolling!, 1.0, 0.0001);
    withinTolerance(result.acwr_ewma!, 1.0, 0.0001);
    expect(result.confidence_adjust).toBe(-1);
    expect(result.flags).toHaveLength(1);
    expect(result.flags[0]!.type).toBe("acwr_partial_history");
    expect(result.flags[0]!.severity).toBe("info");
  });

  it.each(["acwr-skip-none", "acwr-skip-last-2", "acwr-skip-14d-ago-5", "acwr-missing-7-of-28", "acwr-missing-8-of-28"])("fixture: %s (결측은 건너뛴다)", (id) => {
    const f = getFixtureById(id);
    const r = computeAcwr(f.inputs.loads_history!.value as (number | null)[]);
    const want = f.expected_output.acwr_ewma!;
    if (want.value == null) {
      expect([r.acwr_ewma, r.acwr_rolling]).toEqual([null, null]);
      expect(r.flags[0]).toMatchObject(f.expected_flag as object);
    } else withinTolerance(r.acwr_ewma!, want.value as number, want.tolerance!);
  });

  it("fixture: acwr-insufficient-13d (d<14 → null)", () => {
    const f = getFixtureById("acwr-insufficient-13d");
    const result = computeAcwr(
      f.inputs.loads_history!.value as (number | null)[],
    );
    expect(result.d).toBe(13);
    expect(result.acwr_rolling).toBeNull();
    expect(result.acwr_ewma).toBeNull();
    expect(result.flags).toHaveLength(0);
  });

  it("fixture: acwr-acute-missing-3 (acute 결측 ≥3 → null)", () => {
    const f = getFixtureById("acwr-acute-missing-3");
    const result = computeAcwr(
      f.inputs.loads_history!.value as (number | null)[],
    );
    expect(result.acwr_rolling).toBeNull();
    expect(result.acwr_ewma).toBeNull();
    expect(result.flags).toHaveLength(1);
    expect(result.flags[0]!.type).toBe("acwr_missing_acute");
    expect(result.flags[0]!.severity).toBe("warn");
    expect(result.flags[0]!.evidence!.missing_days).toBe(3);
  });

  it("fixture: acwr-chronic-zero (전부 0 → null)", () => {
    const f = getFixtureById("acwr-chronic-zero");
    const result = computeAcwr(
      f.inputs.loads_history!.value as (number | null)[],
    );
    expect(result.acwr_rolling).toBeNull();
    expect(result.acwr_ewma).toBeNull();
    expect(result.flags).toHaveLength(1);
    expect(result.flags[0]!.type).toBe("acwr_chronic_zero");
  });

  it("empty history → null across the board", () => {
    const result = computeAcwr([]);
    expect(result.d).toBe(0);
    expect(result.acwr_rolling).toBeNull();
    expect(result.acwr_ewma).toBeNull();
  });
});

describe("Dual ACWR cross-check (§5.3 + §6.2)", () => {
  it("fixture: dual-acwr-mismatch-flagged (35.7%)", () => {
    const f = getFixtureById("dual-acwr-mismatch-flagged");
    const result = computeDualAcwrDiscrepancy(
      f.inputs.acwr_primary!.value as number,
      f.inputs.acwr_cross_check!.value as number,
    );
    withinTolerance(
      result.discrepancy_pct,
      f.expected_output.discrepancy_pct!.value as number,
      f.expected_output.discrepancy_pct!.tolerance!,
    );
    expect(result.flag_triggered).toBe(true);
    expect(result.flags).toHaveLength(1);
    expect(result.flags[0]!.type).toBe("dual_acwr_mismatch");
    expect(result.flags[0]!.severity).toBe("warn");
  });

  it("fixture: dual-acwr-ok (16.7%)", () => {
    const f = getFixtureById("dual-acwr-ok");
    const result = computeDualAcwrDiscrepancy(
      f.inputs.acwr_primary!.value as number,
      f.inputs.acwr_cross_check!.value as number,
    );
    withinTolerance(
      result.discrepancy_pct,
      f.expected_output.discrepancy_pct!.value as number,
      f.expected_output.discrepancy_pct!.tolerance!,
    );
    expect(result.flag_triggered).toBe(false);
    expect(result.flags).toHaveLength(0);
  });

  it("threshold is configurable (35.7% at threshold 40 → ok)", () => {
    const result = computeDualAcwrDiscrepancy(1.4, 0.9, 40);
    expect(result.flag_triggered).toBe(false);
    expect(result.threshold_used).toBe(40);
  });

  it("both zero → 0% diff, no flag", () => {
    const result = computeDualAcwrDiscrepancy(0, 0);
    expect(result.discrepancy_pct).toBe(0);
    expect(result.flag_triggered).toBe(false);
  });

  it("throws on negative input", () => {
    expect(() => computeDualAcwrDiscrepancy(-0.1, 1.0)).toThrow();
  });
});

describe("WHOOP Day Strain → load (§5.3 Composite, Q13)", () => {
  it("fixture: whoop-strain-to-load-basic (14.7 / 75.5min)", () => {
    const f = getFixtureById("whoop-strain-to-load-basic");
    const result = computeWhoopStrainToLoad(
      f.inputs.day_strain!.value as number,
      f.inputs.duration_min!.value as number,
    );
    withinTolerance(
      result.load_au,
      f.expected_output.load_au!.value as number,
      f.expected_output.load_au!.tolerance!,
    );
    expect(result.duration_source).toBe("input");
    expect(result.confidence_adjust).toBe(0);
  });

  it("fixture: whoop-strain-to-load-workout-fallback", () => {
    const f = getFixtureById("whoop-strain-to-load-workout-fallback");
    const result = computeWhoopStrainToLoad(
      f.inputs.day_strain!.value as number,
      f.inputs.duration_min!.value as number | null,
      f.inputs.workout_duration_min!.value as number | null,
    );
    withinTolerance(
      result.load_au,
      f.expected_output.load_au!.value as number,
      f.expected_output.load_au!.tolerance!,
    );
    expect(result.duration_source).toBe("workout_sum");
    expect(result.confidence_adjust).toBe(0);
  });

  it("fixture: whoop-strain-to-load-default-60min (confidence -1)", () => {
    const f = getFixtureById("whoop-strain-to-load-default-60min");
    const result = computeWhoopStrainToLoad(
      f.inputs.day_strain!.value as number,
      f.inputs.duration_min!.value as number | null,
      f.inputs.workout_duration_min!.value as number | null,
    );
    withinTolerance(
      result.load_au,
      f.expected_output.load_au!.value as number,
      f.expected_output.load_au!.tolerance!,
    );
    expect(result.duration_source).toBe("default_60min");
    expect(result.confidence_adjust).toBe(-1);
    expect(result.duration_min_used).toBe(60);
  });

  it("throws on day_strain out of range", () => {
    expect(() => computeWhoopStrainToLoad(-0.1, 60)).toThrow();
    expect(() => computeWhoopStrainToLoad(21.1, 60)).toThrow();
    expect(() => computeWhoopStrainToLoad(Number.NaN, 60)).toThrow();
  });

  it("zero strain → zero load", () => {
    const result = computeWhoopStrainToLoad(0, 60);
    expect(result.load_au).toBe(0);
  });
});

describe("Session Wellness Score W-01 (§5.5)", () => {
  it("fixture: wellness-4field-example (명세 §5.5 W-01 예시)", () => {
    const f = getFixtureById("wellness-4field-example");
    const result = computeWellness({
      sleep_hours: f.inputs.sleep_hours!.value as number,
      mood: f.inputs.mood!.value as number,
      muscle_soreness: f.inputs.muscle_soreness!.value as number,
      stress: f.inputs.stress!.value as number,
    });
    withinTolerance(
      result.score!,
      f.expected_output.score!.value as number,
      f.expected_output.score!.tolerance!,
    );
    expect(result.responded_count).toBe(4);
    expect(result.normalized_scores.sleep).toBe(4);
    expect(result.normalized_scores.mood).toBe(4);
    expect(result.normalized_scores.muscle_soreness).toBe(4);
    expect(result.normalized_scores.stress).toBe(3);
  });

  it("fixture: wellness-2field-m6-fallback (수면+기분)", () => {
    const f = getFixtureById("wellness-2field-m6-fallback");
    const result = computeWellness({
      sleep_hours: f.inputs.sleep_hours!.value as number,
      mood: f.inputs.mood!.value as number,
      muscle_soreness: null,
      stress: null,
    });
    withinTolerance(
      result.score!,
      f.expected_output.score!.value as number,
      f.expected_output.score!.tolerance!,
    );
    expect(result.responded_count).toBe(2);
  });

  it("fixture: wellness-insufficient-1field → null", () => {
    const f = getFixtureById("wellness-insufficient-1field");
    const result = computeWellness({
      sleep_hours: f.inputs.sleep_hours!.value as number,
      mood: null,
      muscle_soreness: null,
      stress: null,
    });
    expect(result.score).toBeNull();
    expect(result.responded_count).toBe(1);
  });

  it("fixture: wellness-sleep-boundary-8h (전부 최상 → 100)", () => {
    const f = getFixtureById("wellness-sleep-boundary-8h");
    const result = computeWellness({
      sleep_hours: f.inputs.sleep_hours!.value as number,
      mood: f.inputs.mood!.value as number,
      muscle_soreness: f.inputs.muscle_soreness!.value as number,
      stress: f.inputs.stress!.value as number,
    });
    expect(result.score).toBe(100);
    expect(result.normalized_scores.sleep).toBe(5);
    expect(result.normalized_scores.muscle_soreness).toBe(5);
    expect(result.normalized_scores.stress).toBe(5);
  });

  it("sleep bin boundaries — just below cutoffs land in lower bin", () => {
    expect(computeWellness({ sleep_hours: 4.99, mood: 3 }).normalized_scores.sleep).toBe(1);
    expect(computeWellness({ sleep_hours: 5.99, mood: 3 }).normalized_scores.sleep).toBe(2);
    expect(computeWellness({ sleep_hours: 6.99, mood: 3 }).normalized_scores.sleep).toBe(3);
    expect(computeWellness({ sleep_hours: 7.99, mood: 3 }).normalized_scores.sleep).toBe(4);
    expect(computeWellness({ sleep_hours: 9.0, mood: 3 }).normalized_scores.sleep).toBe(5);
  });

  it("zero responses → null", () => {
    const result = computeWellness({});
    expect(result.score).toBeNull();
    expect(result.responded_count).toBe(0);
  });

  it("throws on out-of-range likert", () => {
    expect(() => computeWellness({ mood: 0, sleep_hours: 7 })).toThrow();
    expect(() => computeWellness({ mood: 6, sleep_hours: 7 })).toThrow();
    expect(() =>
      computeWellness({ sleep_hours: 7, muscle_soreness: 7 }),
    ).toThrow();
    expect(() => computeWellness({ sleep_hours: 7, stress: 0 })).toThrow();
  });
});

describe("TRIMP Edwards (§5.1 + §5.5 D-04)", () => {
  it("fixture: trimp-zone-minutes-direct (WHOOP Workout 매핑)", () => {
    const f = getFixtureById("trimp-zone-minutes-direct");
    const result = computeTrimp({
      zone_minutes: f.inputs.zone_minutes!.value as Partial<TrimpZoneMinutes>,
    });
    withinTolerance(
      result.trimp,
      f.expected_output.trimp!.value as number,
      f.expected_output.trimp!.tolerance!,
    );
    expect(result.hrmax_source).toBe("direct_zone_minutes");
    expect(result.hrmax_used).toBeNull();
    expect(result.confidence_adjust).toBe(0);
  });

  it("fixture: trimp-hr-samples-measured-hrmax", () => {
    const f = getFixtureById("trimp-hr-samples-measured-hrmax");
    const result = computeTrimp({
      measured_hrmax: f.inputs.measured_hrmax!.value as number,
      hr_samples: f.inputs.hr_samples!.value as TrimpHrSample[],
    });
    withinTolerance(
      result.trimp,
      f.expected_output.trimp!.value as number,
      f.expected_output.trimp!.tolerance!,
    );
    expect(result.zone_minutes).toEqual(
      f.expected_output.zone_minutes!.value as TrimpZoneMinutes,
    );
    expect(result.excluded_below_50pct_min).toBe(
      f.expected_output.excluded_below_50pct_min!.value,
    );
    expect(result.hrmax_source).toBe("measured");
    expect(result.hrmax_used).toBe(200);
    expect(result.confidence_adjust).toBe(0);
  });

  it("fixture: trimp-tanaka-fallback-age25 (confidence -1)", () => {
    const f = getFixtureById("trimp-tanaka-fallback-age25");
    const result = computeTrimp({
      age: f.inputs.age!.value as number,
      hr_samples: f.inputs.hr_samples!.value as TrimpHrSample[],
    });
    withinTolerance(
      result.trimp,
      f.expected_output.trimp!.value as number,
      f.expected_output.trimp!.tolerance!,
    );
    expect(result.zone_minutes).toEqual(
      f.expected_output.zone_minutes!.value as TrimpZoneMinutes,
    );
    withinTolerance(
      result.hrmax_used!,
      f.expected_output.hrmax_used!.value as number,
      f.expected_output.hrmax_used!.tolerance!,
    );
    expect(result.hrmax_source).toBe("tanaka_age");
    expect(result.confidence_adjust).toBe(-1);
  });

  it("fixture: trimp-zone-boundaries-exact (각 존 하한 bpm 포함)", () => {
    const f = getFixtureById("trimp-zone-boundaries-exact");
    const result = computeTrimp({
      measured_hrmax: f.inputs.measured_hrmax!.value as number,
      hr_samples: f.inputs.hr_samples!.value as TrimpHrSample[],
    });
    expect(result.trimp).toBe(f.expected_output.trimp!.value);
    expect(result.zone_minutes).toEqual(
      f.expected_output.zone_minutes!.value as TrimpZoneMinutes,
    );
    expect(result.excluded_below_50pct_min).toBe(0);
  });

  it("HRmax priority: measured > wearable (measured 우선, confidence 유지)", () => {
    const result = computeTrimp({
      measured_hrmax: 200,
      wearable_hrmax: 180,
      age: 25,
      hr_samples: [{ bpm: 170, duration_min: 10 }],
    });
    expect(result.hrmax_used).toBe(200);
    expect(result.hrmax_source).toBe("measured");
    expect(result.confidence_adjust).toBe(0);
  });

  it("HRmax priority: wearable fallback when measured null", () => {
    const result = computeTrimp({
      wearable_hrmax: 180,
      age: 25,
      hr_samples: [{ bpm: 170, duration_min: 10 }],
    });
    expect(result.hrmax_used).toBe(180);
    expect(result.hrmax_source).toBe("wearable");
    expect(result.confidence_adjust).toBe(0);
  });

  it("all samples below 50% HRmax → trimp 0, all excluded", () => {
    const result = computeTrimp({
      measured_hrmax: 200,
      hr_samples: [
        { bpm: 80, duration_min: 10 },
        { bpm: 95, duration_min: 20 },
      ],
    });
    expect(result.trimp).toBe(0);
    expect(result.excluded_below_50pct_min).toBe(30);
    expect(result.zone_minutes).toEqual({ z1: 0, z2: 0, z3: 0, z4: 0, z5: 0 });
  });

  it("throws when neither zone_minutes nor hr_samples provided", () => {
    expect(() => computeTrimp({})).toThrow();
  });

  it("throws when hr_samples provided without any HRmax source", () => {
    expect(() =>
      computeTrimp({ hr_samples: [{ bpm: 150, duration_min: 10 }] }),
    ).toThrow();
  });

  it("throws on negative bpm or duration", () => {
    expect(() =>
      computeTrimp({
        measured_hrmax: 200,
        hr_samples: [{ bpm: -10, duration_min: 5 }],
      }),
    ).toThrow();
    expect(() =>
      computeTrimp({
        measured_hrmax: 200,
        hr_samples: [{ bpm: 150, duration_min: -5 }],
      }),
    ).toThrow();
  });

  it("throws on age out of range", () => {
    expect(() =>
      computeTrimp({ age: 0, hr_samples: [{ bpm: 150, duration_min: 10 }] }),
    ).toThrow();
    expect(() =>
      computeTrimp({ age: 130, hr_samples: [{ bpm: 150, duration_min: 10 }] }),
    ).toThrow();
  });
});

describe("HRV ln-RMSSD baseline/SWC/readiness (§5.5 D-03)", () => {
  it("fixture: hrv-stable-29d (SWC=0, delta=0, no flag)", () => {
    const f = getFixtureById("hrv-stable-29d");
    const result = computeHrvDaily(
      f.inputs.rmssd_history!.value as (number | null)[],
    );
    withinTolerance(
      result.baseline_ln!,
      f.expected_output.baseline_ln!.value as number,
      f.expected_output.baseline_ln!.tolerance!,
    );
    // 상수 입력이지만 pop SD 계산에서 FP 누적 오차 1e-15 수준 가능
    expect(result.swc_ln!).toBeCloseTo(0, 10);
    withinTolerance(
      result.mean7_ln!,
      f.expected_output.mean7_ln!.value as number,
      f.expected_output.mean7_ln!.tolerance!,
    );
    withinTolerance(
      result.hrv_vs_baseline_delta_ln!,
      0,
      f.expected_output.hrv_vs_baseline_delta_ln!.tolerance!,
    );
    expect(result.flag_today_triggered).toBe(false);
    expect(result.baseline_valid_count).toBe(28);
    expect(result.mean7_valid_count).toBe(7);
    expect(result.flags).toHaveLength(0);
  });

  it("fixture: hrv-insufficient-baseline (<14 유효 → null)", () => {
    const f = getFixtureById("hrv-insufficient-baseline");
    const result = computeHrvDaily(
      f.inputs.rmssd_history!.value as (number | null)[],
    );
    expect(result.baseline_ln).toBeNull();
    expect(result.swc_ln).toBeNull();
    expect(result.mean7_ln).toBeNull();
    expect(result.flag_today_triggered).toBe(false);
    expect(result.baseline_valid_count).toBe(13);
    expect(result.mean7_valid_count).toBe(1);
    const flagTypes = result.flags.map((fl) => fl.type).sort();
    expect(flagTypes).toEqual([
      "hrv_insufficient_baseline",
      "hrv_insufficient_mean7",
    ]);
  });

  it("fixture: hrv-today-flag-triggered (수기 재검증 수치)", () => {
    const f = getFixtureById("hrv-today-flag-triggered");
    const result = computeHrvDaily(
      f.inputs.rmssd_history!.value as (number | null)[],
    );
    withinTolerance(
      result.baseline_ln!,
      f.expected_output.baseline_ln!.value as number,
      f.expected_output.baseline_ln!.tolerance!,
    );
    withinTolerance(
      result.swc_ln!,
      f.expected_output.swc_ln!.value as number,
      f.expected_output.swc_ln!.tolerance!,
    );
    withinTolerance(
      result.mean7_ln!,
      f.expected_output.mean7_ln!.value as number,
      f.expected_output.mean7_ln!.tolerance!,
    );
    withinTolerance(
      result.hrv_vs_baseline_delta_ln!,
      f.expected_output.hrv_vs_baseline_delta_ln!.value as number,
      f.expected_output.hrv_vs_baseline_delta_ln!.tolerance!,
    );
    expect(result.flag_today_triggered).toBe(true);
  });

  it("insufficient mean7 only (baseline OK, mean7 창 유효 <3)", () => {
    // baseline 창 28개 모두 40ms 유효, 당일 포함 7일 중 2개만 유효
    const history: (number | null)[] = [
      ...Array(28).fill(40),
      null, null, null, null, null, 40, 40, // mean7 window: indices 28..34, 유효 2
    ];
    const result = computeHrvDaily(history);
    expect(result.baseline_ln).not.toBeNull();
    // 상수 입력이지만 FP 누적 오차로 1e-16 수준 잡음 가능 → toBeCloseTo
    expect(result.swc_ln!).toBeCloseTo(0, 10);
    expect(result.mean7_ln).toBeNull();
    expect(result.hrv_vs_baseline_delta_ln).toBeNull();
    expect(result.flag_today_triggered).toBe(false);
    expect(result.mean7_valid_count).toBe(2);
    expect(result.flags.map((fl) => fl.type)).toContain(
      "hrv_insufficient_mean7",
    );
  });

  it("empty history → all null, no crash", () => {
    const r = computeHrvDaily([]);
    expect(r.baseline_ln).toBeNull();
    expect(r.mean7_ln).toBeNull();
    expect(r.baseline_valid_count).toBe(0);
    expect(r.mean7_valid_count).toBe(0);
  });

  it("zero and negative RMSSD treated as missing (ln undefined)", () => {
    // baseline 창 28일 중 일부 0/음수 섞어도 ln 적용 불가로 제외
    const base: (number | null)[] = [
      ...Array(14).fill(40), // 유효 14
      ...Array(7).fill(0),   // 0 → 제외
      ...Array(7).fill(-5),  // 음수 → 제외
    ];
    const history = [...base, 40, 40, 40, 40, 40, 40, 40]; // 당일+6일 유효
    const r = computeHrvDaily(history);
    expect(r.baseline_valid_count).toBe(14);
    expect(r.baseline_ln).not.toBeNull();
    expect(r.mean7_valid_count).toBe(7);
  });

  it("options: persistence_days 변경 가능", () => {
    const history = Array(30).fill(40);
    const r = computeHrvWithPersistence(history, { persistence_days: 5 });
    expect(r.persistence_days_checked).toBe(5);
    expect(r.triggered_day_window).toHaveLength(5);
  });

  it("persistence_days 가 undefined 여도 기본 3일로 검사 — HRV 기록이 없으면 경고 없음", () => {
    const r = computeHrvWithPersistence(new Array(28).fill(null), { persistence_days: undefined });
    expect(r.persistence_days_checked).toBe(3);
    expect(r.persistent_flag_triggered).toBe(false);
    expect(r.flags.some((f) => f.type === "hrv_low")).toBe(false);
  });

  it("persistent flag triggered — 최근 3일 모두 flag", () => {
    // length 40: indices 0..35 = [40,50] 교대 → 각 시점의 baseline 안정
    // indices 36..39 = 25 → 최근 4일 flag triggered (여유)
    const history: (number | null)[] = [];
    for (let i = 0; i < 36; i++) history.push(i % 2 === 0 ? 40 : 50);
    history.push(25, 25, 25, 25);
    const r = computeHrvWithPersistence(history, { persistence_days: 3 });
    expect(r.triggered_day_window).toEqual([true, true, true]);
    expect(r.persistent_flag_triggered).toBe(true);
    expect(r.flags.map((fl) => fl.type)).toContain("hrv_low");
  });

  it("persistent flag NOT triggered — 오늘만 flag, 어제까지 OK", () => {
    // 과거 30일 안정 40/50 교대, 당일만 25로 drop
    const history: (number | null)[] = [];
    for (let i = 0; i < 39; i++) history.push(i % 2 === 0 ? 40 : 50);
    history.push(25); // 오늘만 25
    const r = computeHrvWithPersistence(history, { persistence_days: 3 });
    // mean7 창은 당일 포함 7일 — 오늘 하나만 25이므로 평균이 baseline-SWC 아래로 못 내려감
    // → flag_today_triggered=false 가능. 지속일 체크도 당연히 false.
    expect(r.persistent_flag_triggered).toBe(false);
    expect(r.flags.map((fl) => fl.type)).not.toContain("hrv_low");
  });
});

describe("Tier 자동 판정 + confidence (§4.5.2/4/5)", () => {
  const fixtureToInput = (fid: string): TierInput => {
    const f = getFixtureById(fid);
    return {
      external_load: f.inputs.external_load?.value as
        | Record<string, unknown>
        | null,
      whoop: f.inputs.whoop?.value as Record<string, unknown> | null,
      internal_load: f.inputs.internal_load?.value as
        | { rpe?: number; duration_min?: number }
        | null,
      has_recent_test_within_30d:
        (f.inputs.has_recent_test_within_30d?.value as boolean | undefined) ??
        false,
      default_tier_cap:
        (f.inputs.default_tier_cap?.value as Tier | undefined) ?? null,
      days_accumulated:
        (f.inputs.days_accumulated?.value as number | undefined) ?? null,
    };
  };

  it("fixture: tier-T1-full (external + whoop → T1, high)", () => {
    const r = computeTier(fixtureToInput("tier-T1-full"));
    expect(r.tier).toBe("T1");
    expect(r.tier_variant).toBeNull();
    expect(r.cap_applied).toBe(false);
    expect(r.confidence).toBe("high");
  });

  it("fixture: tier-T1-prime-gps-only (GPS만 → T1_prime, medium)", () => {
    const r = computeTier(fixtureToInput("tier-T1-prime-gps-only"));
    expect(r.tier).toBe("T1");
    expect(r.tier_variant).toBe("T1_prime");
    expect(r.confidence).toBe("medium");
  });

  it("fixture: tier-T2-wearable (whoop only → T2, medium)", () => {
    const r = computeTier(fixtureToInput("tier-T2-wearable"));
    expect(r.tier).toBe("T2");
    expect(r.tier_variant).toBeNull();
    expect(r.confidence).toBe("medium");
  });

  it("fixture: tier-T3-selfreport-test (rpe + test → T3, low)", () => {
    const r = computeTier(fixtureToInput("tier-T3-selfreport-test"));
    expect(r.tier).toBe("T3");
    expect(r.confidence).toBe("low");
  });

  it("fixture: tier-T4-minimal (rpe + duration only → T4, advisory_only)", () => {
    const r = computeTier(fixtureToInput("tier-T4-minimal"));
    expect(r.tier).toBe("T4");
    expect(r.confidence).toBe("advisory_only");
  });

  it("fixture: tier-T0-no-data (분석 불가, confidence=null)", () => {
    const r = computeTier(fixtureToInput("tier-T0-no-data"));
    expect(r.tier).toBe("T0");
    expect(r.confidence).toBeNull();
  });

  it("fixture: tier-cap-applied-t1-to-t2 (cap=T2 하향, variant 소실)", () => {
    const r = computeTier(fixtureToInput("tier-cap-applied-t1-to-t2"));
    expect(r.tier).toBe("T2");
    expect(r.tier_before_cap).toBe("T1");
    expect(r.cap_applied).toBe(true);
    expect(r.tier_variant).toBeNull();
    expect(r.confidence).toBe("medium");
  });

  // confidence 경계
  it("confidence: T1 20일 → medium (21 미만)", () => {
    const r = computeTier({
      external_load: { acd_load: 1 },
      whoop: { day_strain: 10 },
      days_accumulated: 20,
    });
    expect(r.tier).toBe("T1");
    expect(r.confidence).toBe("medium");
  });

  it("confidence: T2 13일 → low (14 미만)", () => {
    const r = computeTier({
      whoop: { day_strain: 10 },
      days_accumulated: 13,
    });
    expect(r.tier).toBe("T2");
    expect(r.confidence).toBe("low");
  });

  it("confidence: T3 13일 → advisory_only", () => {
    const r = computeTier({
      internal_load: { rpe: 6, duration_min: 60 },
      has_recent_test_within_30d: true,
      days_accumulated: 13,
    });
    expect(r.tier).toBe("T3");
    expect(r.confidence).toBe("advisory_only");
  });

  it("confidence: days_accumulated 미지정 → Tier 별 하한", () => {
    expect(
      computeTier({
        external_load: { acd_load: 1 },
        whoop: { day_strain: 10 },
      }).confidence,
    ).toBe("medium"); // T1 하한
    expect(
      computeTier({ whoop: { day_strain: 10 } }).confidence,
    ).toBe("low"); // T2 하한
    expect(
      computeTier({
        internal_load: { rpe: 6, duration_min: 60 },
        has_recent_test_within_30d: true,
      }).confidence,
    ).toBe("advisory_only"); // T3 하한
  });

  // 판정 분기 세부
  it("판정: rpe만 있고 duration 없으면 T0 (T4 요건 미충족)", () => {
    const r = computeTier({
      internal_load: { rpe: 7 },
      has_recent_test_within_30d: false,
    });
    expect(r.tier).toBe("T0");
  });

  it("판정: 테스트 없으면 rpe+duration 로 T4 (T3 아님)", () => {
    const r = computeTier({
      internal_load: { rpe: 7, duration_min: 60 },
      has_recent_test_within_30d: false,
    });
    expect(r.tier).toBe("T4");
  });

  it("판정: rpe 없이 테스트만 있으면 T0 (T3 요건 미충족)", () => {
    const r = computeTier({
      has_recent_test_within_30d: true,
    });
    expect(r.tier).toBe("T0");
  });

  it("빈 객체 external/whoop 블록은 '존재 안함'으로 취급", () => {
    const r = computeTier({
      external_load: {},
      whoop: {},
      internal_load: { rpe: 7, duration_min: 60 },
    });
    expect(r.tier).toBe("T4");
  });

  it("cap 이 자동판정보다 같거나 높을 때 → cap 미적용", () => {
    // 자동=T3, cap=T1 → T3 유지 (상위 cap 은 영향 없음)
    const r = computeTier({
      internal_load: { rpe: 6, duration_min: 60 },
      has_recent_test_within_30d: true,
      default_tier_cap: "T1",
    });
    expect(r.tier).toBe("T3");
    expect(r.cap_applied).toBe(false);
  });

  it("cap 이 T0 이면 어떤 자동판정이든 T0 로 강등", () => {
    const r = computeTier({
      external_load: { acd_load: 1 },
      whoop: { day_strain: 10 },
      default_tier_cap: "T0",
    });
    expect(r.tier).toBe("T0");
    expect(r.cap_applied).toBe(true);
    expect(r.confidence).toBeNull();
  });
});

describe("Load 폴백 체인 + D-05 coverage (§4.5.3 + §5.5 D-05)", () => {
  const fixtureToLoadInput = (fid: string): LoadFallbackInput => {
    const f = getFixtureById(fid);
    const input: LoadFallbackInput = {
      tier: f.inputs.tier!.value as TierBase,
      internal_duration_min: f.inputs.internal_duration_min!
        .value as (number | null)[],
      srpe_au: f.inputs.srpe_au!.value as (number | null)[],
    };
    if (f.inputs.gps_acd_load != null) {
      input.gps_acd_load = f.inputs.gps_acd_load.value as (number | null)[];
    }
    if (f.inputs.gps_hsr_sprint != null) {
      input.gps_hsr_sprint = f.inputs.gps_hsr_sprint.value as (
        | number
        | null
      )[];
    }
    if (f.inputs.whoop_day_strain_load != null) {
      input.whoop_day_strain_load = f.inputs.whoop_day_strain_load
        .value as (number | null)[];
    }
    return input;
  };

  it("fixture: load-T1-acd-ok (primary=gps_acd_load, cross_check=srpe)", () => {
    const r = resolveLoadMetricSource(fixtureToLoadInput("load-T1-acd-ok"));
    expect(r.primary).toBe("gps_acd_load");
    expect(r.cross_check).toBe("srpe");
    expect(r.downgraded).toBe(false);
    expect(r.coverage.primary.coverage_pct).toBe(1.0);
    expect(r.coverage.primary_chronic.coverage_pct).toBe(1.0);
    expect(r.primary_series).toHaveLength(28);
    expect(r.cross_check_series).toHaveLength(28);
  });

  it("fixture: load-T1-acd-downgrade-chronic-coverage → sRPE 강등", () => {
    const r = resolveLoadMetricSource(
      fixtureToLoadInput("load-T1-acd-downgrade-chronic-coverage"),
    );
    expect(r.primary).toBe("srpe");
    expect(r.cross_check).toBeNull(); // T1 강등 enum 제약
    expect(r.downgraded).toBe(true);
    expect(r.downgrade_reason).not.toBeNull();
    expect(r.downgrade_reason).toContain("gps_acd_load");
    expect(r.downgrade_reason).toContain("gps_hsr");
  });

  it("fixture: load-T1-hsr-fallback (ACD 미제공 → HSR+Sprint)", () => {
    const r = resolveLoadMetricSource(
      fixtureToLoadInput("load-T1-hsr-fallback"),
    );
    expect(r.primary).toBe("gps_hsr");
    expect(r.cross_check).toBe("srpe");
    expect(r.downgraded).toBe(false);
  });

  it("fixture: load-T2-whoop-ok", () => {
    const r = resolveLoadMetricSource(fixtureToLoadInput("load-T2-whoop-ok"));
    expect(r.primary).toBe("whoop_day_strain");
    expect(r.cross_check).toBe("srpe");
    expect(r.downgraded).toBe(false);
  });

  it("fixture: load-T2-whoop-downgrade (cross_check=whoop 유지)", () => {
    const r = resolveLoadMetricSource(
      fixtureToLoadInput("load-T2-whoop-downgrade"),
    );
    expect(r.primary).toBe("srpe");
    expect(r.cross_check).toBe("whoop_day_strain");
    expect(r.downgraded).toBe(true);
    expect(r.cross_check_series).toHaveLength(28);
  });

  it("fixture: load-T3-srpe-only (강등 아님, 기본 운영)", () => {
    const r = resolveLoadMetricSource(
      fixtureToLoadInput("load-T3-srpe-only"),
    );
    expect(r.primary).toBe("srpe");
    expect(r.cross_check).toBeNull();
    expect(r.downgraded).toBe(false);
  });

  it("coverage: acute 6/7=85.7% → 실패 (acute 100% 룰)", () => {
    const duration = Array(28).fill(60);
    // ACD 전체 다 있는데 마지막(오늘) 1일만 null → acute 6/7=85.7%
    const acd: (number | null)[] = Array(27).fill(2000);
    acd.push(null);
    const r = resolveLoadMetricSource({
      tier: "T1",
      internal_duration_min: duration,
      gps_acd_load: acd,
      srpe_au: Array(28).fill(500),
    });
    expect(r.primary).toBe("srpe");
    expect(r.downgraded).toBe(true);
    expect(r.downgrade_reason).toContain("gps_acd_load");
  });

  it("coverage: chronic 25/28=89.3% → 실패 (<90% 룰)", () => {
    const duration = Array(28).fill(60);
    // 앞 3일 null + 뒤 25일 값 → chronic 25/28=89.3%, acute 7/7=100%
    const acd: (number | null)[] = [null, null, null, ...Array(25).fill(2000)];
    const r = resolveLoadMetricSource({
      tier: "T1",
      internal_duration_min: duration,
      gps_acd_load: acd,
      srpe_au: Array(28).fill(500),
    });
    expect(r.downgraded).toBe(true);
    expect(r.downgrade_reason).toContain("89.3%");
  });

  it("coverage: chronic 26/28=92.9% + acute 100% → 통과", () => {
    const duration = Array(28).fill(60);
    // 앞 2일 null + 뒤 26일 값 → chronic 26/28=92.9%, acute 7/7=100%
    const acd: (number | null)[] = [null, null, ...Array(26).fill(2000)];
    const r = resolveLoadMetricSource({
      tier: "T1",
      internal_duration_min: duration,
      gps_acd_load: acd,
      srpe_au: Array(28).fill(500),
    });
    expect(r.downgraded).toBe(false);
    expect(r.primary).toBe("gps_acd_load");
  });

  it("휴식일은 coverage 분모에 들어가지 않음", () => {
    // 훈련 7일 + 휴식 21일 (duration=0 또는 null)
    const duration: (number | null)[] = [
      ...Array(21).fill(null), // 휴식
      ...Array(7).fill(60),    // 최근 7일만 훈련
    ];
    const acd: (number | null)[] = [
      ...Array(21).fill(null),
      ...Array(7).fill(2000),
    ];
    const r = resolveLoadMetricSource({
      tier: "T1",
      internal_duration_min: duration,
      gps_acd_load: acd,
      srpe_au: Array(28).fill(500),
    });
    expect(r.coverage.primary.training_days).toBe(7);
    expect(r.coverage.primary_chronic.training_days).toBe(7);
    expect(r.coverage.primary.coverage_pct).toBe(1.0);
    expect(r.primary).toBe("gps_acd_load");
    expect(r.downgraded).toBe(false);
  });

  it("T2 downgrade 시 whoop 시리즈가 없으면 cross_check=null", () => {
    const r = resolveLoadMetricSource({
      tier: "T2",
      internal_duration_min: Array(28).fill(60),
      // whoop 시리즈 아예 미제공
      srpe_au: Array(28).fill(500),
    });
    expect(r.primary).toBe("srpe");
    expect(r.cross_check).toBeNull();
    expect(r.downgraded).toBe(true);
  });

  it("T4 는 sRPE 강제 — 지표 유무 무관", () => {
    const r = resolveLoadMetricSource({
      tier: "T4",
      internal_duration_min: Array(28).fill(60),
      gps_acd_load: Array(28).fill(2000), // 설령 GPS 있어도 T4 는 sRPE
      srpe_au: Array(28).fill(500),
    });
    expect(r.primary).toBe("srpe");
    expect(r.cross_check).toBeNull();
    expect(r.downgraded).toBe(false);
  });

  it("T0 입력은 throw", () => {
    expect(() =>
      resolveLoadMetricSource({
        tier: "T0",
        internal_duration_min: [],
        srpe_au: [],
      }),
    ).toThrow();
  });

  it("srpe_au 미제공은 throw (항상 필수)", () => {
    expect(() =>
      resolveLoadMetricSource({
        tier: "T3",
        internal_duration_min: Array(28).fill(60),
        srpe_au: undefined as unknown as (number | null)[],
      }),
    ).toThrow();
  });

  it("배열 길이 불일치 throw", () => {
    expect(() =>
      resolveLoadMetricSource({
        tier: "T1",
        internal_duration_min: Array(28).fill(60),
        gps_acd_load: Array(27).fill(2000),
        srpe_au: Array(28).fill(500),
      }),
    ).toThrow();
  });

  it("acute_window_days / chronic_window_days 옵션 변경 가능", () => {
    // 창을 14/21 로 줄이면 coverage 재계산
    const duration = Array(21).fill(60);
    const r = resolveLoadMetricSource({
      tier: "T1",
      internal_duration_min: duration,
      gps_acd_load: Array(21).fill(2000),
      srpe_au: Array(21).fill(500),
      acute_window_days: 14,
      chronic_window_days: 21,
    });
    expect(r.coverage.primary.window_days).toBe(14);
    expect(r.coverage.primary_chronic.window_days).toBe(21);
    expect(r.downgraded).toBe(false);
  });

  it("훈련일 0 (모두 휴식) → coverage=1.0 자동 통과", () => {
    const r = resolveLoadMetricSource({
      tier: "T1",
      internal_duration_min: Array(28).fill(null),
      gps_acd_load: Array(28).fill(null),
      srpe_au: Array(28).fill(null),
    });
    expect(r.coverage.primary.training_days).toBe(0);
    expect(r.coverage.primary.coverage_pct).toBe(1.0);
    expect(r.downgraded).toBe(false);
  });
});

describe("Test fitness index B-07 (§5.3 + §7.1.1 Q11)", () => {
  const fixtureComponents = (fid: string): TestFitnessComponent[] => {
    const f = getFixtureById(fid);
    return f.inputs.components!.value as TestFitnessComponent[];
  };

  it("fixture: tfi-4test-full (index=0.85)", () => {
    const r = computeTestFitnessIndex({
      components: fixtureComponents("tfi-4test-full"),
    });
    withinTolerance(r.index!, 0.85, 0.0001);
    expect(r.components_used).toBe(4);
    expect(r.missing).toEqual([]);
    expect(r.dropped).toEqual([]);
  });

  it("fixture: tfi-3test-subset-missing-imtp (index=0.8)", () => {
    const r = computeTestFitnessIndex({
      components: fixtureComponents("tfi-3test-subset-missing-imtp"),
    });
    withinTolerance(r.index!, 0.8, 0.0001);
    expect(r.missing).toEqual(["IMTP"]);
  });

  it("fixture: tfi-sprint-slower-penalty (lower_is_better 반전, -0.5)", () => {
    const r = computeTestFitnessIndex({
      components: fixtureComponents("tfi-sprint-slower-penalty"),
    });
    withinTolerance(r.index!, -0.5, 0.0001);
    const sprint = r.components.find((c) => c.test_type === "30m_sprint")!;
    expect(sprint.z_score).toBeCloseTo(1.0, 6);
    expect(sprint.direction_adjusted_z).toBeCloseTo(-1.0, 6);
  });

  it("fixture: tfi-sd-zero-drop (CMJ drop → 나머지 2종으로 1.0)", () => {
    const r = computeTestFitnessIndex({
      components: fixtureComponents("tfi-sd-zero-drop"),
    });
    withinTolerance(r.index!, 1.0, 0.0001);
    expect(r.components_used).toBe(2);
    expect(r.dropped).toHaveLength(1);
    expect(r.dropped[0]!.test_type).toBe("CMJ");
    expect(r.dropped[0]!.reason).toBe("baseline_sd=0");
  });

  it("fixture: tfi-insufficient-single-component → null", () => {
    const r = computeTestFitnessIndex({
      components: fixtureComponents("tfi-insufficient-single-component"),
    });
    expect(r.index).toBeNull();
    expect(r.components_used).toBe(1);
    expect(r.missing.sort()).toEqual(
      ["30m_sprint", "IMTP", "Nordic"].sort() as TestFitnessTestType[],
    );
  });

  it("가중치 override: CMJ 가중치 2.0 → 가중 평균 변화", () => {
    // CMJ z=+2.0 (weight 2), Nordic z=+0.0 (weight 1)
    // weighted mean = (2×2 + 1×0) / (2+1) = 4/3 ≈ 1.3333
    const r = computeTestFitnessIndex({
      components: [
        {
          test_type: "CMJ",
          baseline_mean: 30,
          baseline_sd: 2,
          latest_value: 34, // z=+2
          direction: "higher_is_better",
          weight: 2.0,
        },
        {
          test_type: "Nordic",
          baseline_mean: 300,
          baseline_sd: 20,
          latest_value: 300, // z=0
          direction: "higher_is_better",
          weight: 1.0,
        },
      ],
    });
    withinTolerance(r.index!, 4 / 3, 0.0001);
  });

  it("전부 결측 → index=null, missing 4종", () => {
    const r = computeTestFitnessIndex({ components: [] });
    expect(r.index).toBeNull();
    expect(r.components_used).toBe(0);
    expect(r.missing.sort()).toEqual(
      ["30m_sprint", "CMJ", "IMTP", "Nordic"].sort() as TestFitnessTestType[],
    );
  });

  it("min_components=4 요구 시 3종만으론 null", () => {
    const r = computeTestFitnessIndex({
      components: fixtureComponents("tfi-3test-subset-missing-imtp"),
      min_components: 4,
    });
    expect(r.index).toBeNull();
    expect(r.min_components_required).toBe(4);
  });

  it("중복 test_type throw", () => {
    expect(() =>
      computeTestFitnessIndex({
        components: [
          {
            test_type: "CMJ",
            baseline_mean: 30,
            baseline_sd: 2,
            latest_value: 34,
            direction: "higher_is_better",
          },
          {
            test_type: "CMJ",
            baseline_mean: 30,
            baseline_sd: 2,
            latest_value: 35,
            direction: "higher_is_better",
          },
        ],
      }),
    ).toThrow();
  });

  it("예상 외 test_type throw (예: FMS)", () => {
    expect(() =>
      computeTestFitnessIndex({
        components: [
          {
            test_type: "FMS" as TestFitnessTestType,
            baseline_mean: 15,
            baseline_sd: 2,
            latest_value: 17,
            direction: "higher_is_better",
          },
        ],
      }),
    ).toThrow();
  });

  it("baseline_sd 음수 throw", () => {
    expect(() =>
      computeTestFitnessIndex({
        components: [
          {
            test_type: "CMJ",
            baseline_mean: 30,
            baseline_sd: -1,
            latest_value: 34,
            direction: "higher_is_better",
          },
        ],
      }),
    ).toThrow();
  });

  it("weight 가 모두 0 이면 index=null", () => {
    const r = computeTestFitnessIndex({
      components: [
        {
          test_type: "CMJ",
          baseline_mean: 30,
          baseline_sd: 2,
          latest_value: 34,
          direction: "higher_is_better",
          weight: 0,
        },
        {
          test_type: "Nordic",
          baseline_mean: 300,
          baseline_sd: 20,
          latest_value: 320,
          direction: "higher_is_better",
          weight: 0,
        },
      ],
    });
    expect(r.index).toBeNull();
    expect(r.components_used).toBe(2);
  });
});
