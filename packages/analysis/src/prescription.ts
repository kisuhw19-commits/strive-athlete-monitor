// computePrescription — §6.1-6.4 처방 룰 엔진
// sports-science-advisor §6 전체 + §7.2 prescription 블록 출력
//
// 핵심 플로우:
//   1) ACWR 1차 분류 (§6.1)           — under / sweet / caution / danger
//   2) 다변량 플래그 다운그레이드 (§6.2)   — HRV/Sleep/Monotony/통증 etc
//   3) 세션 타입 매트릭스 (§6.3)        — regular / technical / recovery / off_day
//   4) 주기화 오버레이 (§6.4)          — TP / FP / Concurrent / Microdosing
//   5) confidence disclaimer (§6.0)   — low 이하면 "참고 권고" 로 격하
//
// 우선순위 (상위 매칭 시 하위 무시):
//   A. tier=T0 → 처방 불가
//   A-2. 재활 1~4단계 → recovery, 의무팀 계획을 따름 (볼륨 % 표시 안 함, §D-09)
//   B. 테스트 당일 → off_day + 저부하
//   C-1. medical trigger AND flags ≥ 2 → off_day + medical banner (가장 보수적)
//   C-2. injury 또는 danger_days_in_last_7 ≥ 3 → recovery + medical_consult (§D-02)
//        └─ injury 단독 + ACWR 비-danger/caution + 플래그 없음 → volume_adj −20% (완만)
//   D. active_flags ≥ 2 → off_day
//   E. hrv_low 플래그 → recovery
//   F. ACWR > 1.3 → 자동 조정 없음. "부하 증가/급증, 확인" 만 표시하고 코치가 결정 (v1.0.3)
//   G. acwr_under_training → regular + 점진 증가 메모 (주당 +10% 상한)
//   H. default (sweet + all green) → regular
//
// 플래그 지속일 집계(HRV 3일·Sleep 2일·Wellness 3일 등)는 호출 측 책임.
// 이 함수는 "이미 집계되어 활성화된 플래그 이름 리스트" + "danger 7일 카운트" 를 받는다.

import type { Confidence, TierBase } from "@strive/formulas";
import type {
  PrescriptionInput,
  PrescriptionResult,
  PrescriptionState,
  AcwrLabel,
  LoadCheck,
  RehabStage,
} from "./types.js";

function classifyAcwr(acwr: number | null): AcwrLabel | null {
  if (acwr == null || !Number.isFinite(acwr)) return null;
  if (acwr < 0.8) return "under_training";
  if (acwr <= 1.3) return "sweet";
  if (acwr <= 1.5) return "caution";
  return "danger";
}

function loadCheckOf(label: AcwrLabel | null): LoadCheck | null {
  if (label === "danger") return "spike";
  if (label === "caution") return "increase";
  return null;
}

// 함께 켜진 신호를 사유에 적어 코치가 판단할 수 있게 한다
const SIGNAL_KR: Record<string, string> = {
  hrv_low: "HRV 저하",
  sleep_low: "수면 부족",
  self_sleep_low: "수면 부족",
  resting_hr_high: "안정시 심박 상승",
  monotony_high: "훈련 단조도 높음",
  recovery_red: "WHOOP 회복 낮음",
  wellness_low: "웰니스 저하",
  nordic_imbalance: "좌우 노르딕 불균형",
  strain_high: "누적 부하 높음",
};

export const REHAB_STAGE_KR: Record<RehabStage, string> = {
  treatment: "치료",
  indoor_rehab: "실내 재활",
  field_rehab: "필드 재활",
  partial: "일부 참가",
  full: "전부 참가",
};

const PERIODIZATION_OVERLAY: Record<string, string> = {
  TP: "Tactical Periodization (Bordonau): Morphocycle 요일 특성 유지, 볼륨만 조정.",
  FP: "Football Periodisation (Verheijen): 경기 다음날 D+1 회복 세션 보호.",
  Concurrent: "Concurrent: Interference 최소화 — 근력·유산소 같은 날 피하기.",
  Microdosing:
    "Micro-dosing (Liu 2024, Rubio 2024): 플래그 발동 시 자극 수만 줄이고 횟수 유지.",
  None: "주기화 모델 미설정 — 기본 가드레일만 적용.",
};

function overlayFor(model: string | undefined): string {
  if (!model) return PERIODIZATION_OVERLAY.None!;
  return PERIODIZATION_OVERLAY[model] ?? PERIODIZATION_OVERLAY.None!;
}

function stateDefaults(
  state: PrescriptionState,
): { volume_adjustment_pct: number; intensity_cap: "low" | "moderate" | "high"; avoid: string[] } {
  switch (state) {
    case "regular":
      return { volume_adjustment_pct: 0, intensity_cap: "high", avoid: [] };
    case "technical":
      return {
        volume_adjustment_pct: -15,
        intensity_cap: "moderate",
        avoid: ["high_hsr", "sprint_max"],
      };
    case "recovery":
      return {
        volume_adjustment_pct: -30,
        intensity_cap: "low",
        avoid: ["strength", "high_hsr", "sprint_max"],
      };
    case "off_day":
      return {
        volume_adjustment_pct: -100,
        intensity_cap: "low",
        avoid: ["strength", "high_hsr", "sprint_max", "match"],
      };
  }
}

