// Load 폴백 체인 (§4.5.3) + D-05 시계열 일관성 coverage 게이트
// sports-science-advisor §4.5.3 + §5.5 D-05
//
// ACWR 입력 "부하" = Tier 별 우선 후보 중 coverage 를 만족하는 첫 지표:
//   T1: gps_acd_load → gps_hsr_sprint → (강등) srpe
//   T2: whoop_day_strain_load → (강등) srpe
//   T3: srpe
//   T4: srpe
//   T0: 분석 불가 (오류)
//
// Coverage 규칙 (한 창 안에서 단일 지표만 사용):
//   - acute 7일:   훈련일(internal_duration_min > 0) 100% 에 primary 지표 존재
//   - chronic 28일: 훈련일의 ≥ 90% 에 primary 지표 존재
//   - 지표 존재 = null 아니고 0 이상 (0 세션도 "값 있음"으로 취급)
//   - 빠진 훈련일은 ACWR 계산 시 0 으로 들어가 chronic 과소 → ACWR 과대 (보수적 방향)
//
// 강등 시:
//   - primary = srpe
//   - cross_check = T2→whoop_day_strain (여전히 참고 가치 있음), T1→null (§7.2 enum 제약)
//   - downgrade_reason 에 어떤 지표가 어떤 coverage 로 실패했는지 기록
//
// sRPE 는 모든 Tier 에서 항상 병행 계산되므로 입력 필수.
// T1 정상 운영 시 cross_check = srpe (sRPE 보조 ACWR 교차검증 — Dual ACWR >30% 경고 연결).

import type {
  LoadFallbackInput,
  LoadFallbackResult,
  LoadMetricPrimary,
  LoadMetricCrossCheck,
  LoadCoverageDetail,
} from "./types.js";

const DEFAULTS = {
  acute_window_days: 7,
  chronic_window_days: 28,
  acute_coverage_min: 1.0,
  chronic_coverage_min: 0.9,
};

function assertSameLength(arrays: ReadonlyArray<ReadonlyArray<number | null> | undefined>, label: string): number {
  let len = -1;
  for (const a of arrays) {
    if (a == null) continue;
    if (len === -1) len = a.length;
    else if (a.length !== len) {
      throw new Error(
        `resolveLoadMetricSource: ${label} arrays must all have the same length (saw ${len} and ${a.length})`,
      );
    }
  }
  return len === -1 ? 0 : len;
}

function isPresent(v: number | null | undefined): boolean {
  return v != null && Number.isFinite(v) && v >= 0;
}

function sliceLastN<T>(arr: ReadonlyArray<T>, n: number): T[] {
  return arr.slice(Math.max(0, arr.length - n));
}

function computeCoverage(
  metric: ReadonlyArray<number | null> | undefined,
  internal_duration_min: ReadonlyArray<number | null>,
  window_days: number,
): LoadCoverageDetail {
  const durationWindow = sliceLastN(internal_duration_min, window_days);
  const metricWindow = metric
    ? sliceLastN(metric, window_days)
    : new Array<number | null>(durationWindow.length).fill(null);

  let training_days = 0;
  let metric_days = 0;
  for (let i = 0; i < durationWindow.length; i++) {
    const d = durationWindow[i];
    const isTraining = d != null && Number.isFinite(d) && d > 0;
    if (!isTraining) continue;
    training_days++;
    if (isPresent(metricWindow[i])) metric_days++;
  }
  const pct = training_days === 0 ? 1.0 : metric_days / training_days;
  return {
    window_days,
    training_days,
    metric_days,
    coverage_pct: pct,
  };
}

function passesCoverage(
  metric: ReadonlyArray<number | null> | undefined,
  internal_duration_min: ReadonlyArray<number | null>,
  opts: typeof DEFAULTS,
): { pass: boolean; acute: LoadCoverageDetail; chronic: LoadCoverageDetail } {
  const acute = computeCoverage(metric, internal_duration_min, opts.acute_window_days);
  const chronic = computeCoverage(metric, internal_duration_min, opts.chronic_window_days);
  const acuteOk = acute.coverage_pct >= opts.acute_coverage_min;
  const chronicOk = chronic.coverage_pct >= opts.chronic_coverage_min;
  return { pass: acuteOk && chronicOk, acute, chronic };
}

