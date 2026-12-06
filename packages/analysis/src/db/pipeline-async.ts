// runDailyPipelineAsync — AsyncPlayerDataStore 기반 pipeline.
// runDailyPipeline(sync) 과 동일 로직 + 모든 저장소 호출을 await.
// 네트워크 왕복을 줄이기 위해 독립적인 조회는 Promise.all 로 병렬화.

import { computeFullDailyReport } from "../full-report.js";
import type {
  FullReportInput,
  FullReportResult,
  TestFitnessComponent,
} from "../types.js";
import type { AsyncPlayerDataStore } from "./async-port.js";
import type { DailyInputPayload } from "./port.js";
import type { RunDailyPipelineOptions } from "./pipeline.js";

export async function runDailyPipelineAsync(
  store: AsyncPlayerDataStore,
  playerId: string,
  date: string,
  input: DailyInputPayload,
  options: RunDailyPipelineOptions = {},
): Promise<FullReportResult> {
  // 1) 당일 입력 저장 (derived 자동 계산 — bkend 쪽 또는 wrapper 책임)
  await store.upsertDailyInput(playerId, date, input);

  // 2) 독립 조회는 병렬 (네트워크 왕복 N → 1)
  const historyDays = options.history_days ?? 28;
  const rhrWindow = options.rhr_baseline_window_days ?? 14;

  const [
    player_config,
    days_accumulated,
    has_recent_test_within_30d,
    history,
    flagSignalsBase,
    rhr_baseline,
    snaps,
  ] = await Promise.all([
    store.getPlayerConfig(playerId),
    store.getDaysAccumulated(playerId, date),
    store.hasRecentTestWithin30d(playerId, date),
    store.getHistorySeries(playerId, date, historyDays),
    store.getFlagSignals(playerId, date, historyDays),
    store.getRestingHrBaseline(playerId, date, rhrWindow),
    options.test_baselines && options.test_baselines.length > 0
      ? store.getLatestTestSnapshots(playerId, date)
      : Promise.resolve([] as never[]),
  ]);

  // 3) Test fitness components 조립
  let test_fitness_components: TestFitnessComponent[] | undefined;
  if (options.test_baselines && options.test_baselines.length > 0) {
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

  // 4) computeFullDailyReport 입력 조립
  const reportInput: FullReportInput = {
    player_id: playerId,
    date,
    player_config: player_config ?? {},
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
    },
    flag_thresholds: options.flag_thresholds,
  };

  // 5) 실행 + 저장
  const result = computeFullDailyReport(reportInput);
  await store.upsertDailyReport(playerId, date, result);
  return result;
}
