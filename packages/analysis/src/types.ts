// Daily Analysis orchestrator types — §7.1 입력 + §7.2 출력
// 공식 계층(@strive/formulas) 위에서 하루치 분석 산출을 조립한다.

import type {
  TierBase,
  Tier,
  Confidence,
  LoadMetricPrimary,
  LoadMetricCrossCheck,
  TestFitnessComponent,
  TrimpInput,
} from "@strive/formulas";

export type SessionType =
  | "field"
  | "gym"
  | "field_gym"
  | "match"
  | "rehab"
  | "technical"
  | "recovery";

export type InternalLoadInput = {
  rpe?: number | null;
  duration_min?: number | null;
  session_type?: SessionType | null;
};

export type ExternalLoadInput = {
  session_duration_min?: number | null;
  total_distance_m?: number | null;
  hsr_distance_m?: number | null;
  sprint_distance_m?: number | null;
  sprint_count?: number | null;
  acd_load?: number | null;
  peak_velocity_kmh?: number | null;
  source?: string | null;
};

// 선수 단일 기기 정책 (2026-11-23):
// 선수마다 하나의 wearable 만 연결한다. 벤더별 metric 이름이 달라도 (예: WHOOP RMSSD vs
// Apple Watch SDNN HRV) baseline/SWC 는 "개인 기기 내 상대 변화" 로 유효하다.
// WearableSource 는 선수 등록 시 결정되고 PlayerConfig 에 저장. UI 가 source 에 따라
// metric 라벨을 다르게 노출한다 (예: "HRV (RMSSD)" vs "HRV (SDNN)").
export type WearableSource =
  | "whoop"
  | "apple_health"
  | "garmin"
  | "samsung_health"
  | "oura"
  | "manual";

// Wearable 입력 — 모든 벤더(WHOOP/Apple Watch/Galaxy Watch/Garmin/Oura) 호환.
// 필드명 day_strain·recovery_score 는 "오늘의 proprietary strain/회복 점수" 로 중립화 해석:
//   - WHOOP: day_strain(0-21), recovery_score(0-100)
//   - Garmin: training_load, body_battery(0-100)
//   - Galaxy: training_load, energy_score(0-100)
//   - Apple: 활성 kcal(day_strain 에 매핑 X — 호환 안 되므로 null 유지), 회복 점수 없음
// hrv_value_ms 는 vendor-agnostic HRV (단위 ms). hrv_metric 은 source 로부터 추론.
// B-04 폴백 공식(computeWhoopStrainToLoad) 은 WHOOP 전용 유틸로 유지되며 다른 벤더에서는
// day_strain 이 null 이거나 다른 의미이므로 호출 금지.
export type WearableInput = {
  recovery_score?: number | null;
  day_strain?: number | null;
  sleep_performance?: number | null;
  hrv_value_ms?: number | null;        // vendor-agnostic HRV
  hrv_rmssd_ms?: number | null;        // deprecated alias, hrv_value_ms 가 우선
  resting_hr_bpm?: number | null;
  workout_duration_min?: number | null;
  source?: WearableSource | string | null;
};

/**
 * @deprecated Use `WearableInput` — same shape, vendor-neutral naming.
 * 선수 단일 기기 정책 이후 WearableInput 이 정식 명칭.
 */
export type WhoopInput = WearableInput;

export type WellnessSelfReportInput = {
  sleep_hours?: number | null;
  mood?: number | null;
  muscle_soreness?: number | null;
  stress?: number | null;
  injury_areas?: string[] | null;
};

export type PlayerConfig = {
  default_tier_cap?: Tier | null;
  periodization_model?: "TP" | "FP" | "Concurrent" | "Microdosing" | "None";
  sport?: string;
  position?: string;
  // 선수 단일 기기 — 등록 시 결정. UI 가 라벨/metric 노출을 이것 기반으로 분기.
  wearable_source?: WearableSource | null;
};

