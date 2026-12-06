import { describe, expect, it } from "vitest";
import { computeDailyAnalysis } from "../src/index.js";
import type { DailyAnalysisInput } from "../src/index.js";

// 28일 상수 시계열 헬퍼
const constSeries = (len: number, v: number | null): (number | null)[] =>
  Array(len).fill(v);

const stableLoadHistory28 = (acdValue = 2000, srpeValue = 500) => ({
  internal_duration_min: constSeries(28, 60),
  srpe_au: constSeries(28, srpeValue),
  gps_acd_load: constSeries(28, acdValue),
});

describe("computeDailyAnalysis 통합 시나리오 (§7.1 → §7.2)", () => {
  it("T1 Full — GPS + WHOOP + HRV, 모든 computed 채워짐", () => {
    // RMSSD 교대 패턴으로 SD>0 확보 (상수는 FP 노이즈로 flag 유발 가능)
    const rmssdAlt: (number | null)[] = Array.from({ length: 29 }, (_, i) =>
      i % 2 === 0 ? 40 : 42,
    );
    const input: DailyAnalysisInput = {
      player_id: "p-001",
      date: "2026-11-21",
      player_config: {},
      external_load: { acd_load: 2000, hsr_distance_m: 400 },
      whoop: { day_strain: 14.0, hrv_rmssd_ms: 42 },
      internal_load: { rpe: 7, duration_min: 75, session_type: "field" },
      has_recent_test_within_30d: true,
      days_accumulated: 25,
      history: {
        ...stableLoadHistory28(),
        rmssd_history: rmssdAlt,
      },
    };
    const r = computeDailyAnalysis(input);

    expect(r.tier).toBe("T1");
    expect(r.tier_variant).toBeNull();
    expect(r.confidence).toBe("high");
    expect(r.load_metric_source.primary).toBe("gps_acd_load");
    expect(r.load_metric_source.cross_check).toBe("srpe");
    expect(r.load_metric_source.downgraded).toBe(false);

    expect(r.computed.srpe_au).toBe(525); // 7×75
    expect(r.computed.acwr_rolling).toBeCloseTo(1.0, 4);
    expect(r.computed.acwr_ewma).toBeCloseTo(1.0, 4);
    expect(r.computed.cross_check_acwr_rolling).toBeCloseTo(1.0, 4);
    expect(r.computed.monotony_7d).toBeNull(); // SD=0 → monotony null (D-01)
    expect(r.computed.strain_7d).toBeNull();

    // HRV 필드 계산 여부만 체크 — flag 엄격비교 세부는 Phase 1 공식 테스트가 커버
    expect(r.computed.hrv_vs_baseline_delta).not.toBeNull();
    expect(r.computed.hrv_baseline_ln).not.toBeNull();
    expect(r.diagnostics.hrv_baseline_valid_count).toBeGreaterThanOrEqual(14);

    // Dual ACWR discrepancy (gps vs srpe) 0%
    expect(r.load_metric_source.dual_acwr_discrepancy_pct).toBeCloseTo(0, 4);
  });

  it("T2 — WHOOP 만, HRV 안정, wellness 미입력(T2는 사용 안함)", () => {
    const input: DailyAnalysisInput = {
      player_id: "p-002",
      date: "2026-11-21",
      player_config: {},
      whoop: { day_strain: 12, hrv_rmssd_ms: 45 },
      internal_load: { rpe: 6, duration_min: 60, session_type: "field" },
      days_accumulated: 20,
      history: {
        internal_duration_min: constSeries(28, 60),
        srpe_au: constSeries(28, 360),
        whoop_day_strain_load: constSeries(28, 300),
        rmssd_history: constSeries(29, 45),
      },
    };
    const r = computeDailyAnalysis(input);
    expect(r.tier).toBe("T2");
    expect(r.confidence).toBe("medium");
    expect(r.load_metric_source.primary).toBe("whoop_day_strain");
    expect(r.load_metric_source.cross_check).toBe("srpe");
    expect(r.computed.srpe_au).toBe(360);
    expect(r.computed.session_wellness_score).toBeNull(); // T2 는 wellness 사용 안함
    expect(r.computed.hrv_baseline_ln).not.toBeNull();
  });

  it("T3 — wellness 산출 (HRV 는 사용 안함)", () => {
    const input: DailyAnalysisInput = {
      player_id: "p-003",
      date: "2026-11-21",
      player_config: {},
      internal_load: { rpe: 6, duration_min: 60 },
      wellness_self_report: {
        sleep_hours: 7.5,
        mood: 4,
        muscle_soreness: 2, // 역변환 4
        stress: 3, // 역변환 3
      },
      has_recent_test_within_30d: true,
      days_accumulated: 18,
      history: {
        internal_duration_min: constSeries(28, 60),
        srpe_au: constSeries(28, 360),
      },
    };
    const r = computeDailyAnalysis(input);
    expect(r.tier).toBe("T3");
    expect(r.confidence).toBe("low");
    expect(r.load_metric_source.primary).toBe("srpe");
    expect(r.load_metric_source.cross_check).toBeNull();
    expect(r.computed.session_wellness_score).toBeCloseTo(68.75, 2);
    expect(r.computed.hrv_baseline_ln).toBeNull();
  });

  it("T4 — 최소 입력, test_fitness 는 계산 안 함 (§5.3 T1-T3 only)", () => {
    const input: DailyAnalysisInput = {
      player_id: "p-004",
      date: "2026-11-21",
      player_config: {},
      internal_load: { rpe: 8, duration_min: 90 },
      days_accumulated: 30,
      history: {
        internal_duration_min: constSeries(28, 60),
        srpe_au: constSeries(28, 500),
      },
      test_fitness_components: [
        {
          test_type: "CMJ",
          baseline_mean: 35,
          baseline_sd: 3,
          latest_value: 38,
          direction: "higher_is_better",
        },
      ],
    };
    const r = computeDailyAnalysis(input);
    expect(r.tier).toBe("T4");
    expect(r.confidence).toBe("advisory_only");
    expect(r.computed.srpe_au).toBe(720); // 8×90
    expect(r.computed.test_fitness_index).toBeNull(); // T4 skip
  });

  it("T0 — 전 블록 결측, 분석 조기 종료", () => {
    const input: DailyAnalysisInput = {
      player_id: "p-005",
      date: "2026-11-21",
      player_config: {},
      history: {
        internal_duration_min: [],
        srpe_au: [],
      },
    };
    const r = computeDailyAnalysis(input);
    expect(r.tier).toBe("T0");
    expect(r.confidence).toBeNull();
    expect(r.load_metric_source.primary).toBeNull();
    expect(r.computed.srpe_au).toBeNull();
    expect(r.computed.acwr_rolling).toBeNull();
    expect(r.flags.map((f) => f.type)).toContain("tier_zero_no_data");
  });

  it("T1 load_downgrade — ACD 결측으로 sRPE 강등, flag 발생", () => {
    const input: DailyAnalysisInput = {
      player_id: "p-006",
      date: "2026-11-21",
      player_config: {},
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 14, hrv_rmssd_ms: 40 },
      internal_load: { rpe: 7, duration_min: 70 },
      days_accumulated: 25,
      history: {
        internal_duration_min: constSeries(28, 60),
        srpe_au: constSeries(28, 500),
        // ACD coverage 매우 부족 (앞 5일만 값)
        gps_acd_load: [
          ...constSeries(5, 2000),
          ...constSeries(23, null),
        ],
      },
    };
    const r = computeDailyAnalysis(input);
    expect(r.tier).toBe("T1");
    expect(r.load_metric_source.primary).toBe("srpe");
    expect(r.load_metric_source.downgraded).toBe(true);
    expect(r.flags.map((f) => f.type)).toContain("load_downgrade");
  });

  it("T1 HRV 플래그 — 최근 몇일 RMSSD drop → persistent hrv_low", () => {
    const rmssd: (number | null)[] = [];
    for (let i = 0; i < 36; i++) rmssd.push(i % 2 === 0 ? 40 : 50);
    rmssd.push(25, 25, 25, 25); // 최근 4일 drop
    const input: DailyAnalysisInput = {
      player_id: "p-007",
      date: "2026-11-21",
      player_config: {},
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 14 },
      internal_load: { rpe: 7, duration_min: 70 },
      days_accumulated: 25,
      history: {
        ...stableLoadHistory28(),
        rmssd_history: rmssd,
      },
    };
    const r = computeDailyAnalysis(input);
    expect(r.flags.map((f) => f.type)).toContain("hrv_low");
    expect(r.computed.hrv_vs_baseline_delta).not.toBeNull();
    expect(r.computed.hrv_vs_baseline_delta!).toBeLessThan(0);
  });

  it("default_tier_cap 적용 — 자동 T1 이지만 cap=T2 → T2", () => {
    const input: DailyAnalysisInput = {
      player_id: "p-008",
      date: "2026-11-21",
      player_config: { default_tier_cap: "T2" },
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 13 },
      internal_load: { rpe: 7, duration_min: 70 },
      days_accumulated: 25,
      history: {
        internal_duration_min: constSeries(28, 60),
        srpe_au: constSeries(28, 500),
        whoop_day_strain_load: constSeries(28, 300),
      },
    };
    const r = computeDailyAnalysis(input);
    expect(r.tier).toBe("T2");
    expect(r.diagnostics.tier_before_cap).toBe("T1");
    expect(r.diagnostics.cap_applied).toBe(true);
    expect(r.load_metric_source.primary).toBe("whoop_day_strain");
  });

  it("T1 test_fitness_index 산출 (4종 full)", () => {
    const input: DailyAnalysisInput = {
      player_id: "p-009",
      date: "2026-11-21",
      player_config: {},
      external_load: { acd_load: 2000 },
      whoop: { day_strain: 14 },
      internal_load: { rpe: 7, duration_min: 70 },
      has_recent_test_within_30d: true,
      days_accumulated: 25,
      history: stableLoadHistory28(),
      test_fitness_components: [
        { test_type: "CMJ", baseline_mean: 35, baseline_sd: 3, latest_value: 38, direction: "higher_is_better" },
        { test_type: "Nordic", baseline_mean: 350, baseline_sd: 25, latest_value: 360, direction: "higher_is_better" },
        { test_type: "30m_sprint", baseline_mean: 4.5, baseline_sd: 0.1, latest_value: 4.4, direction: "lower_is_better" },
        { test_type: "IMTP", baseline_mean: 2000, baseline_sd: 150, latest_value: 2150, direction: "higher_is_better" },
      ],
    };
    const r = computeDailyAnalysis(input);
    expect(r.computed.test_fitness_index).toBeCloseTo(0.85, 4);
    expect(r.diagnostics.test_fitness_missing).toEqual([]);
  });

  it("출력 구조가 §7.2 YAML 과 일치 (필수 필드 존재)", () => {
    const r = computeDailyAnalysis({
      player_id: "p-010",
      date: "2026-11-21",
      player_config: {},
      internal_load: { rpe: 6, duration_min: 60 },
      days_accumulated: 10,
      history: {
        internal_duration_min: constSeries(28, 60),
        srpe_au: constSeries(28, 360),
      },
    });
    // §7.2 필수 필드
    expect(r).toHaveProperty("player_id");
    expect(r).toHaveProperty("date");
    expect(r).toHaveProperty("tier");
    expect(r).toHaveProperty("confidence");
    expect(r.load_metric_source).toHaveProperty("primary");
    expect(r.load_metric_source).toHaveProperty("cross_check");
    expect(r.load_metric_source).toHaveProperty("dual_acwr_discrepancy_pct");
    expect(r.computed).toHaveProperty("srpe_au");
    expect(r.computed).toHaveProperty("acwr_rolling");
    expect(r.computed).toHaveProperty("acwr_ewma");
    expect(r.computed).toHaveProperty("monotony_7d");
    expect(r.computed).toHaveProperty("strain_7d");
    expect(r.computed).toHaveProperty("hrv_vs_baseline_delta");
    expect(r.computed).toHaveProperty("session_wellness_score");
    expect(r.computed).toHaveProperty("test_fitness_index");
    expect(Array.isArray(r.flags)).toBe(true);
  });
});
