import { describe, expect, it } from "vitest";
import { computePrescription, filterFlagsByTier } from "../src/index.js";
import type { PrescriptionInput } from "../src/index.js";

const base: PrescriptionInput = { tier: "T1" };

describe("computePrescription — ACWR 1차 분류 (§6.1)", () => {
  it("ACWR 1.0 (sweet) + flags 없음 → regular, 볼륨 0", () => {
    const r = computePrescription({ ...base, acwr: 1.0, active_flags: [] });
    expect(r.state).toBe("regular");
    expect(r.acwr_label).toBe("sweet");
    expect(r.volume_adjustment_pct).toBe(0);
    expect(r.intensity_cap).toBe("high");
    expect(r.decision_path).toContain("default_regular");
  });

  it("ACWR 0.7 (under_training) → regular + 점진 증가 메모", () => {
    const r = computePrescription({ ...base, acwr: 0.7 });
    expect(r.state).toBe("regular");
    expect(r.acwr_label).toBe("under_training");
    expect(r.rationale).toContain("+10% 상한");
  });

  // v1.0.3 — ACWR 만으로 자동 조정하지 않고 코치 확인으로만 표시
  it("ACWR 1.4 (caution) → 훈련 유지 + 부하 증가 확인", () => {
    const r = computePrescription({ ...base, acwr: 1.4 });
    expect(r.state).toBe("regular");
    expect(r.acwr_label).toBe("caution");
    expect(r.load_check).toBe("increase");
    expect(r.volume_adjustment_pct).toBe(0);
    expect(r.avoid).toEqual([]);
    expect(r.decision_path).toEqual(["load_increase_check"]);
  });

  it("ACWR 1.7 (danger) → 자동 회복 없음 + 부하 급증 확인", () => {
    const r = computePrescription({ ...base, acwr: 1.7 });
    expect(r.state).toBe("regular");
    expect(r.acwr_label).toBe("danger");
    expect(r.load_check).toBe("spike");
    expect(r.volume_adjustment_pct).toBe(0);
    expect(r.rationale).toContain("부하 급증 (ACWR 1.70)");
    expect(r.rationale).toContain("결정해 주세요");
    expect(r.rationale).not.toContain("부상 위험");
    expect(r.decision_path).toEqual(["load_spike_check"]);
  });

  it("ACWR 1.7 + 플래그 1개 → 자동 조정 없음, 사유에 함께 나타난 신호", () => {
    const r = computePrescription({ ...base, acwr: 1.7, active_flags: ["sleep_low"] });
    expect(r.state).toBe("regular");
    expect(r.rationale).toContain("함께 나타난 신호: 수면 부족");
  });

  it("ACWR 1.7 이어도 통증·HRV·플래그 2개의 자동 처방은 그대로, 부하 급증도 함께 표시", () => {
    const injury = computePrescription({ ...base, acwr: 1.7, injury_reported: true });
    expect(injury.state).toBe("recovery");
    const hrv = computePrescription({ ...base, acwr: 1.7, active_flags: ["hrv_low"] });
    expect(hrv.state).toBe("recovery");
    expect(hrv.decision_path).toEqual(["hrv_low", "load_spike_check"]);
    const two = computePrescription({ ...base, acwr: 1.7, active_flags: ["sleep_low", "recovery_red"] });
    expect(two.state).toBe("off_day");
    for (const r of [injury, hrv, two]) expect(r.load_check).toBe("spike");
  });

  it("ACWR 1.3 이하 또는 없음 → load_check null", () => {
    for (const acwr of [0.7, 1.0, 1.3, null]) {
      expect(computePrescription({ ...base, acwr }).load_check).toBeNull();
    }
  });

  // ACWR 경계
  it("ACWR 경계: 0.8 sweet (하한 포함)", () => {
    expect(computePrescription({ ...base, acwr: 0.8 }).acwr_label).toBe("sweet");
  });
  it("ACWR 경계: 0.7999 under_training", () => {
    expect(computePrescription({ ...base, acwr: 0.7999 }).acwr_label).toBe(
      "under_training",
    );
  });
  it("ACWR 경계: 1.3 sweet (상한 포함)", () => {
    expect(computePrescription({ ...base, acwr: 1.3 }).acwr_label).toBe("sweet");
  });
  it("ACWR 경계: 1.3001 caution", () => {
    expect(computePrescription({ ...base, acwr: 1.3001 }).acwr_label).toBe(
      "caution",
    );
  });
  it("ACWR 경계: 1.5 caution (상한 포함)", () => {
    expect(computePrescription({ ...base, acwr: 1.5 }).acwr_label).toBe(
      "caution",
    );
  });
  it("ACWR 경계: 1.5001 danger", () => {
    expect(computePrescription({ ...base, acwr: 1.5001 }).acwr_label).toBe(
      "danger",
    );
  });
});