function formatCoverageReason(label: string, c: { acute: LoadCoverageDetail; chronic: LoadCoverageDetail }): string {
  const a = `acute ${c.acute.metric_days}/${c.acute.training_days} (${(c.acute.coverage_pct * 100).toFixed(1)}%)`;
  const ch = `chronic ${c.chronic.metric_days}/${c.chronic.training_days} (${(c.chronic.coverage_pct * 100).toFixed(1)}%)`;
  return `${label}: ${a}, ${ch}`;
}

export function resolveLoadMetricSource(input: LoadFallbackInput): LoadFallbackResult {
  if (input.tier === "T0") {
    throw new Error("resolveLoadMetricSource: tier T0 cannot run load pipeline (no data)");
  }

  const opts = {
    acute_window_days: input.acute_window_days ?? DEFAULTS.acute_window_days,
    chronic_window_days: input.chronic_window_days ?? DEFAULTS.chronic_window_days,
    acute_coverage_min: input.acute_coverage_min ?? DEFAULTS.acute_coverage_min,
    chronic_coverage_min: input.chronic_coverage_min ?? DEFAULTS.chronic_coverage_min,
  };

  assertSameLength(
    [
      input.internal_duration_min,
      input.srpe_au,
      input.gps_acd_load,
      input.gps_hsr_sprint,
      input.whoop_day_strain_load,
    ],
    "input time series",
  );

  if (!input.srpe_au) {
    throw new Error("resolveLoadMetricSource: srpe_au series is required (always-on companion)");
  }

  const candidates: {
    name: LoadMetricPrimary;
    series: ReadonlyArray<number | null> | undefined;
  }[] = [];

  if (input.tier === "T1") {
    candidates.push({ name: "gps_acd_load", series: input.gps_acd_load });
    candidates.push({ name: "gps_hsr", series: input.gps_hsr_sprint });
  } else if (input.tier === "T2") {
    candidates.push({ name: "whoop_day_strain", series: input.whoop_day_strain_load });
  }
  // T3, T4 는 후보 없음 → 바로 sRPE

  const downgradeReasons: string[] = [];

  for (const c of candidates) {
    if (c.series == null) {
      downgradeReasons.push(`${c.name}: series not provided`);
      continue;
    }
    const cov = passesCoverage(c.series, input.internal_duration_min, opts);
    if (cov.pass) {
      // 정상 운영 경로
      return {
        primary: c.name,
        cross_check: "srpe",
        primary_series: c.series.slice(),
        cross_check_series: input.srpe_au.slice(),
        coverage: { primary: cov.acute, primary_chronic: cov.chronic },
        downgraded: false,
        downgrade_reason: null,
      };
    }
    downgradeReasons.push(formatCoverageReason(c.name, cov));
  }

  // 강등 경로: sRPE 가 primary
  const srpeCov = passesCoverage(input.srpe_au, input.internal_duration_min, opts);
  let cross_check: LoadMetricCrossCheck = null;
  let cross_check_series: (number | null)[] | null = null;
  if (input.tier === "T2" && input.whoop_day_strain_load) {
    cross_check = "whoop_day_strain";
    cross_check_series = input.whoop_day_strain_load.slice();
  }
  // T1 강등 시 gps_* 는 §7.2 enum 에 없음 → cross_check=null, 상위 지표 사용 불가 신호는 downgrade_reason 에 명시

  return {
    primary: "srpe",
    cross_check,
    primary_series: input.srpe_au.slice(),
    cross_check_series,
    coverage: {
      primary: srpeCov.acute,
      primary_chronic: srpeCov.chronic,
    },
    downgraded: input.tier === "T1" || input.tier === "T2",
    downgrade_reason: downgradeReasons.length > 0 ? downgradeReasons.join("; ") : null,
  };
}
