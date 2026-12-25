import { describe, expect, it } from "vitest";
import { computePrescription } from "../src/index.js";
import type { PrescriptionInput } from "../src/index.js";
import {
  getPrescriptionCase,
  loadPrescriptionFixtures,
  type PrescriptionRuleCase,
} from "./prescription-fixture-loader.js";

// qa/fixtures/prescription_rules.yaml 의 case 를 computePrescription 입력으로 변환
function caseToInput(c: PrescriptionRuleCase): PrescriptionInput {
  return {
    tier: c.tier,
    confidence: c.confidence,
    acwr: c.input_state.acwr_ewma,
    active_flags: c.input_state.flags_active,
    injury_reported: c.input_state.injury_reported,
    injury_state: c.input_state.injury_state,
    danger_days_in_last_7: c.input_state.danger_days_in_last_7,
    is_test_day: c.input_state.is_test_day,
  };
}

describe("prescription_rules.yaml meta", () => {
  it("spec_version 일치 (1.0.9)", () => {
    expect(loadPrescriptionFixtures().meta.spec_version).toBe(
      "sports-science-advisor@1.0.9",
    );
  });

  it("rule_cases 11행 로드", () => {
    const f = loadPrescriptionFixtures();
    const ids = f.rule_cases.map((r) => r.id).sort();
    expect(ids).toEqual(["R-01", "R-02", "R-03", "R-04", "R-05", "R-06", "R-07", "R-08", "R-09", "R-10", "R-11"]);
  });

  it("known_delta 섹션 — 해소 후 빈 배열", () => {
    const f = loadPrescriptionFixtures();
    expect(f.known_delta).toBeDefined();
    expect(f.known_delta).toEqual([]);
  });
});

