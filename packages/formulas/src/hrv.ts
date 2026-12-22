// HRV ln-RMSSD baseline / SWC / readiness
// sports-science-advisor §5.1 + §5.5 D-03
//
// 계산 순서 (핵심):
//   1) 각 측정값에 ln 먼저:  x_i = ln(RMSSD_i)
//   2) baseline = mean(x) over 전일까지 28일, 당일 제외
//   3) SWC = 0.5 × 모집단 SD(x)                (같은 28일 창)
//   4) mean7 = mean(x) over 당일 포함 7일
//   5) hrv_vs_baseline_delta = mean7 − baseline
//   6) 단일 시점 플래그 발동 조건:  mean7 < baseline − SWC
//   7) 최종 readiness flag `hrv_low` : 지속일(기본 3일) 모두 단일 시점 플래그 충족
//
// 유효성:
//   - baseline 창 유효 측정 < 14   → baseline/SWC/flag 전부 null
//   - mean7 창 유효 측정 < 3       → mean7/delta/flag 전부 null
//   - RMSSD ≤ 0 또는 null          → 유효 측정 아님 (ln 불가)
//
// 입력 규약:
//   rmssd_history: (number|null)[]   — 각 요소 = 하루 RMSSD(ms), 배열 마지막 = 오늘
//                                      측정 결측 = null, 0·음수는 유효 아님으로 처리
//
// 지속일 체크는 history 가 충분히 길어야 각 시점 metric 를 재계산할 수 있음.

import type {
  HrvDailyResult,
  HrvFlag,
  HrvOptions,
  HrvWithPersistenceResult,
} from "./types.js";

const DEFAULT_OPTIONS: Required<HrvOptions> = {
  baseline_window_days: 28,
  min_baseline_valid: 14,
  mean7_window_days: 7,
  min_mean7_valid: 3,
  persistence_days: 3,
};

function toLn(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v) || v <= 0) return null;
  return Math.log(v);
}

function populationSd(xs: number[]): number {
  if (xs.length === 0) return 0;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const variance =
    xs.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / xs.length;
  return Math.sqrt(variance);
}

export function computeHrvDaily(
  rmssd_history: ReadonlyArray<number | null>,
  options: HrvOptions = {},
): HrvDailyResult {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const n = rmssd_history.length;

  // baseline window = 당일 제외 과거 N일 (array 뒤에서 2번째 요소부터 뒤로 N개)
  const baselineEnd = Math.max(0, n - 1); // exclusive
  const baselineStart = Math.max(0, baselineEnd - opts.baseline_window_days);
  const baselineRaw = rmssd_history.slice(baselineStart, baselineEnd);
  const baselineLn = baselineRaw
    .map(toLn)
    .filter((v): v is number => v != null);

  // mean7 window = 당일 포함 과거 N일
  const mean7Start = Math.max(0, n - opts.mean7_window_days);
  const mean7Raw = rmssd_history.slice(mean7Start, n);
  const mean7Ln = mean7Raw.map(toLn).filter((v): v is number => v != null);

  const flags: HrvFlag[] = [];

  let baseline: number | null = null;
  let swc: number | null = null;
  if (baselineLn.length < opts.min_baseline_valid) {
    flags.push({
      type: "hrv_insufficient_baseline",
      severity: "info",
      evidence: {
        valid_count: baselineLn.length,
        required: opts.min_baseline_valid,
      },
    });
  } else {
    baseline = baselineLn.reduce((a, b) => a + b, 0) / baselineLn.length;
    swc = 0.5 * populationSd(baselineLn);
  }

  let mean7: number | null = null;
  if (mean7Ln.length < opts.min_mean7_valid) {
    flags.push({
      type: "hrv_insufficient_mean7",
      severity: "info",
      evidence: {
        valid_count: mean7Ln.length,
        required: opts.min_mean7_valid,
      },
    });
  } else {
    mean7 = mean7Ln.reduce((a, b) => a + b, 0) / mean7Ln.length;
  }

  let delta: number | null = null;
  let flag_today_triggered = false;
  if (baseline != null && swc != null && mean7 != null) {
    delta = mean7 - baseline;
    flag_today_triggered = mean7 < baseline - swc;
  }

  return {
    baseline_ln: baseline,
    swc_ln: swc,
    mean7_ln: mean7,
    hrv_vs_baseline_delta_ln: delta,
    flag_today_triggered,
    baseline_valid_count: baselineLn.length,
    mean7_valid_count: mean7Ln.length,
    flags,
  };
}

export function computeHrvWithPersistence(
  rmssd_history: ReadonlyArray<number | null>,
  options: HrvOptions = {},
): HrvWithPersistenceResult {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  // 호출 측이 persistence_days: undefined 를 넘기면 기본값이 덮여, 검사할 날이 0일 = "모두 충족" 으로 잘못 판정된다.
  opts.persistence_days = Math.max(1, options.persistence_days ?? DEFAULT_OPTIONS.persistence_days);
  const today = computeHrvDaily(rmssd_history, options);

  // 지속일 체크: 지난 persistence_days 각 시점의 daily flag 를 재계산
  // 각 과거 시점 t 에 대해 history.slice(0, n - k) 로 그 날의 metric 계산 (k = 0..persistence_days-1)
  const triggered_days: boolean[] = [];
  for (let k = 0; k < opts.persistence_days; k++) {
    const sliceLen = rmssd_history.length - k;
    if (sliceLen <= 0) {
      triggered_days.push(false);
      continue;
    }
    const sub = rmssd_history.slice(0, sliceLen);
    const r = computeHrvDaily(sub, options);
    triggered_days.push(r.flag_today_triggered);
  }
  const persistent_flag_triggered = triggered_days.every((t) => t);

  const flags = [...today.flags];
  if (persistent_flag_triggered) {
    flags.push({
      type: "hrv_low",
      severity: "warn",
      evidence: {
        persistence_days: opts.persistence_days,
        delta_ln: today.hrv_vs_baseline_delta_ln,
      },
    });
  }

  return {
    ...today,
    persistent_flag_triggered,
    persistence_days_checked: opts.persistence_days,
    triggered_day_window: triggered_days,
    flags,
  };
}
