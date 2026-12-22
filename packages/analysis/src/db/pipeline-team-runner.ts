// TeamPipelineRunner — 팀(또는 전체) 선수의 하루 분석을 일괄 실행해 daily_reports 에 저장.
//
// 원칙:
//   - daily_inputs(선수 입력 원본)에는 절대 쓰지 않는다. 읽기만 하고 결과 리포트만 저장한다.
//     (예전 구현은 원본을 다시 저장하면서 injury_reported 를 false 로 덮어썼다.)
//   - 원본은 raw-input-normalizer 로 표준 입력으로 바꾼 뒤, 메모리에서 기존 공식을 그대로 돌린다.
//   - 분석할 데이터가 부족한 날(T0)은 리포트를 저장하지 않는다. "휴식" 처방으로 오해되기 때문.
//
// 사용:
//   const runner = new TeamPipelineRunner(new SupabasePlayerDataStore({ ...serviceKey }));
//   await runner.runForDate("mu16", "2026-12-22");           // 한 팀
//   await runner.runForDate(null, "2026-12-22");             // 전체 선수
//   await runner.runForDate(null, "2026-12-22", { dryRun: true }); // 계산만, 저장 안 함

import type { FullReportResult, PlayerConfig } from "../types.js";
import { shiftDate } from "./date-util.js";
import { InMemoryPlayerDataStore } from "./in-memory.js";
import { runDailyPipeline, type RunDailyPipelineOptions } from "./pipeline.js";
import {
  normalizeDailyInput,
  pickWearableSource,
  type RawDailyInputRow,
  type StoredReportRow,
} from "./raw-input-normalizer.js";

export type TeamPipelineRunOptions = RunDailyPipelineOptions & {
  skipMissingInput?: boolean; // 기본 true — daily_input 없으면 skip
  dryRun?: boolean; // true 면 리포트를 저장하지 않음
};

export type PlayerRunResult =
  | { player_id: string; status: "ok"; tier: string; prescription: string }
  | { player_id: string; status: "skipped"; reason: "no_input" | "insufficient_data" }
  | { player_id: string; status: "failed"; error: string };

export type TeamPipelineSummary = {
  team_id: string | null;
  date: string;
  total_players: number;
  succeeded: number;
  skipped: number;
  failed: number;
  results: PlayerRunResult[];
};

export interface TeamPipelineStore {
  listPlayersInTeam(teamId: string | null): Promise<string[]>;
  getPlayerConfig(playerId: string): Promise<PlayerConfig | null>;
  listRawDailyInputs(playerId: string, from: string, to: string): Promise<RawDailyInputRow[]>;
  listStoredReports(playerId: string, from: string, to: string): Promise<StoredReportRow[]>;
  hasRecentTestWithin30d(playerId: string, endDate: string): Promise<boolean>;
  getDaysAccumulated(playerId: string, endDate: string): Promise<number>;
  upsertDailyReport(playerId: string, date: string, report: FullReportResult): Promise<void>;
}

// 메모리 저장소에는 최근 28일만 싣기 때문에, 전체 기간이 필요한 두 값은 DB 결과를 쓴다.
class WindowedStore extends InMemoryPlayerDataStore {
  constructor(
    private readonly recentTest: boolean,
    private readonly accumulated: number,
  ) {
    super();
  }
  override hasRecentTestWithin30d(): boolean {
    return this.recentTest;
  }
  override getDaysAccumulated(): number {
    return this.accumulated;
  }
}

export class TeamPipelineRunner {
  constructor(private readonly store: TeamPipelineStore) {}

  async runForDate(
    teamId: string | null,
    date: string,
    options: TeamPipelineRunOptions = {},
  ): Promise<TeamPipelineSummary> {
    const playerIds = await this.store.listPlayersInTeam(teamId);
    const results: PlayerRunResult[] = [];
    for (const playerId of playerIds) {
      try {
        results.push(await this.runPlayer(playerId, date, options));
      } catch (err) {
        results.push({
          player_id: playerId,
          status: "failed",
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return {
      team_id: teamId,
      date,
      total_players: playerIds.length,
      succeeded: results.filter((r) => r.status === "ok").length,
      skipped: results.filter((r) => r.status === "skipped").length,
      failed: results.filter((r) => r.status === "failed").length,
      results,
    };
  }

  private async runPlayer(
    playerId: string,
    date: string,
    options: TeamPipelineRunOptions,
  ): Promise<PlayerRunResult> {
    const { skipMissingInput = true, dryRun = false, ...pipelineOptions } = options;
    const from = shiftDate(date, -((pipelineOptions.history_days ?? 28) - 1));
    const rows = await this.store.listRawDailyInputs(playerId, from, date);
    const today = rows.find((r) => r.date === date);
    if (today == null) {
      if (skipMissingInput) {
        return { player_id: playerId, status: "skipped", reason: "no_input" };
      }
      throw new Error("no daily_input for date");
    }

    const [config, reports, recentTest, accumulated] = await Promise.all([
      this.store.getPlayerConfig(playerId),
      this.store.listStoredReports(playerId, from, shiftDate(date, -1)),
      this.store.hasRecentTestWithin30d(playerId, date),
      this.store.getDaysAccumulated(playerId, date),
    ]);

    const source = pickWearableSource(rows, config?.wearable_source);
    const mem = new WindowedStore(recentTest, accumulated);
    mem.upsertPlayerConfig(playerId, config ?? {});
    for (const r of rows) mem.upsertDailyInput(playerId, r.date, normalizeDailyInput(r, source));
    for (const r of reports) mem.upsertDailyReport(playerId, r.date, r.report);

    const report = runDailyPipeline(
      mem,
      playerId,
      date,
      normalizeDailyInput(today, source),
      pipelineOptions,
    );
    if (report.tier === "T0") {
      return { player_id: playerId, status: "skipped", reason: "insufficient_data" };
    }
    if (!dryRun) await this.store.upsertDailyReport(playerId, date, report);
    return {
      player_id: playerId,
      status: "ok",
      tier: report.tier,
      prescription: report.prescription.state,
    };
  }
}
