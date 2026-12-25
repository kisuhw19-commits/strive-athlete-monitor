// runDailyPipeline — PlayerDataStore + 당일 입력 → FullReportResult 저장까지 한 번에.
// 코치 UI/API 가 매일 선수별로 이 함수 한 번만 호출하면 분석·플래그·처방이 전부 자동.

import { computeFullDailyReport } from "../full-report.js";
import type {
  InjuryState,
  FullReportInput,
  FullReportResult,
  TestFitnessComponent,
} from "../types.js";
import type {
  DailyInputPayload,
  PlayerDataStore,
} from "./port.js";

export type TestFitnessBaseline = {
  // 호출 측(또는 별도 서비스)이 선수 개인의 baseline mean/sd 을 사전 계산해 제공.
  // store 는 latest_value 만 추적. mean/sd 은 과거 테스트 통계 또는 팀 평균.
  test_type: TestFitnessComponent["test_type"];
  baseline_mean: number;
  baseline_sd: number;
  direction: TestFitnessComponent["direction"];
  weight?: number;
};

export type RunDailyPipelineOptions = {
  history_days?: number;      // 기본 28
  test_baselines?: ReadonlyArray<TestFitnessBaseline>;
  rhr_baseline_window_days?: number;  // 기본 14
  trimp_input?: FullReportInput["trimp_input"];
  flag_thresholds?: FullReportInput["flag_thresholds"];
  injury_since?: string | null; // 분류 전인 이전 통증의 신고일
  injury_state?: InjuryState | null; // 지켜보기·부상 단계
};

export function runDailyPipeline(
  store: PlayerDataStore,
  playerId: string,
  date: string,
  input: DailyInputPayload,
  options: RunDailyPipelineOptions = {},
): FullReportResult {
  // 1) 당일 입력 저장 (derived 자동 계산)
  store.upsertDailyInput(playerId, date, input);

  // 2) 선수 config · 컨텍스트 조회
  const player_config = store.getPlayerConfig(playerId) ?? {};
  const days_accumulated = store.getDaysAccumulated(playerId, date);
  const has_recent_test_within_30d = store.hasRecentTestWithin30d(playerId, date);

  // 3) 과거 시계열 pull
  const historyDays = options.history_days ?? 28;
  const history = store.getHistorySeries(playerId, date, historyDays);
  const flagSignalsBase = store.getFlagSignals(playerId, date, historyDays);
  const rhr_baseline = store.getRestingHrBaseline(
    playerId,
    date,
    options.rhr_baseline_window_days ?? 14,
  );

  // 4) Test fitness components 조립 (baseline + latest)
  let test_fitness_components: TestFitnessComponent[] | undefined;
  if (options.test_baselines && options.test_baselines.length > 0) {
    const snaps = store.getLatestTestSnapshots(playerId, date);
    const byType = new Map(snaps.map((s) => [s.test_type, s]));
    test_fitness_components = options.test_baselines
      .filter((b) => byType.has(b.test_type))
      .map((b) => ({
        test_type: b.test_type,
        baseline_mean: b.baseline_mean,
        baseline_sd: b.baseline_sd,
        latest_value: byType.get(b.test_type)!.latest_value,
        direction: b.direction,
        ...(b.weight != null ? { weight: b.weight } : {}),
      }));
  }

  // 5) computeFullDailyReport 입력 조립
  const reportInput: FullReportInput = {
    player_id: playerId,
    date,
    player_config,
    external_load: input.external_load ?? null,
    whoop: input.whoop ?? null,
    internal_load: input.internal_load ?? null,
    wellness_self_report: input.wellness_self_report ?? null,
    has_recent_test_within_30d,
    days_accumulated,
    history,
    test_fitness_components,
    trimp_input: options.trimp_input ?? null,
    flag_signals: {
      ...flagSignalsBase,
      resting_hr_baseline: rhr_baseline,
      injury_since: options.injury_since ?? null,
      injury_state: options.injury_state ?? null,
    },
    flag_thresholds: options.flag_thresholds,
  };

  // 6) 실행 + 저장
  const result = computeFullDailyReport(reportInput);
  store.upsertDailyReport(playerId, date, result);
  return result;
}