// 과거 28일 시계열. 배열 마지막 요소 = 오늘(=당일).
// HRV 는 32일+ 권장 (baseline 28일 + persistence 3일 체크용).
export type HistorySeries = {
  internal_duration_min: ReadonlyArray<number | null>;
  srpe_au: ReadonlyArray<number | null>;
  gps_acd_load?: ReadonlyArray<number | null>;
  gps_hsr_sprint?: ReadonlyArray<number | null>;
  gps_total_distance?: ReadonlyArray<number | null>;   // 지표별 ACWR 용 (§5.5 D-07)
  whoop_day_strain_load?: ReadonlyArray<number | null>;
  rmssd_history?: ReadonlyArray<number | null>;  // T1-T2 HRV 공급
  // ACWR 전용 긴 이력 (§5.5 D-08). 분석 창보다 앞까지 담아 지표별 기록 시작일을 찾는다. 없으면 위의 28일을 쓴다
  acwr_history?: {
    srpe_au: ReadonlyArray<number | null>;
    gps_total_distance: ReadonlyArray<number | null>;
    gps_hsr_sprint: ReadonlyArray<number | null>;
    gps_acd_load: ReadonlyArray<number | null>;
    whoop_day_strain_load: ReadonlyArray<number | null>;
    rest_days: ReadonlyArray<boolean>;
  };
};

export type DailyAnalysisInput = {
  player_id: string;
  date: string;  // YYYY-MM-DD
  player_config: PlayerConfig;

  // 오늘 1일 입력 블록 (§7.1) — 전부 선택적
  // `whoop` 필드는 레거시 이름이지만 모든 wearable 입력을 받는다 (WearableInput alias).
  external_load?: ExternalLoadInput | null;
  whoop?: WearableInput | null;
  internal_load?: InternalLoadInput | null;
  wellness_self_report?: WellnessSelfReportInput | null;

  // 컨텍스트
  has_recent_test_within_30d?: boolean;
  days_accumulated?: number;

  // 과거 시계열 (DB pull, 필수 — 공식 계산 입력)
  history: HistorySeries;

  // 월별 체력 base 산출용
  test_fitness_components?: TestFitnessComponent[];

  // TRIMP (T1-T2, HR 샘플 또는 zone_minutes 중 하나)
  trimp_input?: TrimpInput | null;

  // 공식 옵션 override (QA·튜닝용)
  options?: {
    monotony_threshold?: number;
    dual_acwr_threshold_pct?: number;
    nordic_threshold_pct?: number;
    hrv_persistence_days?: number;
  };
};

// §7.2 flags enum 과 호환
export type AnalysisFlag = {
  type:
    | "acwr_partial_history"
    | "acwr_missing_acute"
    | "acwr_missing_chronic"
    | "acwr_chronic_zero"
    | "dual_acwr_mismatch"
    | "monotony_high"
    | "hrv_low"
    | "hrv_insufficient_baseline"
    | "hrv_insufficient_mean7"
    | "load_downgrade"
    | "tier_zero_no_data";
  severity: "info" | "warn" | "danger";
  evidence?: Record<string, unknown>;
};

export type AcwrLabel = "under_training" | "sweet" | "caution" | "danger";

export type AggregatedFlagType =
  | "hrv_low"
  | "sleep_low"
  | "resting_hr_high"
  | "monotony_high"
  | "recovery_red"
  | "wellness_low"
  | "self_sleep_low"
  | "injury_reported"
  | "nordic_imbalance"
  | "strain_high";

export type AggregatedFlag = {
  type: AggregatedFlagType;
  severity: "info" | "warn" | "danger";
  evidence: Record<string, unknown>;
  active_in_tier: TierBase;
};

