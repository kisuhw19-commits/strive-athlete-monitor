// ACWR — Rolling + EWMA + Dual cross-check
// sports-science-advisor §5.3 + §5.5 B-02 + §5.5 D-05
//
// - Rolling: acute_7 / (chronic_28 ÷ 4)  (v1.0 분모 오류 수정본)
// - EWMA:    EWMA_t = λ·load_t + (1−λ)·EWMA_{t−1},  λ_A = 2/8, λ_C = 2/29
//            seed = mean(first 7 valid days), 점화는 d=8부터
// - d<14 → null, 14≤d<28 → Rolling 부분계산 + confidence 하향 + acwr_partial_history
// - acute 7일 결측 ≥ 3 → null
// - chronic sum/EWMA_C == 0 → null
// 시계열은 단일 지표(§5.5 D-05) — 호출 측에서 GPS/WHOOP/sRPE 중 하나만 골라서 넘길 것.

import type { AcwrResult, DualAcwrResult } from "./types.js";

const LAMBDA_A = 2 / 8;
const LAMBDA_C = 2 / 29;
const ACUTE_MISSING_LIMIT = 3;
const DUAL_MISMATCH_THRESHOLD_PCT = 30;

export function computeAcwr(
  loads_history: ReadonlyArray<number | null>,
): AcwrResult {
  const d = loads_history.length;

  const emptyResult: AcwrResult = {
    d,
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
  const chronic_sum = chronicSlice.reduce<number>(
    (acc, v) => acc + (v ?? 0),
    0,
  );

  // B-02: chronic 0 → null (divide-by-zero 방지)
  if (chronic_sum === 0) {
    return {
      ...emptyResult,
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

  const chronic_daily_avg = chronic_sum / chronicLen;
  // acute_7_sum / 7 = 최근 7일 일평균 → chronic 일평균으로 나누면 ACWR
  const acwr_rolling = acute_7_sum / 7 / chronic_daily_avg;

  // --- EWMA ---
  // 시드: 첫 7일의 유효값 평균 (결측 제외). 유효값 0개면 0.
  const seedSlice = loads_history.slice(0, 7);
  const seedValid = seedSlice.filter((v): v is number => v != null);
  const seed =
    seedValid.length > 0
      ? seedValid.reduce((a, b) => a + b, 0) / seedValid.length
      : 0;

  let ewma_a = seed;
  let ewma_c = seed;
  // d=8부터 점화. 결측은 0으로 치환 (chronic 과소 → ACWR 과대 = 보수적).
  for (let t = 7; t < d; t++) {
    const load_t = loads_history[t] ?? 0;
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