describe("computePrescription — 다변량 플래그 매트릭스 (§6.2 + §6.3)", () => {
  it("hrv_low 단일 + ACWR sweet → recovery (HRV deviation 우선)", () => {
    const r = computePrescription({
      ...base,
      acwr: 1.0,
      active_flags: ["hrv_low"],
    });
    expect(r.state).toBe("recovery");
    expect(r.rationale).toContain("HRV");
  });

  it("flag 2개 (hrv_low + monotony_high) → off_day", () => {
    const r = computePrescription({
      ...base,
      acwr: 1.1,
      active_flags: ["hrv_low", "monotony_high"],
    });
    expect(r.state).toBe("off_day");
    expect(r.decision_path).toContain("flags_ge_2");
    expect(r.active_flag_count).toBe(2);
    expect(r.volume_adjustment_pct).toBe(-100);
  });

  it("injury_reported → recovery + medical_consult", () => {
    const r = computePrescription({
      ...base,
      acwr: 1.0,
      injury_reported: true,
    });
    expect(r.state).toBe("recovery");
    expect(r.medical_consult_recommended).toBe(true);
    expect(r.rationale).toContain("의료진");
  });

  it("danger_days_in_last_7 ≥ 3 → recovery + medical_consult (§D-02)", () => {
    const r = computePrescription({
      ...base,
      acwr: 1.0,
      danger_days_in_last_7: 3,
    });
    expect(r.state).toBe("recovery");
    expect(r.medical_consult_recommended).toBe(true);
    expect(r.decision_path).toContain("danger_days_ge_3");
  });

  it("danger_days_in_last_7 = 2 → medical_consult 미발동", () => {
    const r = computePrescription({
      ...base,
      acwr: 1.0,
      danger_days_in_last_7: 2,
    });
    expect(r.medical_consult_recommended).toBe(false);
  });

  it("test day → off_day (최상위 우선순위)", () => {
    const r = computePrescription({
      ...base,
      acwr: 1.0,
      is_test_day: true,
      active_flags: ["hrv_low", "monotony_high", "sleep_low"], // 다른 신호 다 있어도
    });
    expect(r.state).toBe("off_day");
    expect(r.decision_path).toContain("test_day");
  });

  it("test day 가 injury 보다 우선 (전·당일 저부하 명세)", () => {
    const r = computePrescription({
      ...base,
      acwr: 1.0,
      is_test_day: true,
      injury_reported: true,
    });
    expect(r.state).toBe("off_day");
    // medical_consult 는 injury 때문에 여전히 true
    expect(r.medical_consult_recommended).toBe(true);
  });
});

describe("computePrescription — Confidence disclaimer (§6.0)", () => {
  it("confidence=low → disclaimer 문구 포함", () => {
    const r = computePrescription({ ...base, acwr: 1.0, confidence: "low" });
    expect(r.confidence_disclaimer).not.toBeNull();
    expect(r.confidence_disclaimer).toContain("참고 권고");
  });

  it("confidence=advisory_only → disclaimer", () => {
    const r = computePrescription({
      ...base,
      acwr: 1.0,
      confidence: "advisory_only",
    });
    expect(r.confidence_disclaimer).toContain("참고");
  });

  it("confidence=high → disclaimer 없음", () => {
    const r = computePrescription({ ...base, acwr: 1.0, confidence: "high" });
    expect(r.confidence_disclaimer).toBeNull();
  });

  it("confidence=medium → disclaimer 없음", () => {
    const r = computePrescription({ ...base, acwr: 1.0, confidence: "medium" });
    expect(r.confidence_disclaimer).toBeNull();
  });
});

describe("computePrescription — Periodization overlay (§6.4)", () => {
  it("TP 모델 메시지", () => {
    const r = computePrescription({
      ...base,
      acwr: 1.0,
      periodization_model: "TP",
    });
    expect(r.periodization_overlay).toContain("Bordonau");
  });

  it("FP 모델 메시지", () => {
    const r = computePrescription({
      ...base,
      acwr: 1.0,
      periodization_model: "FP",
    });
    expect(r.periodization_overlay).toContain("Verheijen");
  });

  it("Microdosing 모델 메시지", () => {
    const r = computePrescription({
      ...base,
      acwr: 1.0,
      periodization_model: "Microdosing",
    });
    expect(r.periodization_overlay).toContain("Micro-dosing");
  });

  it("미설정 → None 안내", () => {
    const r = computePrescription({ ...base, acwr: 1.0 });
    expect(r.periodization_overlay).toContain("미설정");
  });

  it("알 수 없는 모델 → None 폴백", () => {
    const r = computePrescription({
      ...base,
      acwr: 1.0,
      periodization_model: "Unknown",
    });
    expect(r.periodization_overlay).toContain("미설정");
  });
});

describe("computePrescription — Tier T0 edge", () => {
  it("T0 → off_day + '처방 불가' disclaimer", () => {
    const r = computePrescription({ tier: "T0" });
    expect(r.state).toBe("off_day");
    expect(r.rationale).toContain("처방");
    expect(r.confidence_disclaimer).toContain("처방이 아닙니다");
    expect(r.acwr_label).toBeNull();
    expect(r.decision_path).toContain("tier_T0");
  });
});

describe("computePrescription — null 안전", () => {
  it("acwr=null, flags=undefined 처리", () => {
    const r = computePrescription({ tier: "T1" });
    expect(r.acwr_label).toBeNull();
    expect(r.state).toBe("regular");
    expect(r.active_flag_count).toBe(0);
  });
});

describe("filterFlagsByTier — Tier 별 비활성 플래그 제거 (§6.0)", () => {
  it("T3 는 hrv_low / sleep_low / recovery_red 제외", () => {
    const filtered = filterFlagsByTier("T3", [
      "monotony_high",
      "hrv_low",
      "sleep_low",
      "wellness_low",
    ]);
    expect(filtered).toEqual(["monotony_high", "wellness_low"]);
  });

  it("T4 는 Monotony/통증만 남김", () => {
    const filtered = filterFlagsByTier("T4", [
      "monotony_high",
      "hrv_low",
      "wellness_low",
      "dual_acwr_mismatch",
      "injury_reported",
    ]);
    expect(filtered).toEqual(["monotony_high", "injury_reported"]);
  });

  it("T1 은 모두 유지", () => {
    const input = ["hrv_low", "monotony_high", "sleep_low", "dual_acwr_mismatch"];
    expect(filterFlagsByTier("T1", input)).toEqual(input);
  });
});
