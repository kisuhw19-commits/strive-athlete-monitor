// Team batch pipeline runner — 팀 전원에 대해 runDailyPipelineAsync 돌려
// daily_reports 테이블에 결과 저장.
//
// 사용 예:
//   const runner = new TeamPipelineRunner(store);
//   const summary = await runner.runForDate('fc-strive', '2026-11-25');
//   // → { team_id, date, total_players, succeeded, skipped, failed, results }
//
// CLI: packages/analysis/scripts/run-pipeline.ts

import { runDailyPipelineAsync } from "./pipeline-async.js";
import type { AsyncPlayerDataStore } from "./async-port.js";
import type { DailyInputPayload } from "./port.js";
import type { RunDailyPipelineOptions } from "./pipeline.js";
import type { FullReportResult } from "../types.js";

export type TeamPipelineRunOptions = RunDailyPipelineOptions & {
  // daily_inputs 가 없는 선수는 skip 할지 (기본 true — 없는 선수는 조용히 넘김)
  skipMissingInput?: boolean;
};

export type PlayerRunResult =
  | { player_id: string; status: "ok"; tier: string; prescription: string }
  | { player_id: string; status: "skipped"; reason: "no_input" }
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

export type TeamStoreCapable = AsyncPlayerDataStore & {
  listPlayersInTeam?(teamId: string | null): Promise<string[]>;
};

export class TeamPipelineRunner {
  constructor(private readonly store: TeamStoreCapable) {}

  async runForDate(
    teamId: string | null,
    date: string,
    options: TeamPipelineRunOptions = {},
  ): Promise<TeamPipelineSummary> {
    const playerIds = await this.listPlayers(teamId);
    const skipMissing = options.skipMissingInput ?? true;

    const results: PlayerRunResult[] = [];
    for (const playerId of playerIds) {
      try {
        const existing = await this.store.getDailyInput(playerId, date);
        if (!existing) {
          if (skipMissing) {
            results.push({ player_id: playerId, status: "skipped", reason: "no_input" });
            continue;
          }
          results.push({
            player_id: playerId,
            status: "failed",
            error: "no daily_input for date",
          });
          continue;
        }
        const payload = extractPayload(existing);
        const report: FullReportResult = await runDailyPipelineAsync(
          this.store,
          playerId,
          date,
          payload,
          options,
        );
        results.push({
          player_id: playerId,
          status: "ok",
          tier: report.tier,
          prescription: report.prescription?.state ?? "unknown",
        });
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

  private async listPlayers(teamId: string | null): Promise<string[]> {
    if (this.store.listPlayersInTeam) {
      return this.store.listPlayersInTeam(teamId);
    }
    throw new Error(
      "store.listPlayersInTeam not implemented — SupabasePlayerDataStore 쓰세요",
    );
  }
}

/**
 * DailyRecord (저장된 row) 에서 pipeline 이 기대하는 DailyInputPayload 추출.
 * SupabasePlayerDataStore.getDailyInput 은 player_id/date + payload 를 스프레드해서 반환.
 */
function extractPayload(record: Record<string, unknown>): DailyInputPayload {
  // record 가 payload 를 스프레드했으므로 메타 필드 제거
  const {
    player_id: _p,
    date: _d,
    srpe_au: _s,
    whoop_day_strain_load: _w,
    wellness_score: _ws,
    ...rest
  } = record as Record<string, unknown>;
  return rest as DailyInputPayload;
}
