// ACWR — Rolling + EWMA + Dual cross-check
// sports-science-advisor §5.3 + §5.5 B-02 + §5.5 D-05
//
// - Rolling: 최근 7일 유효값 평균 / 28일 유효값 평균
// - EWMA:    EWMA_t = λ·load_t + (1−λ)·EWMA_{t−1},  λ_A = 2/8, λ_C = 2/29
//            seed = mean(first 7 valid days), 점화는 d=8부터
// - d<14 → null, 14≤d<28 → Rolling 부분계산 + confidence 하향 + acwr_partial_history
// - 결측일은 0 으로 넣지 않고 건너뛴다. 휴식일은 호출 측이 0 으로 넘긴다 (v1.0.8)
// - acute 7일 결측 ≥ 3 → null, 창(최대 28일)의 1/4 초과 결측 → null (28일이면 8일 이상)
// - chronic sum/EWMA_C == 0 → null
// 시계열은 단일 지표(§5.5 D-05) — 호출 측에서 GPS/WHOOP/sRPE 중 하나만 골라서 넘길 것.

import type { AcwrResult, DualAcwrResult } from "./types.js";

const LAMBDA_A = 2 / 8;
const LAMBDA_C = 2 / 29;
const ACUTE_MISSING_LIMIT = 3;
const CHRONIC_MISSING_RATIO = 1 / 4;
const DUAL_MISMATCH_THRESHOLD_PCT = 30;

export function computeAcwr(
  loads_history: ReadonlyArray<number | null>,
): AcwrResult {
  const d = loads_history.length;

  const emptyResult: AcwrResult = {
    d,
    missing_7: 0,
    acute_7_sum: null,
    chronic_daily_avg: null,
    acwr_rolling: null,
    acwr_ewma: null,
    ewma_a: null,
    ewma_c: null,
    confidence_adjust: 0,
    flags: [],
  };

  // B-02: d < 14 → null
  if (d < 14) return emptyResult;

  // Acute window: 최근 7일 (당일 포함)
  const acuteSlice = loads_history.slice(d - 7, d);
  const acuteMissing = acuteSlice.filter((v) => v == null).length;
  // B-02: acute 창 결측 ≥ 3 → null (해당일만)
  if (acuteMissing >= ACUTE_MISSING_LIMIT) {
    return {
      ...emptyResult,
      missing_7: acuteMissing,
      flags: [
        {
          type: "acwr_missing_acute",
          severity: "warn",
          evidence: { missing_days: acuteMissing },
        },
      ],
    };
  }

  const acute_7_sum = acuteSlice.reduce<number>(
    (acc, v) => acc + (v ?? 0),
    0,
  );

  // Chronic window: d ≥ 28이면 최근 28일, 아니면 전체 d일 (14 ≤ d < 28 부분계산)
  const chronicLen = Math.min(d, 28);
  const chronicSlice = loads_history.slice(d - chronicLen, d);
  const chronicMissing = chronicSlice.filter((v) => v == null).length;
  // 누락이 길면 쉰 것인지 잊은 것인지 알 수 없다. 건너뛰면 복귀 뒤 급증을 놓치므로 값을 내지 않는다
  if (chronicMissing > chronicLen * CHRONIC_MISSING_RATIO) {
    return {
      ...emptyResult,
      missing_7: acuteMissing,
      flags: [
        {
          type: "acwr_missing_chronic",
          severity: "warn",
          evidence: { missing_days: chronicMissing, chronic_window_days: chronicLen },
        },
      ],
    };
  }
  const chronic_sum = chronicSlice.reduce<number>(
    (acc, v) => acc + (v ?? 0),
    0,
  );

  // B-02: chronic 0 → null (divide-by-zero 방지)
  if (chronic_sum === 0) {
    return {
      ...emptyResult,
      missing_7: acuteMissing,
      acute_7_sum,
      chronic_daily_avg: 0,
      flags: [
        {
          type: "acwr_chronic_zero",
          severity: "warn",
          evidence: { chronic_window_days: chronicLen },
        },
      ],
    };
  }

  // 결측일은 합계와 날수에서 모두 뺀다
  const chronic_daily_avg = chronic_sum / (chronicLen - chronicMissing);
  const acwr_rolling = acute_7_sum / (7 - acuteMissing) / chronic_daily_avg;

  // --- EWMA ---
  // 시드: 첫 7일의 유효값 평균 (결측 제외). 모두 결측이면 그 뒤 첫 유효값.
  const seedSlice = loads_history.slice(0, 7);
  const seedValid = seedSlice.filter((v): v is number => v != null);
  const seed =
    seedValid.length > 0
      ? seedValid.reduce((a, b) => a + b, 0) / seedValid.length
      : (loads_history.find((v) => v != null) ?? 0);

  let ewma_a = seed;
  let ewma_c = seed;
  // d=8부터 점화. 결측일은 건너뛰어 전날 값을 유지한다.
  for (let t = 7; t < d; t++) {
    const load_t = loads_history[t];
    if (load_t == null) continue;
    ewma_a = LAMBDA_A * load_t + (1 - LAMBDA_A) * ewma_a;
    ewma_c = LAMBDA_C * load_t + (1 - LAMBDA_C) * ewma_c;
  }

  const acwr_ewma = ewma_c === 0 ? null : ewma_a / ewma_c;

  const confidence_adjust: 0 | -1 = d < 28 ? -1 : 0;
  const flags: AcwrResult["flags"] =
    d < 28
      ? [
          {
            type: "acwr_partial_history",
            severity: "info",
            evidence: { d, required: 28 },
          },
        ]
      : [];

  return {
    d,
    missing_7: acuteMissing,
    acute_7_sum,
    chronic_daily_avg,
    acwr_rolling,
    acwr_ewma,
    ewma_a,
    ewma_c,
    confidence_adjust,
    flags,
  };
}

export function computeDualAcwrDiscrepancy(
  acwr_a: number,
  acwr_b: number,
  threshold_pct = DUAL_MISMATCH_THRESHOLD_PCT,
): DualAcwrResult {
  if (acwr_a < 0 || acwr_b < 0) {
    throw new Error(
      `computeDualAcwrDiscrepancy: ACWR must be non-negative (got ${acwr_a}, ${acwr_b})`,
    );
  }
  const maxVal = Math.max(acwr_a, acwr_b);
  if (maxVal === 0) {
    return {
      discrepancy_pct: 0,
      flag_triggered: false,
      threshold_used: threshold_pct,
      flags: [],
    };
  }
  const discrepancy_pct = (Math.abs(acwr_a - acwr_b) / maxVal) * 100;
  const flag_triggered = discrepancy_pct > threshold_pct;
  return {
    discrepancy_pct,
    flag_triggered,
    threshold_used: threshold_pct,
    flags: flag_triggered
      ? [
          {
            type: "dual_acwr_mismatch",
            severity: "warn",
            evidence: {
              discrepancy_pct,
              threshold_pct,
            },
          },
        ]
      : [],
  };
}
