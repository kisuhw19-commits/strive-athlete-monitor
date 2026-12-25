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

import type { FullReportResult, HistorySeries, InjuryState, PlayerConfig, RehabStage } from "../types.js";
import { restDaysFromSchedule, type ScheduleEntry } from "../acwr-series.js";
import { diffDays, shiftDate, windowDates } from "./date-util.js";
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

// 통증 신고는 분류할 때까지, 부상은 "전부 참가" 까지 유지된다 (§5.5 D-06, D-09). kind 이후 항목은 옛 DB 함수에는 없다
export type InjuryStatus = { open: boolean; since: string | null; cleared_on: string | null; kind?: InjuryState["kind"]; stage?: RehabStage | null; areas?: string[]; pending?: boolean };

export interface TeamPipelineStore {
  listPlayersInTeam(teamId: string | null): Promise<string[]>;
  getPlayerConfig(playerId: string): Promise<PlayerConfig | null>;
  listRawDailyInputs(playerId: string, from: string, to: string): Promise<RawDailyInputRow[]>;
  listStoredReports(playerId: string, from: string, to: string): Promise<StoredReportRow[]>;
  hasRecentTestWithin30d(playerId: string, endDate: string): Promise<boolean>;
  getDaysAccumulated(playerId: string, endDate: string): Promise<number>;
  listSchedule?(playerId: string, from: string, to: string): Promise<ScheduleEntry[]>;
  getInjuryStatus?(playerId: string, date: string): Promise<InjuryStatus | null>;
  upsertDailyReport(playerId: string, date: string, report: FullReportResult): Promise<void>;
}

// 복귀 확인 이전의 부상 때문에 "7일 중 danger 3일"(D-02) 이 계속 걸리지 않게 부상 플래그를 뺀다
function withoutInjury(report: FullReportResult): FullReportResult {
  const agg = report.aggregated_flags;
  return {
    ...report,
    aggregated_flags: { ...agg, flag_details: agg.flag_details.filter((f) => f.type !== "injury_reported") },
  };
}

