// aggregateFlags — §6.2 다변량 플래그 집계 레이어
// sports-science-advisor §6.2 + §5.5 D-02
//
// 책임:
//   - 각 신호의 "지속일 조건" 평가 (HRV 3일 / Sleep 2일 / Wellness 3일 등)
//   - 단발 조건 평가 (Monotony>2.0, RHR+7, Recovery<34, Strain percentile>90, Nordic imbalance, injury)
//   - Tier 별 enabled 플래그 세트 필터링 (§6.0)
//   - §D-02 danger 7일 비연속 합계 산출 → medical_consult 트리거용
//
// 입력은 당일 스칼라 + 과거 시계열(마지막 요소=오늘).
// 지속일은 "오늘까지 연속 N일 조건 충족" — tail-consecutive 방식.
// 호출 측은 보통 computeDailyAnalysis 결과 + WHOOP/self-report 당일값을 조합해 전달.

import type { TierBase } from "@strive/formulas";
import type {
  FlagAggregationInput,
  FlagAggregationResult,
  AggregatedFlag,
} from "./types.js";

const DEFAULTS = {
  hrv_persistence_days: 3,
  sleep_performance_min: 70,
  sleep_performance_persistence: 2,
  resting_hr_delta: 7,
  monotony_max: 2.0,
  whoop_recovery_min: 34,
  wellness_min: 60,
  wellness_persistence_days: 3,
  self_sleep_hours_min: 6,
  self_sleep_persistence_days: 2,
  strain_percentile_max: 90,
  nordic_imbalance_pct_max: 10,
  danger_window_days: 7,
};

// §6.0 Tier 별 활성 플래그 세트
const TIER_ACTIVE_FLAGS: Readonly<Record<TierBase, ReadonlySet<string>>> = {
  T0: new Set(),
  T1: new Set([
    "hrv_low",
    "sleep_low",
    "resting_hr_high",
    "monotony_high",
    "recovery_red",
    "wellness_low",       // 코치가 T1에도 self-report 켜면 반영 (명세 비명시 — 상위 Tier 하위 포함)
    "injury_reported",
    "nordic_imbalance",
    "strain_high",
  ]),
  T2: new Set([
    "hrv_low",
    "sleep_low",
    "resting_hr_high",
    "monotony_high",
    "recovery_red",
    "injury_reported",
    "nordic_imbalance",
    "strain_high",
  ]),
  T3: new Set([
    "wellness_low",
    "self_sleep_low",
    "injury_reported",
    "monotony_high",
    "nordic_imbalance",
  ]),
  T4: new Set([
    "monotony_high",
    "strain_high",
    "injury_reported",
  ]),
};

function tailConsecutiveTrue(
  series: ReadonlyArray<boolean> | undefined,
): number {
  if (series == null || series.length === 0) return 0;
  let count = 0;
  for (let i = series.length - 1; i >= 0; i--) {
    if (series[i] === true) count++;
    else break;
  }
  return count;
}

function predicateSeries<T>(
  series: ReadonlyArray<T | null> | undefined,
  pred: (v: T) => boolean,
): boolean[] {
  if (series == null) return [];
  return series.map((v) => (v == null ? false : pred(v)));
}

function countTrueInLastN(
  series: ReadonlyArray<boolean> | undefined,
  n: number,
): number {
  if (series == null || series.length === 0) return 0;
  const start = Math.max(0, series.length - n);
  let count = 0;
  for (let i = start; i < series.length; i++) {
    if (series[i] === true) count++;
  }
  return count;
}

