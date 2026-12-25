export type Tier = "T0" | "T1" | "T2" | "T3" | "T4";

// Tier 자동 판정 입력·출력에서 쓰는 base alias (T0..T4). §4.5.2 enum 과 동일.
export type TierBase = Tier;

export type Confidence = "high" | "medium" | "low" | "advisory_only";

export type Severity = "info" | "warn" | "danger";

export type MonotonyFlag = {
  type: "monotony_high";
  severity: Severity;
  evidence: { reason: "sd_zero" | "exceeds_threshold" };
};

export type MonotonyResult = {
  sum: number;
  mean: number;
  sd: number;
  monotony: number | null;
  strain: number | null;
  flags: MonotonyFlag[];
};

export type NordicImbalanceResult = {
  imbalance_pct: number;
  flag_triggered: boolean;
  threshold_used: number;
};

export type AcwrFlag = {
  type: "acwr_partial_history" | "acwr_missing_acute" | "acwr_missing_chronic" | "acwr_chronic_zero";
  severity: Severity;
  evidence?: Record<string, unknown>;
};

export type AcwrResult = {
  d: number;
  missing_7: number; // 최근 7일 중 기록이 빠진 날
  acute_7_sum: number | null;
  chronic_daily_avg: number | null;
  acwr_rolling: number | null;
  acwr_ewma: number | null;
  ewma_a: number | null;
  ewma_c: number | null;
  confidence_adjust: 0 | -1;
  flags: AcwrFlag[];
};

export type DualAcwrFlag = {
  type: "dual_acwr_mismatch";
  severity: Severity;
  evidence: { discrepancy_pct: number; threshold_pct: number };
};

export type DualAcwrResult = {
  discrepancy_pct: number;
  flag_triggered: boolean;
  threshold_used: number;
  flags: DualAcwrFlag[];
};

export type WhoopDurationSource =
  | "input"
  | "workout_sum"
  | "default_60min";

export type WhoopStrainToLoadResult = {
  load_au: number;
  duration_min_used: number;
  duration_source: WhoopDurationSource;
  confidence_adjust: 0 | -1;
};

export type WellnessInputs = {
  sleep_hours?: number | null;
  mood?: number | null;
  muscle_soreness?: number | null;
  stress?: number | null;
};

export type WellnessNormalizedScores = {
  sleep: number | null;
  mood: number | null;
  muscle_soreness: number | null;
  stress: number | null;
};

export type WellnessResult = {
  score: number | null;
  responded_count: number;
  normalized_scores: WellnessNormalizedScores;
};

export type TrimpZoneMinutes = {
  z1: number;
  z2: number;
  z3: number;
  z4: number;
  z5: number;
};

export type TrimpHrSample = {
  bpm: number;
  duration_min: number;
};

export type TrimpHrmaxSource =
  | "measured"
  | "wearable"
  | "tanaka_age"
  | "direct_zone_minutes";

export type TrimpInput = {
  zone_minutes?: Partial<TrimpZoneMinutes>;
  hr_samples?: TrimpHrSample[];
  measured_hrmax?: number | null;
  wearable_hrmax?: number | null;
  age?: number | null;
};

export type TrimpResult = {
  trimp: number;
  zone_minutes: TrimpZoneMinutes;
  hrmax_used: number | null;
  hrmax_source: TrimpHrmaxSource;
  confidence_adjust: 0 | -1;
  excluded_below_50pct_min: number;
};

export type HrvFlag = {
  type: "hrv_low" | "hrv_insufficient_baseline" | "hrv_insufficient_mean7";
  severity: Severity;
  evidence?: Record<string, unknown>;
};

export type HrvOptions = {
  baseline_window_days?: number;
  min_baseline_valid?: number;
  mean7_window_days?: number;
  min_mean7_valid?: number;
  persistence_days?: number;
};

export type HrvDailyResult = {
  baseline_ln: number | null;
  swc_ln: number | null;
  mean7_ln: number | null;
  hrv_vs_baseline_delta_ln: number | null;
  flag_today_triggered: boolean;
  baseline_valid_count: number;
  mean7_valid_count: number;
  flags: HrvFlag[];
};

export type HrvWithPersistenceResult = HrvDailyResult & {
  persistent_flag_triggered: boolean;
  persistence_days_checked: number;
  triggered_day_window: boolean[];
};