// 메모리 저장소에는 최근 기간만 싣기 때문에, 전체 기간이 필요한 두 값은 DB 결과를 쓴다.
class WindowedStore extends InMemoryPlayerDataStore {
  constructor(
    private readonly recentTest: boolean,
    private readonly accumulated: number,
    private readonly loadStart: string | null, // 부하 기록이 시작된 날 (null = 자르지 않음)
    private readonly schedule: ReadonlyArray<ScheduleEntry>,
  ) {
    super();
  }
  // B-02 의 d(축적 일수) 를 지키기 위해, 기록 시작 전 날짜는 "부하 0" 이 아니라 아예 제외한다.
  // 제외하지 않으면 기록 1~2주차 선수의 ACWR 이 부풀어 "danger → 회복" 으로 잘못 나온다.
  override getHistorySeries(playerId: string, endDate: string, days: number): HistorySeries {
    const h = { ...super.getHistorySeries(playerId, endDate, days), acwr_history: this.acwrHistory(playerId, endDate, days * 2) };
    if (this.loadStart == null) return h;
    const n = Math.min(days, Math.max(0, diffDays(endDate, this.loadStart) + 1));
    const tail = <T>(a: ReadonlyArray<T>): T[] => a.slice(a.length - n);
    return {
      ...h, // HRV 는 자체 유효일수 규칙(D-03)이 있어 그대로 둔다
      internal_duration_min: tail(h.internal_duration_min),
      srpe_au: tail(h.srpe_au),
      gps_acd_load: tail(h.gps_acd_load ?? []),
      gps_hsr_sprint: tail(h.gps_hsr_sprint ?? []),
      gps_total_distance: tail(h.gps_total_distance ?? []),
      whoop_day_strain_load: tail(h.whoop_day_strain_load ?? []),
    };
  }
  // ACWR 은 지표별 기록 시작일을 찾아야 해서 분석 창의 두 배를 넘긴다 (§5.5 D-08)
  private acwrHistory(playerId: string, endDate: string, days: number): NonNullable<HistorySeries["acwr_history"]> {
    const h = super.getHistorySeries(playerId, endDate, days);
    const dates = windowDates(endDate, days);
    // 일정이 비어 있어도 RPE·GPS 가 있으면 훈련한 날이다
    const rest = restDaysFromSchedule(this.schedule, dates).map((r, i) => {
      const d = this.getDailyInput(playerId, dates[i]!);
      return r && d?.internal_load == null && d?.external_load == null;
    });
    return {
      srpe_au: h.srpe_au,
      gps_total_distance: h.gps_total_distance ?? [],
      gps_hsr_sprint: h.gps_hsr_sprint ?? [],
      gps_acd_load: h.gps_acd_load ?? [],
      whoop_day_strain_load: h.whoop_day_strain_load ?? [],
      rest_days: rest,
    };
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
    const days = pipelineOptions.history_days ?? 28;
    const from = shiftDate(date, -(days - 1));
    // 분석 창의 두 배를 읽어, 창 이전에도 부하 기록이 있었는지 확인한다.
    const lookback = shiftDate(date, -(days * 2 - 1));
    const rows = await this.store.listRawDailyInputs(playerId, lookback, date);
    const today = rows.find((r) => r.date === date);
    if (today == null) {
      if (skipMissingInput) {
        return { player_id: playerId, status: "skipped", reason: "no_input" };
      }
      throw new Error("no daily_input for date");
    }

    const [config, reports, recentTest, accumulated, injury, schedule] = await Promise.all([
      this.store.getPlayerConfig(playerId),
      this.store.listStoredReports(playerId, from, shiftDate(date, -1)),
      this.store.hasRecentTestWithin30d(playerId, date),
      this.store.getDaysAccumulated(playerId, date),
      this.store.getInjuryStatus?.(playerId, date) ?? null,
      // 주(월~일) 단위로 판단하므로 앞뒤로 한 주씩 더 읽는다
      this.store.listSchedule?.(playerId, shiftDate(lookback, -6), shiftDate(date, 6)) ?? [],
    ]);
    const clearedOn = injury?.cleared_on ?? null;

    const source = pickWearableSource(rows, date);
    const normalized = rows.map((r) => ({ date: r.date, input: normalizeDailyInput(r, source) }));
    const firstLoad = normalized
      .filter(({ input: i }) => i.internal_load != null || i.external_load != null || i.whoop?.day_strain != null)
      .map((r) => r.date)
      .sort()[0];
    const loadStart = firstLoad != null && firstLoad < from ? null : (firstLoad ?? date);
    const mem = new WindowedStore(recentTest, accumulated, loadStart, schedule);
    mem.upsertPlayerConfig(playerId, config ?? {});
    for (const r of normalized) {
      const cleared = clearedOn != null && r.date <= clearedOn;
      mem.upsertDailyInput(playerId, r.date, cleared ? { ...r.input, injury_reported: false } : r.input);
    }
    for (const r of reports) {
      const cleared = clearedOn != null && r.date <= clearedOn;
      mem.upsertDailyReport(playerId, r.date, cleared ? withoutInjury(r.report) : r.report);
    }

    const todayInput = normalizeDailyInput(today, source);
    // 유지 중이면 오늘 신고가 없어도 부상. 오늘 신고했더라도 이미 분류했으면 부상 아님.
    // 새 DB 함수(kind 있음)는 오늘 신고까지 계산해 돌려주므로 그대로 따른다. 규칙 도입 전 날짜는 신고 그대로
    const byServer = injury?.kind !== undefined && date >= "2026-12-23";
    if (injury != null) {
      todayInput.injury_reported = injury.open || (!byServer && todayInput.injury_reported === true && clearedOn !== date);
    }
    const injuryState: InjuryState | null = injury?.kind != null
      ? { kind: injury.kind, stage: injury.stage ?? null, areas: injury.areas ?? [], pending: injury.pending === true } : null;
    const injurySince = injury?.open === true && injury.since != null && injury.since < date ? injury.since : null;

    const report = runDailyPipeline(
      mem,
      playerId,
      date,
      todayInput,
      { ...pipelineOptions, injury_since: injurySince, injury_state: injuryState },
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
