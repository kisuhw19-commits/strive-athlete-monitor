// computeFullDailyReport — End-to-end 하루 분석 리포트 오케스트레이터
// §7.1 입력 → §7.2 출력 YAML 전체 구조 (computed + flags + prescription + weekly_context)
//
// 책임:
//   1) computeDailyAnalysis(input)           — Tier · load · ACWR · HRV · Wellness · TRIMP · TFI
//   2) aggregateFlags(input + daily result)  — §6.2 지속일/단발 플래그 + §D-02 danger 집계
//   3) computePrescription(...)              — §6.1-6.4 처방 상태 결정
//   4) §7.2 YAML 구조로 조립 반환
//
// 호출 측은 "오늘 입력 + 과거 시계열" 만 넘기면 하루 분석 리포트 전체를 돌려받는다.
// 지속일 신호(sleep/wellness/self_sleep/hrv_daily_triggered 등) 는 flag_signals 블록으로 전달.

import { aggregateFlags } from "./flag-aggregator.js";
import { computeDailyAnalysis } from "./daily-analysis.js";
import { computePrescription, filterFlagsByTier } from "./prescription.js";

import type {
  DailyAnalysisInput,
  DailyAnalysisResult,
  FlagAggregationResult,
  FullReportInput,
  FullReportResult,
  PrescriptionResult,
} from "./types.js";

export function computeFullDailyReport(
  input: FullReportInput,
): FullReportResult {
  // ── 1) 일일 분석 (공식 계산) ──
  const daily: DailyAnalysisResult = computeDailyAnalysis(input);

  // T0 조기 종료 — 처방·플래그 전부 null
  if (daily.tier === "T0") {
    const rx = computePrescription({
      tier: "T0",
      periodization_model: input.player_config?.periodization_model,
    });
    return {
      ...daily,
      aggregated_flags: {
        active_flags: [],
        flag_details: [],
        danger_days_in_last_7: 0,
        injury_reported: false,
        tier: "T0",
      },
      prescription: rx,
    };
  }

  // ── 2) 플래그 집계 ──
  const sig = input.flag_signals ?? {};
  // 오늘 리포트는 아직 저장 전이라 저장소가 준 이력의 마지막 날(오늘)은 항상 false 다.
  // 방금 계산한 오늘 값으로 채우지 않으면 "오늘까지 연속 3일" 조건이 절대 충족되지 않는다 (§6.2).
  const hrvHistory = sig.hrv_daily_triggered_history?.slice();
  const { hrv_vs_baseline_delta: hrvDelta, hrv_swc_ln: hrvSwc } = daily.computed;
  if (hrvHistory != null && hrvHistory.length > 0 && hrvDelta != null && hrvSwc != null) {
    hrvHistory[hrvHistory.length - 1] = hrvDelta < -hrvSwc;
  }
  const flagResult: FlagAggregationResult = aggregateFlags({
    tier: daily.tier,
    today: {
      injury_reported: sig.injury_reported,
      nordic_imbalance_pct: sig.nordic_imbalance_pct ?? null,
      monotony: daily.computed.monotony_7d,
      strain: daily.computed.strain_7d,
      strain_percentile: sig.strain_percentile ?? null,
      resting_hr: sig.resting_hr_today ?? null,
      whoop_recovery: sig.whoop_recovery_today ?? null,
    },
    history: {
      hrv_daily_triggered: hrvHistory,
      sleep_performance: sig.sleep_performance_history,
      resting_hr: sig.resting_hr_history,
      whoop_recovery: sig.whoop_recovery_history,
      wellness_score: sig.wellness_score_history,
      self_sleep_hours: sig.self_sleep_hours_history,
      danger_days_bitmap: sig.danger_days_bitmap,
    },
    resting_hr_baseline: sig.resting_hr_baseline ?? null,
    thresholds: input.flag_thresholds,
  });

  // ── 3) 처방 룰 ──
  // Tier 레벨 enabled 필터는 aggregateFlags 안에서 이미 적용됐으므로 그대로 사용.
  const tierFiltered = filterFlagsByTier(daily.tier, flagResult.active_flags);
  const rx: PrescriptionResult = computePrescription({
    tier: daily.tier,
    confidence: daily.confidence,
    acwr: daily.computed.acwr,
    active_flags: tierFiltered,
    injury_reported: flagResult.injury_reported,
    injury_since: sig.injury_since,
    injury_state: sig.injury_state,
    danger_days_in_last_7: flagResult.danger_days_in_last_7,
    periodization_model: input.player_config?.periodization_model,
    is_test_day: sig.is_test_day,
  });

  // ── 4) 조립 ──
  // daily.flags 와 aggregated flags 를 합치되 중복 type 제거 (daily 가 생성한 downgrade/partial_history 등은 aggregated 에 없으므로 함께 유지)
  return {
    ...daily,
    aggregated_flags: flagResult,
    prescription: rx,
  };
}
