// buildCoachDashboard — TeamOverview + 각 선수 N일 timeseries 조립.
// UI 상세 패널의 sparkline 섹션이 쓸 데이터 모델.
//
// Tier 별로 조립되는 timeseries 필드:
//   T1 (GPS + WHOOP + 테스트):
//     ACWR, sRPE, ACD Load, HSR+Sprint, HRV, 수면, Recovery, RHR, WHOOP Strain, Monotony
//   T2 (WHOOP + 테스트, GPS 없음):
//     ACWR, sRPE, HRV, 수면, Recovery, RHR, WHOOP Strain, Monotony
//   T3 (자가 입력 + 테스트):
//     ACWR, sRPE, Wellness, 자가 수면, Monotony
//   T4 (최소):
//     ACWR, sRPE, Monotony
//
// ACWR / Monotony 추세는 store 에 저장된 과거 daily reports 가 있어야 값이 채워진다.
// 과거 날짜에 pipeline 을 호출하지 않았으면 해당 날짜 값은 null.

import type { TierBase } from "@strive/formulas";
import type { PlayerDataStore } from "../db/port.js";
import { windowDates } from "../db/date-util.js";
import type { FullReportResult, WearableSource } from "../types.js";
import {
  computeTeamOverview,
  type TeamOverview,
  type TeamOverviewPlayerRow,
} from "./team-overview.js";

export type PlayerTimeseries = {
  dates: string[];
  // 모든 Tier 공통
  srpe_au: (number | null)[];
  acwr: (number | null)[];           // 대표 ACWR = EWMA (§5.5 D-07)
  monotony_7d: (number | null)[];
  // T1 GPS
  gps_acd_load?: (number | null)[];
  gps_hsr_sprint?: (number | null)[];
  // T1-T2 WHOOP
  hrv_rmssd?: (number | null)[];
  sleep_performance?: (number | null)[];
  whoop_recovery?: (number | null)[];
  resting_hr?: (number | null)[];
  whoop_day_strain?: (number | null)[];
  // T3 self-report
  wellness_score?: (number | null)[];
  self_sleep_hours?: (number | null)[];
};

export type CoachDashboardPlayerDetail = TeamOverviewPlayerRow & {
  timeseries: PlayerTimeseries;
  wearable_source: WearableSource | null;   // 선수 config 에서 결정, UI 라벨 분기용
};

export type CoachDashboardData = TeamOverview & {
  window_days: number;
  players: CoachDashboardPlayerDetail[];
};

function buildTimeseries(
  store: PlayerDataStore,
  playerId: string,
  tier: TierBase,
  dates: string[],
): PlayerTimeseries {
  const dailyRecords = dates.map((d) => store.getDailyInput(playerId, d));
  const reports = dates.map((d) => store.getDailyReport(playerId, d));

  const ts: PlayerTimeseries = {
    dates: [...dates],
    srpe_au: dailyRecords.map((r) => r?.srpe_au ?? null),
    acwr: reports.map((r) => r?.computed.acwr ?? r?.computed.acwr_ewma ?? null),
    monotony_7d: reports.map((r) => r?.computed.monotony_7d ?? null),
  };

  if (tier === "T1") {
    ts.gps_acd_load = dailyRecords.map(
      (r) => r?.external_load?.acd_load ?? null,
    );
    ts.gps_hsr_sprint = dailyRecords.map((r) => {
      const h = r?.external_load?.hsr_distance_m;
      const s = r?.external_load?.sprint_distance_m;
      if (h == null && s == null) return null;
      return (h ?? 0) + (s ?? 0);
    });
  }

  if (tier === "T1" || tier === "T2") {
    ts.hrv_rmssd = dailyRecords.map(
      (r) => r?.whoop?.hrv_value_ms ?? r?.whoop?.hrv_rmssd_ms ?? null,
    );
    ts.sleep_performance = dailyRecords.map(
      (r) => r?.whoop?.sleep_performance ?? null,
    );
    ts.whoop_recovery = dailyRecords.map(
      (r) => r?.whoop?.recovery_score ?? null,
    );
    ts.resting_hr = dailyRecords.map(
      (r) => r?.whoop?.resting_hr_bpm ?? null,
    );
    ts.whoop_day_strain = dailyRecords.map((r) => r?.whoop?.day_strain ?? null);
  }

  if (tier === "T3") {
    ts.wellness_score = dailyRecords.map((r) => r?.wellness_score ?? null);
    ts.self_sleep_hours = dailyRecords.map(
      (r) => r?.wellness_self_report?.sleep_hours ?? null,
    );
  }

  return ts;
}

export function buildCoachDashboard(
  store: PlayerDataStore,
  playerIds: ReadonlyArray<string>,
  endDate: string,
  options: { team_id?: string; window_days?: number } = {},
): CoachDashboardData {
  const windowDays = options.window_days ?? 14;
  const dates = windowDates(endDate, windowDays);

  const reports: FullReportResult[] = [];
  for (const pid of playerIds) {
    const r = store.getDailyReport(pid, endDate);
    if (r != null) reports.push(r);
  }

  const overview = computeTeamOverview(reports, {
    team_id: options.team_id,
    date: endDate,
  });

  const detailPlayers: CoachDashboardPlayerDetail[] = overview.players.map(
    (row) => {
      const cfg = store.getPlayerConfig(row.player_id);
      return {
        ...row,
        wearable_source: cfg?.wearable_source ?? null,
        timeseries: buildTimeseries(store, row.player_id, row.tier, dates),
      };
    },
  );

  return {
    ...overview,
    window_days: windowDays,
    players: detailPlayers,
  };
}