describe("처방 룰 regression (R-01 ~ R-07)", () => {
  // R-01: 가장 단순 — 전부 엄격 일치
  it("R-01: T1 sweet / no flags → regular, 0%, high", () => {
    const c = getPrescriptionCase("R-01");
    const r = computePrescription(caseToInput(c));
    expect(r.state).toBe(c.expected_prescription.state);
    expect(r.volume_adjustment_pct).toBe(c.expected_prescription.volume_adjustment_pct);
    expect(r.intensity_cap).toBe(c.expected_prescription.intensity_cap);
    expect(r.medical_consult_recommended).toBe(
      c.expected_prescription.medical_referral_banner,
    );
    expect(r.confidence_disclaimer != null).toBe(
      c.expected_prescription.confidence_disclaimer_shown,
    );
  });

  // R-02: ACWR caution — flags 없는 상태 (HRV 2일만으론 미발동)
  it("R-02: T2 ACWR 1.42 / no active flag → regular, 0%, 부하 증가 확인", () => {
    const c = getPrescriptionCase("R-02");
    const r = computePrescription(caseToInput(c));
    expect(r.state).toBe("regular");
    expect(r.volume_adjustment_pct).toBe(0);
    expect(r.load_check).toBe("increase");
    expect(r.medical_consult_recommended).toBe(false);
    expect(r.confidence_disclaimer).toBeNull();
  });

  // R-03: ACWR danger + wellness_low + T3 low confidence
  it("R-03: T3 ACWR 1.6 + wellness_low → regular, 부하 급증 확인 + disclaimer", () => {
    const c = getPrescriptionCase("R-03");
    const r = computePrescription(caseToInput(c));
    expect(r.state).toBe("regular");
    expect(r.volume_adjustment_pct).toBe(0);
    expect(r.load_check).toBe("spike");
    expect(r.rationale).toContain("웰니스 저하");
    expect(r.medical_consult_recommended).toBe(false);
    expect(r.confidence_disclaimer).not.toBeNull();
    expect(r.confidence_disclaimer).toContain("참고");
  });

  // R-04: injury 단독 + ACWR sweet → 완만한 recovery (-20% override)
  it("R-04: T1 sweet + injury → recovery + medical + volume -20%", () => {
    const c = getPrescriptionCase("R-04");
    const r = computePrescription(caseToInput(c));
    expect(r.state).toBe("recovery");
    expect(r.medical_consult_recommended).toBe(true);
    expect(r.confidence_disclaimer).toBeNull();
    expect(r.decision_path).toContain("injury_reported");
    expect(r.decision_path).toContain("injury_mild_recovery");
    expect(r.volume_adjustment_pct).toBe(-20);
  });

  // R-08~11: 부상 단계와 지켜보기 (§D-06, §D-09)
  for (const id of ["R-08", "R-09", "R-10", "R-11"]) {
    it(`${id}: ${getPrescriptionCase(id).description}`, () => {
      const c = getPrescriptionCase(id), e = c.expected_prescription;
      const r = computePrescription(caseToInput(c));
      expect([r.state, r.volume_adjustment_pct, r.intensity_cap, r.medical_consult_recommended, r.decision_path])
        .toEqual([e.state, e.volume_adjustment_pct, e.intensity_cap, e.medical_referral_banner, e.decision_path]);
    });
  }
  it("R-08~11: 사유 문구", () => {
    const why = (id: string) => computePrescription(caseToInput(getPrescriptionCase(id))).rationale;
    expect(why("R-08")).toBe("필드 재활 단계 (햄스트링) — 의무팀 계획을 따르세요.");
    expect(why("R-09")).toContain("분류하지 않은 통증 신고가 있습니다");
    expect(why("R-10")).toContain("통증 지켜보는 중 (종아리)");
    expect(why("R-11")).toContain("복귀 확인 중, 전부 참가 단계 (햄스트링)");
  });

  // R-05: medical trigger + flags ≥ 2 → off_day (분기 C-1)
  it("R-05: T2 danger + 2 flags + danger_days=3 → off_day + medical 배너", () => {
    const c = getPrescriptionCase("R-05");
    const r = computePrescription(caseToInput(c));
    expect(r.state).toBe("off_day");
    expect(r.medical_consult_recommended).toBe(true);
    expect(r.decision_path).toContain("medical_plus_flags_ge_2");
    expect(r.volume_adjustment_pct).toBe(-100);
  });

  // R-06: T4 danger + monotony_high + advisory_only disclaimer
  it("R-06: T4 ACWR 2.1 + monotony_high → regular, 부하 급증 확인 + T4 disclaimer", () => {
    const c = getPrescriptionCase("R-06");
    const r = computePrescription(caseToInput(c));
    expect(r.state).toBe("regular");
    expect(r.volume_adjustment_pct).toBe(0);
    expect(r.load_check).toBe("spike");
    expect(r.medical_consult_recommended).toBe(false);
    expect(r.confidence_disclaimer).not.toBeNull();
    expect(r.confidence_disclaimer).toContain("참고");
  });
});

describe("처방 룰 — 공통 invariant", () => {
  it("모든 case 에서 state·볼륨·강도·load_check 가 expected 와 일치", () => {
    for (const c of loadPrescriptionFixtures().rule_cases) {
      const r = computePrescription(caseToInput(c));
      const e = c.expected_prescription;
      expect([c.id, r.state, r.volume_adjustment_pct, r.intensity_cap, r.load_check]).toEqual([
        c.id, e.state, e.volume_adjustment_pct, e.intensity_cap, e.load_check ?? null,
      ]);
    }
  });

  it("모든 case 에서 confidence_disclaimer 노출 여부가 expected 와 일치", () => {
    const cases = loadPrescriptionFixtures().rule_cases;
    for (const c of cases) {
      const r = computePrescription(caseToInput(c));
      expect(r.confidence_disclaimer != null).toBe(
        c.expected_prescription.confidence_disclaimer_shown,
      );
    }
  });

  it("모든 case 에서 medical_referral_banner 가 expected 와 일치", () => {
    const cases = loadPrescriptionFixtures().rule_cases;
    for (const c of cases) {
      const r = computePrescription(caseToInput(c));
      expect(r.medical_consult_recommended).toBe(
        c.expected_prescription.medical_referral_banner,
      );
    }
  });

  it("모든 case 에서 state 가 'regular/technical/recovery/off_day' 중 하나", () => {
    const cases = loadPrescriptionFixtures().rule_cases;
    const valid = new Set(["regular", "technical", "recovery", "off_day"]);
    for (const c of cases) {
      const r = computePrescription(caseToInput(c));
      expect(valid.has(r.state)).toBe(true);
    }
  });
});