export type TierInput = {
  // 블록 존재 신호 — 실제 필드 값은 외부 입력에서 추출 후 넘김.
  external_load?: Record<string, unknown> | null;
  whoop?: Record<string, unknown> | null;
  internal_load?: {
    rpe?: number | null;
    duration_min?: number | null;
  } | null;
  // 최근 30일 내 테스트 데이터(CMJ/Nordic/30m/인바디/FMS) 존재 여부. 호출 측 책임.
  has_recent_test_within_30d?: boolean;
  default_tier_cap?: Tier | null;
  // 선수 데이터 축적 일수 (confidence 산출용). 미지정 시 해당 Tier 의 하한 적용.
  days_accumulated?: number | null;
};

export type TierResult = {
  tier: TierBase;                          // §7.2 enum: T0..T4
  tier_variant: "T1_prime" | null;         // T1 이면서 WHOOP 결측(=GPS만)일 때 T1_prime
  tier_before_cap: TierBase;               // cap 적용 전 자동 판정 결과
  cap_applied: boolean;
  reason: string;                          // 판정 근거 (디버그·UI용)
  confidence: Confidence | null;           // T0 → null
  days_accumulated_used: number | null;
};

// §7.2 load_metric_source enum
export type LoadMetricPrimary =
  | "srpe"
  | "gps_acd_load"
  | "gps_hsr"
  | "whoop_day_strain";

export type LoadMetricCrossCheck = "srpe" | "whoop_day_strain" | null;

export type LoadCoverageDetail = {
  window_days: number;
  training_days: number;  // 창 내 duration_min > 0 인 날 수
  metric_days: number;    // 그 중 primary 지표가 존재한 날 수
  coverage_pct: number;   // metric_days / training_days (훈련일 0 이면 1.0)
};

export type LoadFallbackInput = {
  tier: TierBase;
  // 동일 길이 시계열. 마지막 요소 = 오늘. null = 결측.
  internal_duration_min: ReadonlyArray<number | null>;  // 훈련일 식별용 (>0 이면 훈련일)
  srpe_au: ReadonlyArray<number | null>;                // 항상 병행 (필수)
  gps_acd_load?: ReadonlyArray<number | null>;          // T1 1순위
  gps_hsr_sprint?: ReadonlyArray<number | null>;        // T1 2순위 (HSR + Sprint 합산)
  whoop_day_strain_load?: ReadonlyArray<number | null>; // T2 1순위 (strain→load AU 변환본)
  acute_window_days?: number;    // 기본 7
  chronic_window_days?: number;  // 기본 28
  acute_coverage_min?: number;   // 기본 1.0 (100%)
  chronic_coverage_min?: number; // 기본 0.9 (90%)
};

export type LoadFallbackResult = {
  primary: LoadMetricPrimary;
  cross_check: LoadMetricCrossCheck;
  primary_series: (number | null)[];
  cross_check_series: (number | null)[] | null;
  coverage: {
    primary: LoadCoverageDetail;         // acute 창 coverage
    primary_chronic: LoadCoverageDetail; // chronic 창 coverage
  };
  downgraded: boolean;
  downgrade_reason: string | null;
};

export type TestFitnessTestType = "CMJ" | "Nordic" | "30m_sprint" | "IMTP";

export type TestFitnessDirection = "higher_is_better" | "lower_is_better";

export type TestFitnessComponent = {
  test_type: TestFitnessTestType;
  baseline_mean: number;
  baseline_sd: number;
  latest_value: number;
  direction: TestFitnessDirection;
  weight?: number;  // default 1.0
};

export type TestFitnessComponentResult = {
  test_type: TestFitnessTestType;
  z_score: number;
  direction_adjusted_z: number;
  weight: number;
  direction: TestFitnessDirection;
};

export type TestFitnessIndexInput = {
  components: TestFitnessComponent[];
  min_components?: number;  // default 2
};

export type TestFitnessIndexResult = {
  index: number | null;
  components: TestFitnessComponentResult[];
  missing: TestFitnessTestType[];       // expected 4종 중 입력 안 된 것
  dropped: Array<{ test_type: TestFitnessTestType; reason: string }>;
  components_used: number;
  min_components_required: number;
};
