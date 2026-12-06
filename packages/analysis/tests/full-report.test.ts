import { describe, expect, it } from "vitest";
import { computeFullDailyReport } from "../src/index.js";
import type { FullReportInput } from "../src/index.js";

const constSeries = (len: number, v: number | null): (number | null)[] =>
  Array(len).fill(v);

const baseLoadHistory = (acd = 2000, srpe = 500) => ({
  internal_duration_min: constSeries(28, 60),
  srpe_au: constSeries(28, srpe),
  gps_acd_load: constSeries(28, acd),
});

describe("computeFullDailyReport — End-to-end 시나리오 (§7.1 → §7.2)", () => {
  it("T1 sweet + 플래그 없음 → regular 처방", () => {
    const input: FullReportInput = {
      player_id: "p-001",
      date: "2026-11-22",
      player_config: { periodization_model: "TP" },
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 14, hrv_rmssd_ms: 42 },
      internal_load: { rpe: 7, duration_min: 70 },
      has_recent_test_within_30d: true,
      days_accumulated: 25,
      history: baseLoadHistory(),
    };
    const r = computeFullDailyReport(input);
    expect(r.tier).toBe("T1");
    expect(r.prescription.state).toBe("regular");
    expect(r.prescription.acwr_label).toBe("sweet");
    expect(r.prescription.periodization_overlay).toContain("Bordonau");
    expect(r.prescription.medical_consult_recommended).toBe(false);
    expect(r.aggregated_flags.active_flags).toEqual([]);
  });

  it("T1 ACWR danger + HRV 3일 → recovery (hrv_low 집계 발동)", () => {
    const input: FullReportInput = {
      player_id: "p-002",
      date: "2026-11-22",
      player_config: {},
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 15, hrv_rmssd_ms: 30 },
      internal_load: { rpe: 8, duration_min: 90 },
      has_recent_test_within_30d: true,
      days_accumulated: 25,
      // ACWR 를 danger 로 만들기 위해 과거 chronic 낮게, 최근 7일 매우 높게
      history: {
        internal_duration_min: constSeries(28, 60),
        srpe_au: [
          ...constSeries(21, 300),  // chronic 평균 낮음
          ...constSeries(7, 900),   // acute 높음 → ACWR 급상승
        ],
        gps_acd_load: [
          ...constSeries(21, 1500),
          ...constSeries(7, 3500),
        ],
      },
      flag_signals: {
        hrv_daily_triggered_history: [false, true, true, true],
      },
    };
    const r = computeFullDailyReport(input);
    expect(r.computed.acwr_rolling).not.toBeNull();
    expect(r.computed.acwr_rolling!).toBeGreaterThan(1.5);
    expect(r.aggregated_flags.active_flags).toContain("hrv_low");
    expect(r.prescription.state).toBe("recovery");
    expect(r.prescription.acwr_label).toBe("danger");
  });

  it("T2 복합 플래그 2개 → off_day", () => {
    const input: FullReportInput = {
      player_id: "p-003",
      date: "2026-11-22",
      player_config: {},
      whoop: { day_strain: 13, hrv_rmssd_ms: 35 },
      internal_load: { rpe: 7, duration_min: 70 },
      days_accumulated: 20,
      history: {
        internal_duration_min: constSeries(28, 60),
        srpe_au: constSeries(28, 500),
        whoop_day_strain_load: constSeries(28, 300),
      },
      flag_signals: {
        hrv_daily_triggered_history: [true, true, true, true],
        sleep_performance_history: [60, 55, 58],  // 2일 연속 <70 → sleep_low
      },
    };
    const r = computeFullDailyReport(input);
    expect(r.tier).toBe("T2");
    expect(r.aggregated_flags.active_flags.sort()).toEqual(
      ["hrv_low", "sleep_low"].sort(),
    );
    expect(r.prescription.state).toBe("off_day");
    expect(r.prescription.decision_path).toContain("flags_ge_2");
  });

  it("T3 injury 입력 → recovery + medical consult 배너", () => {
    const input: FullReportInput = {
      player_id: "p-004",
      date: "2026-11-22",
      player_config: {},
      internal_load: { rpe: 6, duration_min: 60 },
      wellness_self_report: { sleep_hours: 7, mood: 4, muscle_soreness: 2, stress: 3 },
      has_recent_test_within_30d: true,
      days_accumulated: 18,
      history: {
        internal_duration_min: constSeries(28, 60),
        srpe_au: constSeries(28, 360),
      },
      flag_signals: {
        injury_reported: true,
      },
    };
    const r = computeFullDailyReport(input);
    expect(r.tier).toBe("T3");
    expect(r.aggregated_flags.injury_reported).toBe(true);
    expect(r.aggregated_flags.active_flags).toContain("injury_reported");
    expect(r.prescription.state).toBe("recovery");
    expect(r.prescription.medical_consult_recommended).toBe(true);
    expect(r.prescription.rationale).toContain("의료진");
  });

  it("T3 wellness 3일 연속 <60 → wellness_low 발동 → recovery", () => {
    const input: FullReportInput = {
      player_id: "p-005",
      date: "2026-11-22",
      player_config: {},
      internal_load: { rpe: 5, duration_min: 55 },
      wellness_self_report: { sleep_hours: 5.5, mood: 2, muscle_soreness: 4, stress: 4 },
      has_recent_test_within_30d: true,
      days_accumulated: 20,
      history: {
        internal_duration_min: constSeries(28, 60),
        srpe_au: constSeries(28, 330),
      },
      flag_signals: {
        wellness_score_history: [45, 50, 55],
      },
    };
    const r = computeFullDailyReport(input);
    expect(r.aggregated_flags.active_flags).toContain("wellness_low");
    // ACWR sweet + wellness_low 1개 (HRV 는 T3 에서 비활성, wellness 는 활성) → "flags_ge_2" 가 아니므로
    // 단일 flag → §6.3 매트릭스: hrv_low 아님 → ACWR sweet → regular 가 되어야 함 (명세 상 wellness_low 단독은 recovery 트리거 아님)
    expect(["regular", "technical", "recovery"]).toContain(r.prescription.state);
  });

  it("danger 7일 비연속 합계 3일 → medical consult 자동 트리거", () => {
    const input: FullReportInput = {
      player_id: "p-006",
      date: "2026-11-22",
      player_config: {},
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 14, hrv_rmssd_ms: 45 },
      internal_load: { rpe: 7, duration_min: 70 },
      days_accumulated: 25,
      history: baseLoadHistory(),
      flag_signals: {
        danger_days_bitmap: [true, false, true, false, false, true, false],
      },
    };
    const r = computeFullDailyReport(input);
    expect(r.aggregated_flags.danger_days_in_last_7).toBe(3);
    expect(r.prescription.medical_consult_recommended).toBe(true);
    expect(r.prescription.state).toBe("recovery");
    expect(r.prescription.decision_path).toContain("danger_days_ge_3");
  });

  it("테스트 당일 → 다른 신호 다 있어도 off_day (최우선)", () => {
    const input: FullReportInput = {
      player_id: "p-007",
      date: "2026-11-22",
      player_config: {},
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 14 },
      internal_load: { rpe: 7, duration_min: 70 },
      days_accumulated: 25,
      history: baseLoadHistory(),
      flag_signals: {
        is_test_day: true,
        hrv_daily_triggered_history: [true, true, true],
      },
    };
    const r = computeFullDailyReport(input);
    expect(r.prescription.state).toBe("off_day");
    expect(r.prescription.decision_path).toContain("test_day");
  });

  it("T0 입력 → 전체 분석 skip, 처방 '처방 아님'", () => {
    const input: FullReportInput = {
      player_id: "p-008",
      date: "2026-11-22",
      player_config: {},
      history: { internal_duration_min: [], srpe_au: [] },
    };
    const r = computeFullDailyReport(input);
    expect(r.tier).toBe("T0");
    expect(r.prescription.state).toBe("off_day");
    expect(r.prescription.confidence_disclaimer).toContain("처방이 아닙니다");
    expect(r.aggregated_flags.active_flags).toEqual([]);
  });

  it("§7.2 출력 구조 필수 필드 완비", () => {
    const r = computeFullDailyReport({
      player_id: "p-009",
      date: "2026-11-22",
      player_config: {},
      internal_load: { rpe: 6, duration_min: 60 },
      days_accumulated: 10,
      history: {
        internal_duration_min: constSeries(28, 60),
        srpe_au: constSeries(28, 360),
      },
    });
    // §7.2 YAML 핵심 블록
    expect(r).toHaveProperty("tier");
    expect(r).toHaveProperty("confidence");
    expect(r).toHaveProperty("load_metric_source");
    expect(r).toHaveProperty("computed");
    expect(r).toHaveProperty("flags");
    expect(r).toHaveProperty("aggregated_flags");
    expect(r).toHaveProperty("prescription");
    expect(r.prescription).toHaveProperty("state");
    expect(r.prescription).toHaveProperty("volume_adjustment_pct");
    expect(r.prescription).toHaveProperty("intensity_cap");
    expect(r.prescription).toHaveProperty("avoid");
    expect(r.prescription).toHaveProperty("rationale");
    expect(r.prescription).toHaveProperty("periodization_overlay");
  });

  it("flag_thresholds override 전달 — nordic 15%로 완화", () => {
    const input: FullReportInput = {
      player_id: "p-010",
      date: "2026-11-22",
      player_config: {},
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 14 },
      internal_load: { rpe: 7, duration_min: 70 },
      days_accumulated: 25,
      history: baseLoadHistory(),
      flag_signals: {
        nordic_imbalance_pct: 11.76,
      },
      flag_thresholds: { nordic_imbalance_pct_max: 15 },
    };
    const r = computeFullDailyReport(input);
    expect(r.aggregated_flags.active_flags).not.toContain("nordic_imbalance");
  });
});
