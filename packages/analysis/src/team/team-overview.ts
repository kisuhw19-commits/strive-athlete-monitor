// computeTeamOverview — 팀 전체 선수들의 하루 분석 결과를 집계.
// UI(코치 대시보드)가 바로 렌더링할 수 있는 형태:
//   - Tier 분포 / Flag 분포 / Prescription 상태 분포
//   - 의료 상담 필요 선수 수
//   - 선수별 요약 행 (신호등 색상 포함)

import type { Confidence, TierBase } from "@strive/formulas";
import type {
  AcwrLabel,
  AcwrMetric,
  AggregatedFlagType,
  FullReportResult,
  LoadCheck,
  PrescriptionState,
} from "../types.js";

export type StatusColor = "green" | "yellow" | "orange" | "red" | "grey";

export type TeamOverviewPlayerRow = {
  player_id: string;
  tier: TierBase;
  tier_variant: "T1_prime" | null;
  confidence: Confidence | null;
  acwr: number | null;
  acwr_label: AcwrLabel | null;
  acwr_metric: AcwrMetric | null;             // acwr 를 계산한 지표 (§5.5 D-07)
  acwr_by_metric: FullReportResult["computed"]["acwr_by_metric"] | null;
  load_check: LoadCheck | null;               // 부하 증가/급증 — 코치 확인
  prescription_state: PrescriptionState;
  volume_adjustment_pct: number;
  intensity_cap: "low" | "moderate" | "high";
  active_flag_count: number;
  flag_types: string[];           // 중복 없는 플래그 이름 모음
  medical_consult: boolean;
  status_color: StatusColor;
  // 처방 투명성
  decision_path: string[];        // computePrescription 분기 추적 (UI "왜 이 처방" 섹션용)
  rationale: string;              // 사람이 읽을 수 있는 처방 사유
};

export type TeamOverview = {
  team_id: string;
  date: string;
  player_count: number;
  // Tier별 선수 수
  tier_distribution: Record<TierBase, number>;
  // flag 이름별 "발생한 선수 수" (한 선수가 여러 플래그면 각 플래그에 +1)
  flag_distribution: Record<string, number>;
  // prescription 상태별 선수 수
  prescription_distribution: Record<PrescriptionState, number>;
  medical_consult_count: number;
  // 신호등 색상별 선수 수 (대시보드 상단 요약 바용)
  status_distribution: Record<StatusColor, number>;
  players: TeamOverviewPlayerRow[];
};

function emptyTierDist(): Record<TierBase, number> {
  return { T0: 0, T1: 0, T2: 0, T3: 0, T4: 0 };
}
function emptyPrescriptionDist(): Record<PrescriptionState, number> {
  return { regular: 0, technical: 0, recovery: 0, off_day: 0 };
}
function emptyStatusDist(): Record<StatusColor, number> {
  return { green: 0, yellow: 0, orange: 0, red: 0, grey: 0 };
}

// 신호등 색상 결정 로직 — 상위 조건이 더 심각한 상태.
export function deriveStatusColor(r: FullReportResult): StatusColor {
  if (r.tier === "T0") return "grey";
  if (r.prescription.medical_consult_recommended) return "red";
  if (
    r.prescription.state === "off_day" ||
    r.prescription.state === "recovery"
  ) {
    return "orange";
  }
  if (r.prescription.state === "technical" || r.prescription.load_check != null) return "yellow";
  return "green";
}

function collectFlagTypes(r: FullReportResult): string[] {
  const set = new Set<string>();
  for (const f of r.flags) set.add(f.type);
  for (const f of r.aggregated_flags.flag_details) set.add(f.type);
  return [...set];
}

function playerRow(r: FullReportResult): TeamOverviewPlayerRow {
  const flag_types = collectFlagTypes(r);
  return {
    player_id: r.player_id,
    tier: r.tier,
    tier_variant: r.tier_variant,
    confidence: r.confidence,
    acwr: r.computed.acwr ?? r.computed.acwr_ewma,
    acwr_label: r.prescription.acwr_label,
    acwr_metric: r.computed.acwr_metric ?? null,
    acwr_by_metric: r.computed.acwr_by_metric ?? null,
    load_check: r.prescription.load_check ?? null,
    prescription_state: r.prescription.state,
    volume_adjustment_pct: r.prescription.volume_adjustment_pct,
    intensity_cap: r.prescription.intensity_cap,
    active_flag_count: flag_types.length,
    flag_types,
    medical_consult: r.prescription.medical_consult_recommended,
    status_color: deriveStatusColor(r),
    decision_path: r.prescription.decision_path,
    rationale: r.prescription.rationale,
  };
}

export function computeTeamOverview(
  reports: ReadonlyArray<FullReportResult>,
  opts: { team_id?: string; date: string },
): TeamOverview {
  const players = reports.map(playerRow);

  const tier_distribution = emptyTierDist();
  const prescription_distribution = emptyPrescriptionDist();
  const status_distribution = emptyStatusDist();
  const flag_distribution: Record<string, number> = {};
  let medical_consult_count = 0;

  for (const p of players) {
    tier_distribution[p.tier]++;
    prescription_distribution[p.prescription_state]++;
    status_distribution[p.status_color]++;
    if (p.medical_consult) medical_consult_count++;
    for (const t of p.flag_types) {
      flag_distribution[t] = (flag_distribution[t] ?? 0) + 1;
    }
  }

  // 플래그 많은 선수 → 심각한 선수 → 리스트 상단으로 정렬
  const severityOrder: Record<StatusColor, number> = {
    red: 0, orange: 1, yellow: 2, green: 3, grey: 4,
  };
  players.sort((a, b) => {
    const s = severityOrder[a.status_color] - severityOrder[b.status_color];
    if (s !== 0) return s;
    return (b.acwr ?? 0) - (a.acwr ?? 0);
  });

  return {
    team_id: opts.team_id ?? "default",
    date: opts.date,
    player_count: players.length,
    tier_distribution,
    flag_distribution,
    prescription_distribution,
    medical_consult_count,
    status_distribution,
    players,
  };
}

// 활성 플래그 이름 enum (UI 라벨 매핑용) — AggregatedFlagType 와 일치
export const FLAG_LABELS: Readonly<Record<AggregatedFlagType, string>> = {
  hrv_low: "HRV 회복 부족 (3일+)",
  sleep_low: "수면 부족 (WHOOP)",
  resting_hr_high: "안정시 심박 상승",
  monotony_high: "훈련 단조도 높음",
  recovery_red: "WHOOP Recovery Red",
  wellness_low: "Wellness 저조 (3일+)",
  self_sleep_low: "자가 보고 수면 <6h",
  injury_reported: "통증·부상 입력",
  nordic_imbalance: "좌우 Nordic 불균형",
  strain_high: "Strain percentile 상위",
};
