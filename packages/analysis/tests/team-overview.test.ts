import { describe, expect, it } from "vitest";
import {
  computeTeamOverview,
  deriveStatusColor,
  FLAG_LABELS,
} from "../src/index.js";
import type { FullReportResult } from "../src/index.js";

const mkReport = (over: Partial<FullReportResult> & { player_id: string }) => {
  const base: FullReportResult = {
    player_id: over.player_id,
    date: "2026-11-22",
    tier: "T1",
    tier_variant: null,
    confidence: "high",
    load_metric_source: {
      primary: "gps_acd_load",
      cross_check: "srpe",
      dual_acwr_discrepancy_pct: null,
      downgraded: false,
      downgrade_reason: null,
    },
    computed: {
      srpe_au: 500,
      acwr_rolling: 1.0,
      acwr_ewma: 1.0,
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
    flags: [],
    diagnostics: {
      tier_reason: "demo",
      tier_before_cap: "T1",
      cap_applied: false,
      hrv_baseline_valid_count: null,
      hrv_mean7_valid_count: null,
      test_fitness_missing: [],
    },
    aggregated_flags: {
      active_flags: [],
      flag_details: [],
      danger_days_in_last_7: 0,
      injury_reported: false,
      tier: "T1",
    },
    prescription: {
      state: "regular",
      volume_adjustment_pct: 0,
      intensity_cap: "high",
      avoid: [],
      rationale: "ok",
      periodization_overlay: "none",
      confidence_disclaimer: null,
      acwr_label: "sweet",
      active_flag_count: 0,
      medical_consult_recommended: false,
      decision_path: ["default_regular"],
    },
  };
  return { ...base, ...over } as FullReportResult;
};

describe("deriveStatusColor", () => {
  it("T0 → grey", () => {
    expect(deriveStatusColor(mkReport({ player_id: "p", tier: "T0" }))).toBe("grey");
  });
  it("medical_consult → red", () => {
    const r = mkReport({ player_id: "p" });
    r.prescription.medical_consult_recommended = true;
    expect(deriveStatusColor(r)).toBe("red");
  });
  it("prescription recovery → orange", () => {
    const r = mkReport({ player_id: "p" });
    r.prescription.state = "recovery";
    expect(deriveStatusColor(r)).toBe("orange");
  });
  it("prescription off_day → orange", () => {
    const r = mkReport({ player_id: "p" });
    r.prescription.state = "off_day";
    expect(deriveStatusColor(r)).toBe("orange");
  });
  it("prescription technical → yellow", () => {
    const r = mkReport({ player_id: "p" });
    r.prescription.state = "technical";
    expect(deriveStatusColor(r)).toBe("yellow");
  });
  it("prescription regular (default) → green", () => {
    expect(deriveStatusColor(mkReport({ player_id: "p" }))).toBe("green");
  });
});

describe("computeTeamOverview", () => {
  it("빈 배열 → player_count 0, 분포 모두 0", () => {
    const o = computeTeamOverview([], { date: "2026-11-22" });
    expect(o.player_count).toBe(0);
    expect(o.tier_distribution.T1).toBe(0);
    expect(o.medical_consult_count).toBe(0);
    expect(o.players).toEqual([]);
  });

  it("Tier 분포 집계", () => {
    const o = computeTeamOverview(
      [
        mkReport({ player_id: "a", tier: "T1" }),
        mkReport({ player_id: "b", tier: "T2" }),
        mkReport({ player_id: "c", tier: "T2" }),
        mkReport({ player_id: "d", tier: "T3" }),
      ],
      { date: "2026-11-22" },
    );
    expect(o.tier_distribution).toEqual({ T0: 0, T1: 1, T2: 2, T3: 1, T4: 0 });
  });

  it("Prescription 분포 집계", () => {
    const r1 = mkReport({ player_id: "a" });
    const r2 = mkReport({ player_id: "b" });
    r2.prescription.state = "recovery";
    const r3 = mkReport({ player_id: "c" });
    r3.prescription.state = "recovery";
    const o = computeTeamOverview([r1, r2, r3], { date: "2026-11-22" });
    expect(o.prescription_distribution.regular).toBe(1);
    expect(o.prescription_distribution.recovery).toBe(2);
  });

  it("medical_consult_count", () => {
    const r1 = mkReport({ player_id: "a" });
    const r2 = mkReport({ player_id: "b" });
    r2.prescription.medical_consult_recommended = true;
    const o = computeTeamOverview([r1, r2], { date: "2026-11-22" });
    expect(o.medical_consult_count).toBe(1);
  });

  it("flag 분포 — 중복 없이 선수 수", () => {
    const r1 = mkReport({ player_id: "a" });
    r1.aggregated_flags.flag_details = [
      { type: "hrv_low", severity: "warn", evidence: {}, active_in_tier: "T1" },
      { type: "monotony_high", severity: "warn", evidence: {}, active_in_tier: "T1" },
    ];
    const r2 = mkReport({ player_id: "b" });
    r2.aggregated_flags.flag_details = [
      { type: "hrv_low", severity: "warn", evidence: {}, active_in_tier: "T1" },
    ];
    const o = computeTeamOverview([r1, r2], { date: "2026-11-22" });
    expect(o.flag_distribution.hrv_low).toBe(2);
    expect(o.flag_distribution.monotony_high).toBe(1);
  });

  it("players 정렬 — red → orange → yellow → green → grey", () => {
    const red = mkReport({ player_id: "red" });
    red.prescription.medical_consult_recommended = true;
    const orange = mkReport({ player_id: "orange" });
    orange.prescription.state = "recovery";
    const yellow = mkReport({ player_id: "yellow" });
    yellow.prescription.state = "technical";
    const green = mkReport({ player_id: "green" });
    const grey = mkReport({ player_id: "grey", tier: "T0" });

    const o = computeTeamOverview([green, grey, yellow, red, orange], {
      date: "2026-11-22",
    });
    expect(o.players.map((p) => p.player_id)).toEqual([
      "red", "orange", "yellow", "green", "grey",
    ]);
  });

  it("status_distribution 카운트", () => {
    const red = mkReport({ player_id: "red" });
    red.prescription.medical_consult_recommended = true;
    const green = mkReport({ player_id: "green" });
    const o = computeTeamOverview([red, green], { date: "2026-11-22" });
    expect(o.status_distribution.red).toBe(1);
    expect(o.status_distribution.green).toBe(1);
  });

  it("player row — acwr/label/flag_types 추출", () => {
    const r = mkReport({ player_id: "a" });
    r.computed.acwr_rolling = 1.9; // 화면은 rolling 이 아니라 대표 값(EWMA)을 쓴다
    r.computed.acwr = 1.42;
    r.computed.acwr_metric = "srpe";
    r.prescription.acwr_label = "caution";
    r.prescription.load_check = "increase";
    r.aggregated_flags.flag_details = [
      { type: "hrv_low", severity: "warn", evidence: {}, active_in_tier: "T1" },
    ];
    const o = computeTeamOverview([r], { date: "2026-11-22" });
    const row = o.players[0]!;
    expect(row.acwr).toBe(1.42);
    expect(row.acwr_label).toBe("caution");
    expect(row.acwr_metric).toBe("srpe");
    expect(row.load_check).toBe("increase");
    expect(row.flag_types).toContain("hrv_low");
  });

  it("v1.0.2 이전 기록(대표 값 없음) → 저장된 EWMA 로 표시", () => {
    const r = mkReport({ player_id: "old" });
    r.computed.acwr_ewma = 1.11;
    const row = computeTeamOverview([r], { date: "2026-11-22" }).players[0]!;
    expect([row.acwr, row.acwr_metric, row.acwr_by_metric, row.load_check]).toEqual([1.11, null, null, null]);
  });

  it("부하 급증만 있는 선수 → yellow (확인)", () => {
    const r = mkReport({ player_id: "s" });
    r.prescription.load_check = "spike";
    expect(deriveStatusColor(r)).toBe("yellow");
  });

  it("player row — 처방 투명성 필드 (decision_path, rationale, intensity_cap)", () => {
    const r = mkReport({ player_id: "a" });
    r.prescription.decision_path = ["acwr_caution"];
    r.prescription.rationale = "ACWR caution → technical";
    r.prescription.intensity_cap = "moderate";
    const o = computeTeamOverview([r], { date: "2026-11-22" });
    const row = o.players[0]!;
    expect(row.decision_path).toEqual(["acwr_caution"]);
    expect(row.rationale).toContain("technical");
    expect(row.intensity_cap).toBe("moderate");
  });
});

describe("FLAG_LABELS — UI 라벨 매핑 완비", () => {
  it("10개 enum 모두 한글 라벨 존재", () => {
    const keys = Object.keys(FLAG_LABELS);
    expect(keys).toHaveLength(10);
    for (const k of keys) {
      expect(FLAG_LABELS[k as keyof typeof FLAG_LABELS].length).toBeGreaterThan(0);
    }
  });
});
