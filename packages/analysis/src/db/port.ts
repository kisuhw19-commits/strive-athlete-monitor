// PlayerDataStore — 선수 데이터 저장소 포트(interface).
// §7.1 입력과 §7.2 출력, 시계열, 테스트 이벤트를 player_id 네임스페이스로 관리.
//
// 지금은 sync 인터페이스 (인메모리). bkend.ai/실 DB 가 들어오면 async variant 를 추가하거나
// 이 포트를 Promise 로 래핑하는 어댑터를 둘 수 있음. 지금 단계에서 Promise 를 쓰지 않는 이유는
// 불필요한 비동기 복잡성 회피.

import type {
  ExternalLoadInput,
  HistorySeries,
  InternalLoadInput,
  FullReportFlagSignals,
  FullReportResult,
  PlayerConfig,
  WellnessSelfReportInput,
  WhoopInput,
} from "../types.js";
import type { TestFitnessComponent } from "@strive/formulas";

export type TestEventType =
  | "CMJ"
  | "CMRJ"
  | "Nordic"
  | "IMTP"
  | "Forceframe"
  | "FMS"
  | "30m_sprint"
  | "inbody"
  | "lactate";

export type TestEvent = {
  player_id: string;
  date: string;         // YYYY-MM-DD
  test_type: TestEventType;
  raw_data: Record<string, unknown>;
};

export type DailyInputPayload = {
  internal_load?: InternalLoadInput | null;
  external_load?: ExternalLoadInput | null;
  whoop?: WhoopInput | null;
  wellness_self_report?: WellnessSelfReportInput | null;
  // 당일 flag signals (persisted for history 조립 시 사용)
  injury_reported?: boolean;
  nordic_imbalance_pct?: number | null;
  is_test_day?: boolean;
};

export type DailyRecord = DailyInputPayload & {
  player_id: string;
  date: string;
  // 저장 시 자동 계산되는 derived 값
  srpe_au: number | null;
  whoop_day_strain_load: number | null;
  wellness_score: number | null;
};

// 선수의 최신 피지컬 테스트 통계 (TFI 산출용). 호출 측에서 baseline mean/sd 을 미리 계산해 넘길 수도,
// store 가 raw test history 에서 산출할 수도 있음. MVP 는 store 가 "latest_value" 만 뽑아주고
// baseline mean/sd 은 호출 측이 설정하는 혼합 형태.
export type LatestTestSnapshot = {
  test_type: TestFitnessComponent["test_type"];
  latest_value: number;
  measured_at: string;  // YYYY-MM-DD
};

export interface PlayerDataStore {
  // Config
  getPlayerConfig(playerId: string): PlayerConfig | null;
  upsertPlayerConfig(playerId: string, cfg: PlayerConfig): void;

  // Daily I/O
  upsertDailyInput(playerId: string, date: string, input: DailyInputPayload): void;
  getDailyInput(playerId: string, date: string): DailyRecord | null;

  // Daily reports
  upsertDailyReport(playerId: string, date: string, report: FullReportResult): void;
  getDailyReport(playerId: string, date: string): FullReportResult | null;

  // 시계열 조회 (end_date 포함 과거 N일, 배열 마지막 = end_date)
  getHistorySeries(playerId: string, endDate: string, days: number): HistorySeries;
  getFlagSignals(playerId: string, endDate: string, days: number): FullReportFlagSignals;

  // 테스트 이벤트
  recordTestEvent(event: TestEvent): void;
  listTestEvents(playerId: string, afterDate?: string): TestEvent[];
  hasRecentTestWithin30d(playerId: string, endDate: string): boolean;
  getLatestTestSnapshots(playerId: string, endDate: string): LatestTestSnapshot[];

  // 선수 데이터 축적 일수 (first daily input ~ endDate)
  getDaysAccumulated(playerId: string, endDate: string): number;

  // RHR baseline (직전 N일 평균). 없으면 null.
  getRestingHrBaseline(playerId: string, endDate: string, windowDays?: number): number | null;
}