export type FlagAggregationInput = {
  tier: TierBase;
  today?: {
    injury_reported?: boolean;
    nordic_imbalance_pct?: number | null;
    monotony?: number | null;
    strain?: number | null;
    strain_percentile?: number | null;  // T4 — 호출 측에서 개인 히스토리 대비 계산
    resting_hr?: number | null;
    whoop_recovery?: number | null;
  };
  // 시계열 (마지막 요소 = 오늘, 과거 최소 7일 권장)
  history?: {
    hrv_daily_triggered?: ReadonlyArray<boolean>;  // HRV daily flag 발동 여부 (매일 저장된 상태)
    sleep_performance?: ReadonlyArray<number | null>;
    resting_hr?: ReadonlyArray<number | null>;
    whoop_recovery?: ReadonlyArray<number | null>;
    wellness_score?: ReadonlyArray<number | null>;
    self_sleep_hours?: ReadonlyArray<number | null>;
    danger_days_bitmap?: ReadonlyArray<boolean>;    // §D-02 — 각 날의 danger 발생 여부
  };
  resting_hr_baseline?: number | null;
  thresholds?: Partial<{
    hrv_persistence_days: number;
    sleep_performance_min: number;
    sleep_performance_persistence: number;
    resting_hr_delta: number;
    monotony_max: number;
    whoop_recovery_min: number;
    wellness_min: number;
    wellness_persistence_days: number;
    self_sleep_hours_min: number;
    self_sleep_persistence_days: number;
    strain_percentile_max: number;
    nordic_imbalance_pct_max: number;
    danger_window_days: number;
  }>;
};

export type FlagAggregationResult = {
  active_flags: AggregatedFlagType[];
  flag_details: AggregatedFlag[];
  danger_days_in_last_7: number;
  injury_reported: boolean;
  tier: TierBase;
};

// Step 4 — 통합 orchestrator 용 입력/출력
export type FullReportFlagSignals = {
  // 당일 단발 신호
  injury_reported?: boolean;
  injury_since?: string | null; // 이전 날짜에 신고돼 분류 전인 경우의 신고일 (§5.5 D-06)
  injury_state?: InjuryState | null;
  nordic_imbalance_pct?: number | null;
  strain_percentile?: number | null;
  resting_hr_today?: number | null;
  whoop_recovery_today?: number | null;
  is_test_day?: boolean;
  // 과거 시계열 (당일 포함, 마지막 요소 = 오늘)
  hrv_daily_triggered_history?: ReadonlyArray<boolean>;
  sleep_performance_history?: ReadonlyArray<number | null>;
  resting_hr_history?: ReadonlyArray<number | null>;
  whoop_recovery_history?: ReadonlyArray<number | null>;
  wellness_score_history?: ReadonlyArray<number | null>;
  self_sleep_hours_history?: ReadonlyArray<number | null>;
  danger_days_bitmap?: ReadonlyArray<boolean>;
  // RHR baseline
  resting_hr_baseline?: number | null;
};

export type FullReportInput = DailyAnalysisInput & {
  flag_signals?: FullReportFlagSignals;
  flag_thresholds?: FlagAggregationInput["thresholds"];
};

export type FullReportResult = DailyAnalysisResult & {
  aggregated_flags: FlagAggregationResult;
  prescription: PrescriptionResult;
};

// ── CSV parsing / VALD detection ──
export type GpsCsvRow = {
  session_duration_min: number | null;
  total_distance_m: number | null;
  hsr_distance_m: number | null;
  sprint_distance_m: number | null;
  sprint_count: number | null;
  mean_acc_count: number | null;
  mean_dec_count: number | null;
  acd_load: number | null;
  peak_velocity_kmh: number | null;
  rpe: number | null;
  raw_row_index: number;
};

export type ValdTestType =
  | "CMJ"
  | "CMRJ"
  | "Nordic"
  | "IMTP"
  | "Forceframe"
  | "30m_sprint";

export type GpsCsvParseResult = {
  rows: GpsCsvRow[];
  unmapped_columns: string[];   // CSV-05 — 명세에 없는 헤더
  warnings: string[];            // "empty_data", "row_X_missing_cell_Y"
  errors: string[];              // "missing_header", "not_gps_csv"
  detected_type: ValdTestType | null;  // CSV-10 — GPS 가 아니라 VALD 일 때
};

export type PrescriptionState = "regular" | "technical" | "recovery" | "off_day";

