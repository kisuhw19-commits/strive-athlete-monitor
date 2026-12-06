// AsyncPlayerDataStore — PlayerDataStore 의 비동기 variant.
// bkend.ai 등 실제 네트워크 기반 저장소를 위한 Promise 포트.
//
// 설계 결정:
//   - sync PlayerDataStore 는 그대로 유지 (인메모리·단위 테스트에서 간결성 우선)
//   - async 호출이 필요한 실 DB 어댑터는 이 포트를 구현
//   - `toAsyncStore()` 헬퍼로 sync 구현을 async 로 어댑트 (테스트/모킹 용)
//   - 향후 computeFullDailyReport 가 async 변형을 호출하려면 별도 `runDailyPipelineAsync` 추가

import type {
  FullReportFlagSignals,
  FullReportResult,
  HistorySeries,
  PlayerConfig,
} from "../types.js";
import type {
  DailyInputPayload,
  DailyRecord,
  LatestTestSnapshot,
  PlayerDataStore,
  TestEvent,
} from "./port.js";

export interface AsyncPlayerDataStore {
  getPlayerConfig(playerId: string): Promise<PlayerConfig | null>;
  upsertPlayerConfig(playerId: string, cfg: PlayerConfig): Promise<void>;

  upsertDailyInput(
    playerId: string,
    date: string,
    input: DailyInputPayload,
  ): Promise<void>;
  getDailyInput(playerId: string, date: string): Promise<DailyRecord | null>;

  upsertDailyReport(
    playerId: string,
    date: string,
    report: FullReportResult,
  ): Promise<void>;
  getDailyReport(
    playerId: string,
    date: string,
  ): Promise<FullReportResult | null>;

  getHistorySeries(
    playerId: string,
    endDate: string,
    days: number,
  ): Promise<HistorySeries>;
  getFlagSignals(
    playerId: string,
    endDate: string,
    days: number,
  ): Promise<FullReportFlagSignals>;

  recordTestEvent(event: TestEvent): Promise<void>;
  listTestEvents(playerId: string, afterDate?: string): Promise<TestEvent[]>;
  hasRecentTestWithin30d(
    playerId: string,
    endDate: string,
  ): Promise<boolean>;
  getLatestTestSnapshots(
    playerId: string,
    endDate: string,
  ): Promise<LatestTestSnapshot[]>;

  getDaysAccumulated(playerId: string, endDate: string): Promise<number>;
  getRestingHrBaseline(
    playerId: string,
    endDate: string,
    windowDays?: number,
  ): Promise<number | null>;
}

// sync 구현을 async 포트로 어댑트 (테스트·모킹용).
// 실제로는 Promise.resolve 로 래핑만 하므로 성능 영향 없음.
export function toAsyncStore(store: PlayerDataStore): AsyncPlayerDataStore {
  return {
    getPlayerConfig: async (id) => store.getPlayerConfig(id),
    upsertPlayerConfig: async (id, cfg) => store.upsertPlayerConfig(id, cfg),
    upsertDailyInput: async (id, date, input) =>
      store.upsertDailyInput(id, date, input),
    getDailyInput: async (id, date) => store.getDailyInput(id, date),
    upsertDailyReport: async (id, date, report) =>
      store.upsertDailyReport(id, date, report),
    getDailyReport: async (id, date) => store.getDailyReport(id, date),
    getHistorySeries: async (id, end, days) =>
      store.getHistorySeries(id, end, days),
    getFlagSignals: async (id, end, days) =>
      store.getFlagSignals(id, end, days),
    recordTestEvent: async (e) => store.recordTestEvent(e),
    listTestEvents: async (id, after) => store.listTestEvents(id, after),
    hasRecentTestWithin30d: async (id, end) =>
      store.hasRecentTestWithin30d(id, end),
    getLatestTestSnapshots: async (id, end) =>
      store.getLatestTestSnapshots(id, end),
    getDaysAccumulated: async (id, end) => store.getDaysAccumulated(id, end),
    getRestingHrBaseline: async (id, end, window) =>
      store.getRestingHrBaseline(id, end, window),
  };
}