export function aggregateFlags(
  input: FlagAggregationInput,
): FlagAggregationResult {
  const t = input.thresholds ?? {};
  const opts = { ...DEFAULTS, ...t };
  const tier = input.tier;
  const enabled = TIER_ACTIVE_FLAGS[tier];
  const details: AggregatedFlag[] = [];

  const push = (f: AggregatedFlag) => {
    if (enabled.has(f.type)) details.push(f);
  };

  // ── 당일 단발 신호 ──
  const todayMonotony = input.today?.monotony;
  if (todayMonotony != null && todayMonotony > opts.monotony_max) {
    push({
      type: "monotony_high",
      severity: "warn",
      evidence: { value: todayMonotony, threshold: opts.monotony_max },
      active_in_tier: tier,
    });
  }

  const todayStrainPct = input.today?.strain_percentile;
  if (todayStrainPct != null && todayStrainPct > opts.strain_percentile_max) {
    push({
      type: "strain_high",
      severity: "warn",
      evidence: { percentile: todayStrainPct, threshold: opts.strain_percentile_max },
      active_in_tier: tier,
    });
  }

  const nordic = input.today?.nordic_imbalance_pct;
  if (nordic != null && nordic > opts.nordic_imbalance_pct_max) {
    push({
      type: "nordic_imbalance",
      severity: "warn",
      evidence: { value: nordic, threshold: opts.nordic_imbalance_pct_max },
      active_in_tier: tier,
    });
  }

  const injury = input.today?.injury_reported === true;
  if (injury) {
    push({
      type: "injury_reported",
      severity: "danger",
      evidence: {},
      active_in_tier: tier,
    });
  }

  // ── 당일 단발 (WHOOP / RHR) ──
  const todayRHR = input.today?.resting_hr;
  if (
    todayRHR != null &&
    input.resting_hr_baseline != null &&
    todayRHR > input.resting_hr_baseline + opts.resting_hr_delta
  ) {
    push({
      type: "resting_hr_high",
      severity: "warn",
      evidence: {
        value: todayRHR,
        baseline: input.resting_hr_baseline,
        delta_threshold: opts.resting_hr_delta,
      },
      active_in_tier: tier,
    });
  }

  const todayRecovery = input.today?.whoop_recovery;
  if (todayRecovery != null && todayRecovery < opts.whoop_recovery_min) {
    push({
      type: "recovery_red",
      severity: "warn",
      evidence: { value: todayRecovery, threshold: opts.whoop_recovery_min },
      active_in_tier: tier,
    });
  }

  // ── 지속일 플래그 ──
  // HRV (T1-T2): hrv_daily_triggered 시계열이 뒤에서 N일 연속 true
  const hrvConsec = tailConsecutiveTrue(input.history?.hrv_daily_triggered);
  if (hrvConsec >= opts.hrv_persistence_days) {
    push({
      type: "hrv_low",
      severity: "warn",
      evidence: {
        consecutive_days: hrvConsec,
        required: opts.hrv_persistence_days,
      },
      active_in_tier: tier,
    });
  }

  // Sleep Performance (WHOOP): <70 연속 2일
  const sleepPerfPred = predicateSeries(
    input.history?.sleep_performance,
    (v: number) => v < opts.sleep_performance_min,
  );
  const sleepPerfConsec = tailConsecutiveTrue(sleepPerfPred);
  if (sleepPerfConsec >= opts.sleep_performance_persistence) {
    push({
      type: "sleep_low",
      severity: "warn",
      evidence: {
        consecutive_days: sleepPerfConsec,
        required: opts.sleep_performance_persistence,
        threshold: opts.sleep_performance_min,
      },
      active_in_tier: tier,
    });
  }

  // Wellness (T3): <60 연속 3일
  const wellnessPred = predicateSeries(
    input.history?.wellness_score,
    (v: number) => v < opts.wellness_min,
  );
  const wellnessConsec = tailConsecutiveTrue(wellnessPred);
  if (wellnessConsec >= opts.wellness_persistence_days) {
    push({
      type: "wellness_low",
      severity: "warn",
      evidence: {
        consecutive_days: wellnessConsec,
        required: opts.wellness_persistence_days,
        threshold: opts.wellness_min,
      },
      active_in_tier: tier,
    });
  }

  // 자가보고 수면 (T3): <6h 연속 2일
  const selfSleepPred = predicateSeries(
    input.history?.self_sleep_hours,
    (v: number) => v < opts.self_sleep_hours_min,
  );
  const selfSleepConsec = tailConsecutiveTrue(selfSleepPred);
  if (selfSleepConsec >= opts.self_sleep_persistence_days) {
    push({
      type: "self_sleep_low",
      severity: "warn",
      evidence: {
        consecutive_days: selfSleepConsec,
        required: opts.self_sleep_persistence_days,
        threshold: opts.self_sleep_hours_min,
      },
      active_in_tier: tier,
    });
  }

  // §D-02 danger 7일 비연속 합계 (medical_consult 트리거)
  const dangerDays = countTrueInLastN(
    input.history?.danger_days_bitmap,
    opts.danger_window_days,
  );

  return {
    active_flags: details.map((f) => f.type),
    flag_details: details,
    danger_days_in_last_7: dangerDays,
    injury_reported: injury,
    tier,
  };
}