function disclaimerFor(confidence: Confidence | null): string | null {
  if (confidence == null) return null;
  if (confidence === "low" || confidence === "advisory_only") {
    return "데이터 축적 부족 — 본 처방은 **참고 권고** 로만 사용하세요. 단정적 결정 금지.";
  }
  return null;
}

function tierT0Result(input: PrescriptionInput): PrescriptionResult {
  return {
    state: "off_day",
    volume_adjustment_pct: 0,
    intensity_cap: "low",
    avoid: [],
    rationale: "Tier T0 (데이터 결측) — 처방 산출 불가, 입력 요청 안내.",
    periodization_overlay: overlayFor(input.periodization_model),
    confidence_disclaimer: "분석 데이터 없음 — 본 응답은 처방이 아닙니다.",
    acwr_label: null,
    active_flag_count: 0,
    medical_consult_recommended: false,
    decision_path: ["tier_T0"],
    load_check: null,
  };
}

export function computePrescription(
  input: PrescriptionInput,
): PrescriptionResult {
  // A. Tier T0 → 처방 불가
  if (input.tier === "T0") return tierT0Result(input);

  const acwrLabel = classifyAcwr(input.acwr ?? null);
  const loadCheck = loadCheckOf(acwrLabel);
  const loadCheckPath = loadCheck === "spike" ? "load_spike_check" : "load_increase_check";
  const flags = input.active_flags ?? [];
  const injury = input.injury_reported === true;
  const dangerDays = input.danger_days_in_last_7 ?? 0;
  const isTestDay = input.is_test_day === true;
  const path: string[] = [];

  const med = input.injury_state ?? null;
  const rehab = med?.kind === "injury" && med.stage != null && med.stage !== "full" ? med.stage : null;
  // 재활 중에는 의무팀이 이미 보고 있다. 분류 전인 다른 통증이 있을 때만 상담을 권한다
  const medicalConsult = rehab != null ? med!.pending : injury || dangerDays >= 3;
  // injury_reported 는 medicalConsult 트리거로 이미 처리 → flag count 중복 방지
  const otherFlags = flags.filter((f) => f !== "injury_reported");

  let state: PrescriptionState;
  let rationale: string;
  // injury 단독 완만한 recovery(-20%) override — R-04 명세
  let volumeOverride: number | null = null;

  // A-2. 재활 1~4단계 → 의무팀 계획 (§D-09)
  if (rehab != null) {
    state = "recovery";
    rationale = `${REHAB_STAGE_KR[rehab]} 단계${med!.areas.length > 0 ? ` (${med!.areas.join(", ")})` : ""} — 의무팀 계획을 따르세요.` +
      (med!.pending ? " 분류하지 않은 통증 신고가 있습니다. MEDICAL 탭에서 확인해 주세요." : "");
    path.push("rehab_stage");
  }
  // B. 테스트 당일 → off_day (전·당일 저부하 §6.3)
  else if (isTestDay) {
    state = "off_day";
    rationale = "피지컬 테스트 당일 — 전일·당일 저부하 (§6.3).";
    path.push("test_day");
  }
  // C-1. medical trigger + 다변량 복합 플래그 → off_day (가장 보수적, 명세 R-05)
  // otherFlags (injury_reported 제외) 기준 — injury 는 medicalConsult 에 이미 포함됐으므로 중복 카운트 X
  else if (medicalConsult && otherFlags.length >= 2) {
    state = "off_day";
    rationale = `의료진 상담 트리거 + 활성 플래그 ${otherFlags.length}개 — 완전 off day + 의료진 상담 (§D-02).`;
    path.push("medical_plus_flags_ge_2");
  }
  // C-2. 부상 또는 의료 상담 기준 → recovery + medical flag
  else if (medicalConsult) {
    state = "recovery";
    rationale = injury
      ? input.injury_since != null
        ? `${input.injury_since} 통증 신고, 분류 전 — 회복 세션 유지, 의료진 상담 권고 (§D-06).`
        : "통증·부상 부위 입력 — 회복 세션 전환, 코치에게 의료진 상담 권고 (§D-02)."
      : `직전 7일 중 danger 플래그 ${dangerDays}일 (비연속 합계) — 의료진 상담 권고 (§D-02).`;
    path.push(injury ? "injury_reported" : "danger_days_ge_3");

    // injury 단독 + 과훈련 아님 + 심각한 회복 플래그 없음 → 완만한 recovery (명세 R-04)
    // critical 플래그: HRV/수면/Recovery/Wellness/Strain — 이들이 켜져 있으면 full recovery(-30%).
    // monotony_high / nordic_imbalance 는 info-grade 라 mild 분기 유지.
    const CRITICAL_FLAGS_FOR_MILD = new Set([
      "hrv_low",
      "sleep_low",
      "self_sleep_low",
      "recovery_red",
      "wellness_low",
      "resting_hr_high",
      "strain_high",
    ]);
    const hasCriticalFlag = otherFlags.some((f) =>
      CRITICAL_FLAGS_FOR_MILD.has(f),
    );
    const isMildInjury =
      injury &&
      dangerDays < 3 &&
      !hasCriticalFlag &&
      acwrLabel !== "danger" &&
      acwrLabel !== "caution";
    if (isMildInjury) {
      volumeOverride = -20;
      path.push("injury_mild_recovery");
    }
  }
  // D. 2개 이상 active flag → off_day (injury 제외 카운트)
  else if (otherFlags.length >= 2) {
    state = "off_day";
    rationale = `활성 플래그 ${otherFlags.length}개 (${otherFlags.join(", ")}) — off day + 능동적 회복.`;
    path.push("flags_ge_2");
  }
  // E. HRV deviation → recovery
  else if (flags.includes("hrv_low")) {
    state = "recovery";
    rationale = "HRV 회복 부족 — 회복 세션 (저강도 유산소 30min + 가동성).";
    path.push("hrv_low");
  }
  // F. ACWR > 1.3 → 자동으로 줄이지 않는다. 코치가 컨디션·통증을 보고 결정 (§6.1 v1.0.3)
  else if (loadCheck != null) {
    state = "regular";
    const also = [...new Set(otherFlags.map((f) => SIGNAL_KR[f] ?? f))];
    rationale =
      `${loadCheck === "spike" ? "부하 급증" : "부하 증가"} (ACWR ${input.acwr!.toFixed(2)}), 확인 필요 — ` +
      `자동으로 줄이지 않았습니다. 컨디션과 통증을 확인하고 훈련량을 결정해 주세요.` +
      (also.length > 0 ? ` 함께 나타난 신호: ${also.join(", ")}.` : "");
    path.push(loadCheckPath);
  }
  // G. ACWR under_training → regular + 점진 증가 메모
  else if (acwrLabel === "under_training") {
    state = "regular";
    rationale =
      "ACWR under-training (<0.8) — 정규 훈련 재개, 주당 +10% 상한 점진 증가 (§6.1).";
    path.push("acwr_under_training");
  }
  // H. default
  else {
    state = "regular";
    rationale =
      acwrLabel === "sweet"
        ? "ACWR sweet spot (0.8~1.3), 플래그 없음 — 주기화 모델이 지정한 요일 세션 정상 진행."
        : "플래그 없음 — 정상 훈련 진행.";
    path.push("default_regular");
  }

  // 다른 이유로 결정된 날에도 부하 증가는 함께 알린다
  if (loadCheck != null && !path.includes(loadCheckPath)) path.push(loadCheckPath);

  // 평소 규칙대로 처방하되 상태를 함께 알린다 (§D-06, §D-09)
  if (rehab == null && !injury) {
    const where = med != null && med.areas.length > 0 ? ` (${med.areas.join(", ")})` : "";
    if (med?.kind === "watch") {
      rationale += ` 통증 지켜보는 중${where}.`;
      path.push("pain_watch");
    } else if (med?.stage === "full") {
      rationale += ` 복귀 확인 중, 전부 참가 단계${where}.`;
      path.push("return_check");
    }
  }

  // Tier 별 하한 (§6.0)
  // T4 는 Monotony/Strain 만 활성화 — hrv_low 등 전달되어도 Tier 상 비활성이므로 호출 측에서 걸러주는 걸 전제.
  // 여기서는 그대로 신뢰.

  const defaults = stateDefaults(state);
  const finalVolume =
    volumeOverride != null ? volumeOverride : defaults.volume_adjustment_pct;

  return {
    state,
    ...defaults,
    volume_adjustment_pct: finalVolume,
    rationale,
    periodization_overlay: overlayFor(input.periodization_model),
    confidence_disclaimer: disclaimerFor(input.confidence ?? null),
    acwr_label: acwrLabel,
    active_flag_count: flags.length,
    medical_consult_recommended: medicalConsult,
    decision_path: path,
    load_check: loadCheck,
  };
}

// Tier 기반으로 명세 §6.0 룰셋에서 금지된 플래그를 필터링해주는 헬퍼.
// T3/T4 에서 HRV/Recovery/GPS 기반 플래그가 잘못 올라온 걸 거르고 싶을 때 사용.
const TIER_INACTIVE_FLAGS: Record<TierBase, ReadonlyArray<string>> = {
  T0: [],
  T1: [],
  T2: [],  // GPS 특이 룰 제외 — 현재 enum 에 명시된 GPS 전용 flag 없음
  T3: [
    "hrv_low",
    "hrv_insufficient_baseline",
    "hrv_insufficient_mean7",
    "recovery_red",
    "resting_hr_high",
    "sleep_low",
  ],
  T4: [
    "hrv_low",
    "hrv_insufficient_baseline",
    "hrv_insufficient_mean7",
    "recovery_red",
    "resting_hr_high",
    "sleep_low",
    "wellness_low",
    "dual_acwr_mismatch",
  ],
};

export function filterFlagsByTier(
  tier: TierBase,
  flags: ReadonlyArray<string>,
): string[] {
  const inactive = new Set(TIER_INACTIVE_FLAGS[tier]);
  return flags.filter((f) => !inactive.has(f));
}