// 의무 기록 요약. 진단명과 메모는 들어오지 않는다 (supabase/injury-status.sql)
export type RehabStage = "treatment" | "indoor_rehab" | "field_rehab" | "partial" | "full";
export type InjuryState = { kind: "pain" | "watch" | "injury" | null; stage: RehabStage | null; areas: string[]; pending: boolean };

export type LoadCheck = "increase" | "spike";

export type AcwrMetric = "srpe" | "total_distance" | "whoop_day_strain" | "gps_acd_load";

export type PrescriptionInput = {
  tier: TierBase;
  confidence?: import("@strive/formulas").Confidence | null;
  acwr?: number | null;                     // 대표 ACWR = EWMA (§5.5 D-07)
  active_flags?: ReadonlyArray<string>;     // 호출 측에서 지속일 집계된 "활성" 플래그 이름들
  injury_reported?: boolean;
  injury_since?: string | null;             // 설명 문구용 (§5.5 D-06)
  injury_state?: InjuryState | null;        // 지켜보기·부상 단계 (§5.5 D-06, D-09)
  danger_days_in_last_7?: number;           // §D-02 비연속 합계
  periodization_model?: string;             // TP | FP | Concurrent | Microdosing | None
  is_test_day?: boolean;
};

export type PrescriptionResult = {
  state: PrescriptionState;
  volume_adjustment_pct: number;            // -100..0
  intensity_cap: "low" | "moderate" | "high";
  avoid: string[];
  rationale: string;
  periodization_overlay: string;
  confidence_disclaimer: string | null;
  acwr_label: AcwrLabel | null;
  active_flag_count: number;
  medical_consult_recommended: boolean;
  decision_path: string[];                  // 어느 분기를 거쳐 결정됐는지 (디버그·감사)
  load_check?: LoadCheck | null;            // ACWR 1.3/1.5 초과 — 자동 조정 없이 코치 확인 (§6.1). 이전 기록에는 없음
};

export type DailyAnalysisResult = {
  player_id: string;
  date: string;
  tier: TierBase;
  tier_variant: "T1_prime" | null;
  confidence: Confidence | null;

  load_metric_source: {
    primary: LoadMetricPrimary | null;         // T0 면 null
    cross_check: LoadMetricCrossCheck;
    dual_acwr_discrepancy_pct: number | null;
    downgraded: boolean;
    downgrade_reason: string | null;
  };

  computed: {
    srpe_au: number | null;
    acwr_rolling: number | null;
    acwr_ewma: number | null;                  // load_metric_source.primary 기준
    // 대표 ACWR 과 지표별 ACWR — 모두 EWMA (§5.5 D-07). v1.0.2 이전 기록에는 없음
    acwr?: number | null;
    acwr_metric?: AcwrMetric | null;
    acwr_by_metric?: {
      srpe: number | null;
      total_distance: number | null;
      hsr_total: number | null;                // 고속 합계(HSR+Sprint). 표시 전용
    };
    acwr_as_of?: string | null;                // 대표 값이 어느 날까지의 부하인지 (§5.5 D-08)
    acwr_as_of_by_metric?: { srpe: string | null; total_distance: string | null; hsr_total: string | null };
    load_days?: number;                        // 부하 기록 시작 후 일수, 최대 28 (B-02 의 d)
    cross_check_acwr_rolling: number | null;   // Dual ACWR 교차검증용
    cross_check_acwr_ewma: number | null;
    monotony_7d: number | null;
    strain_7d: number | null;
    hrv_baseline_ln: number | null;
    hrv_swc_ln: number | null;
    hrv_vs_baseline_delta: number | null;      // ln 단위
    session_wellness_score: number | null;
    test_fitness_index: number | null;
    trimp_au: number | null;
  };

  flags: AnalysisFlag[];

  diagnostics: {
    tier_reason: string;
    tier_before_cap: TierBase;
    cap_applied: boolean;
    hrv_baseline_valid_count: number | null;
    hrv_mean7_valid_count: number | null;
    test_fitness_missing: string[];
  };
};
