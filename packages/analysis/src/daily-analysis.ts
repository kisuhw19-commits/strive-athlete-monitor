// computeDailyAnalysis — 하루치 분석 조립 오케스트레이터
// §7.1 입력 블록들을 받아 §7.2 출력 YAML 구조를 돌려준다.
// 공식 레벨 결정(Tier, load fallback, ACWR 등)은 @strive/formulas 에 위임하고
// 여기서는 조합·null 안전·플래그 집계만 담당.

import {
  computeAcwr,
  computeDualAcwrDiscrepancy,
  computeHrvWithPersistence,
  computeMonotony,
  computeSrpe,
  computeTestFitnessIndex,
  computeTier,
  computeTrimp,
  computeWellness,
  resolveLoadMetricSource,
} from "@strive/formulas";

import { prepareAcwrSeries, type AcwrSeries } from "./acwr-series.js";
import type {
  AcwrMetric,
  AnalysisFlag,
  DailyAnalysisInput,
  DailyAnalysisResult,
} from "./types.js";

function nonNull<T>(v: T | null | undefined): v is T {
  return v != null;
}

export function computeDailyAnalysis(
  input: DailyAnalysisInput,
): DailyAnalysisResult {
  const flags: AnalysisFlag[] = [];

  // ────────────────────────────────
  // 1) Tier 자동 판정
  // ────────────────────────────────
  const tierResult = computeTier({
    external_load: (input.external_load ?? null) as Record<string, unknown> | null,
    whoop: (input.whoop ?? null) as Record<string, unknown> | null,
    internal_load: input.internal_load ?? null,
    has_recent_test_within_30d: input.has_recent_test_within_30d ?? false,
    default_tier_cap: input.player_config.default_tier_cap ?? null,
    days_accumulated: input.days_accumulated ?? null,
  });

  // T0 — 분석 불가 조기 리턴
  if (tierResult.tier === "T0") {
    flags.push({
      type: "tier_zero_no_data",
      severity: "info",
      evidence: { reason: tierResult.reason },
    });
    return {
      player_id: input.player_id,
      date: input.date,
      tier: "T0",
      tier_variant: null,
      confidence: null,
      load_metric_source: {
        primary: null,
        cross_check: null,
        dual_acwr_discrepancy_pct: null,
        downgraded: false,
        downgrade_reason: null,
      },
      computed: {
        srpe_au: null,
        acwr_rolling: null,
        acwr_ewma: null,
        acwr: null,
        acwr_metric: null,
        acwr_by_metric: { srpe: null, total_distance: null, hsr_total: null },
        acwr_as_of: null,
        acwr_as_of_by_metric: { srpe: null, total_distance: null, hsr_total: null },
        load_days: 0,
        cross_check_acwr_rolling: null,
        cross_check_acwr_ewma: null,
        monotony_7d: null,
        strain_7d: null,
        hrv_baseline_ln: null,
        hrv_swc_ln: null,
        hrv_vs_baseline_delta: null,
        session_wellness_score: null,
        test_fitness_index: null,
        trimp_au: null,
      },
      flags,
      diagnostics: {
        tier_reason: tierResult.reason,
        tier_before_cap: tierResult.tier_before_cap,
        cap_applied: tierResult.cap_applied,
        hrv_baseline_valid_count: null,
        hrv_mean7_valid_count: null,
        test_fitness_missing: [],
      },
    };
  }

  // ────────────────────────────────
  // 2) sRPE (당일) — 모든 Tier 공통. 입력 결측 시 null.
  // ────────────────────────────────
  const srpe_au =
    computeSrpe(
      input.internal_load?.rpe ?? null,
      input.internal_load?.duration_min ?? null,
    );

  // ────────────────────────────────
  // 3) Load primary 결정 + ACWR
  // ────────────────────────────────
  const loadResolved = resolveLoadMetricSource({
    tier: tierResult.tier,
    internal_duration_min: input.history.internal_duration_min,
    srpe_au: input.history.srpe_au,
    gps_acd_load: input.history.gps_acd_load,
    gps_hsr_sprint: input.history.gps_hsr_sprint,
    whoop_day_strain_load: input.history.whoop_day_strain_load,
  });

  if (loadResolved.downgraded) {
    flags.push({
      type: "load_downgrade",
      severity: "info",
      evidence: {
        from: tierResult.tier,
        reason: loadResolved.downgrade_reason ?? "coverage insufficient",
      },
    });
  }

  // ACWR 입력: 휴식일은 0, 지표별 기록 시작일부터, 오늘 기록이 없으면 어제까지 (§5.5 D-08)
  const long = input.history.acwr_history;
  const prep = (key: "srpe_au" | "gps_total_distance" | "gps_hsr_sprint" | "gps_acd_load" | "whoop_day_strain_load") =>
    prepareAcwrSeries(long?.[key] ?? input.history[key] ?? [], input.date, long?.rest_days, long != null);
  const loads = {
    srpe: prep("srpe_au"),
    total_distance: prep("gps_total_distance"),
    gps_hsr: prep("gps_hsr_sprint"),
    gps_acd_load: prep("gps_acd_load"),
    whoop_day_strain: prep("whoop_day_strain_load"),
  };
  const primaryLoad = loads[loadResolved.primary];
  const acwrPrimary = computeAcwr(primaryLoad.values);
  acwrPrimary.flags.forEach((f) =>
    flags.push({
      type: f.type,
      severity: f.severity,
      evidence: f.evidence ?? undefined,
    }),
  );

  // 지표별 ACWR (§5.5 D-07) — 단위가 달라 합치지 않고 각각 계산한다
  const ewmaOf = (s: AcwrSeries): number | null => computeAcwr(s.values).acwr_ewma;
  const acwr_by_metric = {
    srpe: ewmaOf(loads.srpe),
    total_distance: ewmaOf(loads.total_distance),
    hsr_total: ewmaOf(loads.gps_hsr),
  };
  const acwr_as_of_by_metric = {
    srpe: acwr_by_metric.srpe == null ? null : loads.srpe.as_of,
    total_distance: acwr_by_metric.total_distance == null ? null : loads.total_distance.as_of,
    hsr_total: acwr_by_metric.hsr_total == null ? null : loads.gps_hsr.as_of,
  };
  // 대표 값: sRPE → 총거리 → WHOOP·ACD Load. 고속 합계는 경기일마다 크게 올라 대표로 쓰지 않는다
  let acwr: number | null = null;
  let acwr_metric: AcwrMetric | null = null;
  let acwr_as_of: string | null = null;
  const primary = loadResolved.primary;
  if (acwr_by_metric.srpe != null) {
    acwr = acwr_by_metric.srpe;
    acwr_metric = "srpe";
  } else if (acwr_by_metric.total_distance != null) {
    acwr = acwr_by_metric.total_distance;
    acwr_metric = "total_distance";
  } else if (
    acwrPrimary.acwr_ewma != null &&
    (primary === "whoop_day_strain" || primary === "gps_acd_load")
  ) {
    acwr = acwrPrimary.acwr_ewma;
    acwr_metric = primary;
  }
  if (acwr_metric != null) acwr_as_of = loads[acwr_metric].as_of;
  // 값이 없을 때는 가장 많이 쌓인 지표의 일수 — "8/14일" 과 "최근 기록 부족" 을 구분하는 데 쓴다
  const load_days =
    acwr_metric != null
      ? loads[acwr_metric].days
      : Math.max(...Object.values(loads).map((s) => s.days));

  // Cross-check ACWR + Dual discrepancy (T1-T2 cross_check=srpe 또는 whoop)
  let cross_check_acwr_rolling: number | null = null;
  let cross_check_acwr_ewma: number | null = null;
  let dual_acwr_discrepancy_pct: number | null = null;
  if (loadResolved.cross_check_series != null) {
    const crossLoad = loads[loadResolved.cross_check!];
    const crossAcwr = computeAcwr(crossLoad.values);
    cross_check_acwr_rolling = crossAcwr.acwr_rolling;
    cross_check_acwr_ewma = crossAcwr.acwr_ewma;
    // 한쪽만 오늘 기록이 들어온 동안에는 날짜가 달라 비교하지 않는다
    if (acwrPrimary.acwr_ewma != null && crossAcwr.acwr_ewma != null && primaryLoad.as_of === crossLoad.as_of) {
      const dualRes = computeDualAcwrDiscrepancy(
        acwrPrimary.acwr_ewma,
        crossAcwr.acwr_ewma,
        input.options?.dual_acwr_threshold_pct,
      );
      dual_acwr_discrepancy_pct = dualRes.discrepancy_pct;
      if (dualRes.flag_triggered) {
        dualRes.flags.forEach((f) =>
          flags.push({
            type: "dual_acwr_mismatch",
            severity: f.severity,
            evidence: f.evidence as Record<string, unknown>,
          }),
        );
      }
    }
  }

  // ────────────────────────────────
  // 4) Monotony / Strain — 최근 7일 primary_series
  // ────────────────────────────────
  const last7 = loadResolved.primary_series.slice(-7);
  let monotony_7d: number | null = null;
  let strain_7d: number | null = null;
  if (last7.length === 7) {
    const m = computeMonotony(last7);
    monotony_7d = m.monotony;
    strain_7d = m.strain;
    m.flags.forEach((f) =>
      flags.push({
        type: "monotony_high",
        severity: f.severity,
        evidence: f.evidence as Record<string, unknown>,
      }),
    );
  }

  // ────────────────────────────────
  // 5) HRV — T1-T2 만, rmssd_history 있을 때
  // ────────────────────────────────
  let hrv_baseline_ln: number | null = null;
  let hrv_swc_ln: number | null = null;
  let hrv_vs_baseline_delta: number | null = null;
  let hrv_baseline_valid_count: number | null = null;
  let hrv_mean7_valid_count: number | null = null;
  if (
    (tierResult.tier === "T1" || tierResult.tier === "T2") &&
    input.history.rmssd_history != null
  ) {
    const hrv = computeHrvWithPersistence(input.history.rmssd_history, {
      persistence_days: input.options?.hrv_persistence_days,
    });
    hrv_baseline_ln = hrv.baseline_ln;
    hrv_swc_ln = hrv.swc_ln;
    hrv_vs_baseline_delta = hrv.hrv_vs_baseline_delta_ln;
    hrv_baseline_valid_count = hrv.baseline_valid_count;
    hrv_mean7_valid_count = hrv.mean7_valid_count;
    hrv.flags.forEach((f) =>
      flags.push({
        type: f.type,
        severity: f.severity,
        evidence: f.evidence ?? undefined,
      }),
    );
  }

  // ────────────────────────────────
  // 6) Wellness — T3-T4 readiness proxy
  // ────────────────────────────────
  let session_wellness_score: number | null = null;
  if (
    (tierResult.tier === "T3" || tierResult.tier === "T4") &&
    input.wellness_self_report != null
  ) {
    const w = computeWellness({
      sleep_hours: input.wellness_self_report.sleep_hours ?? null,
      mood: input.wellness_self_report.mood ?? null,
      muscle_soreness: input.wellness_self_report.muscle_soreness ?? null,
      stress: input.wellness_self_report.stress ?? null,
    });
    session_wellness_score = w.score;
  }

  // ────────────────────────────────
  // 7) TRIMP — T1-T2 보조 표시용
  // ────────────────────────────────
  let trimp_au: number | null = null;
  if (
    (tierResult.tier === "T1" || tierResult.tier === "T2") &&
    input.trimp_input != null
  ) {
    const t = computeTrimp(input.trimp_input);
    trimp_au = t.trimp;
  }

  // ────────────────────────────────
  // 8) Test fitness index (월별 체력 base)
  // ────────────────────────────────
  let test_fitness_index: number | null = null;
  let test_fitness_missing: string[] = [];
  if (
    nonNull(input.test_fitness_components) &&
    input.test_fitness_components.length > 0 &&
    tierResult.tier !== "T4"  // §5.3 테스트 Tier: T1-T3
  ) {
    const tfi = computeTestFitnessIndex({
      components: input.test_fitness_components,
    });
    test_fitness_index = tfi.index;
    test_fitness_missing = tfi.missing;
  }

  return {
    player_id: input.player_id,
    date: input.date,
    tier: tierResult.tier,
    tier_variant: tierResult.tier_variant,
    confidence: tierResult.confidence,
    load_metric_source: {
      primary: loadResolved.primary,
      cross_check: loadResolved.cross_check,
      dual_acwr_discrepancy_pct,
      downgraded: loadResolved.downgraded,
      downgrade_reason: loadResolved.downgrade_reason,
    },
    computed: {
      srpe_au,
      acwr_rolling: acwrPrimary.acwr_rolling,
      acwr_ewma: acwrPrimary.acwr_ewma,
      acwr,
      acwr_metric,
      acwr_by_metric,
      acwr_as_of,
      acwr_as_of_by_metric,
      load_days,
      cross_check_acwr_rolling,
      cross_check_acwr_ewma,
      monotony_7d,
      strain_7d,
      hrv_baseline_ln,
      hrv_swc_ln,
      hrv_vs_baseline_delta,
      session_wellness_score,
      test_fitness_index,
      trimp_au,
    },
    flags,
    diagnostics: {
      tier_reason: tierResult.reason,
      tier_before_cap: tierResult.tier_before_cap,
      cap_applied: tierResult.cap_applied,
      hrv_baseline_valid_count,
      hrv_mean7_valid_count,
      test_fitness_missing,
    },
  };
}
