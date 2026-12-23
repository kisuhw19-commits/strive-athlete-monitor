// SupabasePlayerDataStore — Supabase (PostgREST) 기반 AsyncPlayerDataStore 어댑터.
//
// 설계:
//   - 단순 CRUD 는 PostgREST (/rest/v1/<table>) 직접 호출
//   - 집계·복잡 쿼리 (history series, flag signals) 는 Postgres RPC 함수로 위임
//   - 환경변수:
//       SUPABASE_URL           프로젝트 URL (https://xxx.supabase.co)
//       SUPABASE_ANON_KEY       public anon key
//       SUPABASE_SERVICE_KEY?   서버사이드 (RLS bypass) — 선택, 서비스 역할 전용
//
// 테이블 (supabase/schema.sql 참조):
//   player_configs(player_id PK, periodization_model, wearable_source, default_tier_cap, days_accumulated_hint)
//   daily_inputs(player_id, date, payload jsonb, srpe_au generated, whoop_day_strain_load generated, wellness_score generated, injury_reported bool, nordic_imbalance_pct, is_test_day, submitted_at)
//   daily_reports(player_id, date, report jsonb, danger_severity bool generated, hrv_vs_baseline_delta generated, hrv_swc generated)
//   test_events(id uuid PK, player_id, date, test_type, raw_data jsonb)
//
// RPC 함수 (supabase/rpc.sql):
//   get_history_series(player_id, end_date, days) → jsonb
//   get_flag_signals(player_id, end_date, days) → jsonb
//   has_recent_test_within_30d(player_id, end_date) → bool
//   get_latest_test_snapshots(player_id, end_date) → jsonb[]
//   get_days_accumulated(player_id, end_date) → int
//   get_resting_hr_baseline(player_id, end_date, window_days) → numeric

import type {
  FullReportFlagSignals,
  FullReportResult,
  HistorySeries,
  PlayerConfig,
} from "../types.js";
import type { AsyncPlayerDataStore } from "./async-port.js";
import type {
  DailyInputPayload,
  DailyRecord,
  LatestTestSnapshot,
  TestEvent,
} from "./port.js";
import type { ScheduleEntry } from "../acwr-series.js";
import type { InjuryStatus } from "./pipeline-team-runner.js";
import type { FetchLike } from "./bkend-adapter.js";
import type { RawDailyInputRow, StoredReportRow } from "./raw-input-normalizer.js";

export type SupabaseConfig = {
  url: string;              // https://<ref>.supabase.co
  anonKey: string;          // public anon key
  serviceKey?: string;      // 서버사이드 (RLS bypass) — 기본 anon 사용
  jwt?: string;             // 사용자 JWT — RLS 정책에 쓰임 (코치/선수 로그인 후)
  fetchImpl?: FetchLike;
};

export function supabaseConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): SupabaseConfig {
  const url = env.SUPABASE_URL;
  const anonKey = env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error(
      "supabaseConfigFromEnv: SUPABASE_URL / SUPABASE_ANON_KEY 환경변수 필요 (SUPABASE_SERVICE_KEY 는 선택)",
    );
  }
  return {
    // Secrets 에 ".../rest/v1" 까지 들어 있어도 base URL 로 복원 (다른 workflow 와 같은 규칙)
    url: url.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "").replace(/\/+$/, ""),
    anonKey,
    serviceKey: env.SUPABASE_SERVICE_KEY ?? undefined,
  };
}

export class SupabasePlayerDataStore implements AsyncPlayerDataStore {
  private readonly fetchImpl: FetchLike;

  constructor(private readonly config: SupabaseConfig) {
    this.fetchImpl =
      config.fetchImpl ??
      ((input, init) => fetch(input, init as RequestInit) as Promise<Response>);
  }

  private authHeaders(): Record<string, string> {
    const key = this.config.serviceKey ?? this.config.anonKey;
    const bearer = this.config.jwt ?? key;
    return {
      apikey: key,
      Authorization: `Bearer ${bearer}`,
      "Content-Type": "application/json",
    };
  }

  private async request<T>(
    path: string,
    options: {
      method?: string;
      body?: unknown;
      query?: Record<string, string | number | undefined>;
      headers?: Record<string, string>;
    } = {},
  ): Promise<T | null> {
    const method = options.method ?? "GET";
    const url = new URL(path.replace(/^\//, ""), this.baseUrl());
    if (options.query) {
      for (const [k, v] of Object.entries(options.query)) {
        if (v == null) continue;
        url.searchParams.set(k, String(v));
      }
    }
    const resp = await this.fetchImpl(url.toString(), {
      method,
      headers: { ...this.authHeaders(), ...options.headers },
      ...(options.body != null ? { body: JSON.stringify(options.body) } : {}),
    });
    if (resp.status === 404) return null;
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      throw new Error(
        `supabase ${method} ${path} → ${resp.status}: ${txt || resp.statusText}`,
      );
    }
    if (resp.status === 204) return null;
    const text = await resp.text();
    if (text === "") return null;
    return JSON.parse(text) as T;
  }

  private baseUrl(): string {
    return this.config.url.endsWith("/")
      ? this.config.url
      : `${this.config.url}/`;
  }

  // PostgREST 단일행 helper — .single() 효과
  private async requestSingle<T>(
    path: string,
    options: Parameters<typeof this.request>[1] = {},
  ): Promise<T | null> {
    const rows = await this.request<T[]>(path, {
      ...options,
      headers: {
        Accept: "application/vnd.pgrst.object+json",
        ...(options.headers ?? {}),
      },
    });
    if (rows == null) return null;
    if (Array.isArray(rows)) return rows[0] ?? null;
    return rows as unknown as T;
  }

  // ── Config ──
  async getPlayerConfig(playerId: string): Promise<PlayerConfig | null> {
    const row = await this.request<Array<{ config: PlayerConfig }>>(
      `/rest/v1/player_configs`,
      {
        query: {
          player_id: `eq.${playerId}`,
          select: "config",
          limit: 1,
        },
      },
    );
    return row && row.length > 0 ? (row[0]!.config ?? null) : null;
  }

  async upsertPlayerConfig(
    playerId: string,
    cfg: PlayerConfig,
  ): Promise<void> {
    await this.request<void>(`/rest/v1/player_configs`, {
      method: "POST",
      body: { player_id: playerId, config: cfg },
      headers: {
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
    });
  }

  // ── Daily I/O ──
  async upsertDailyInput(
    playerId: string,
    date: string,
    input: DailyInputPayload,
  ): Promise<void> {
    // daily_inputs 는 raw payload 를 jsonb 로 저장. Generated columns (srpe_au 등) 는 Postgres 트리거/generated 로 계산.
    // 또는 아래 derived 를 호출 측에서 계산해 함께 저장 (지금은 trigger 가정, 미리 계산 X).
    await this.request<void>(`/rest/v1/daily_inputs`, {
      method: "POST",
      body: {
        player_id: playerId,
        date,
        payload: input,
        injury_reported: input.injury_reported ?? false,
        nordic_imbalance_pct: input.nordic_imbalance_pct ?? null,
        is_test_day: input.is_test_day ?? false,
      },
      headers: {
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
    });
  }

  async getDailyInput(
    playerId: string,
    date: string,
  ): Promise<DailyRecord | null> {
    const row = await this.request<Array<{ payload: DailyInputPayload; srpe_au: number | null; whoop_day_strain_load: number | null; wellness_score: number | null }>>(
      `/rest/v1/daily_inputs`,
      {
        query: {
          player_id: `eq.${playerId}`,
          date: `eq.${date}`,
          select: "payload,srpe_au,whoop_day_strain_load,wellness_score",
          limit: 1,
        },
      },
    );
    if (row == null || row.length === 0) return null;
    const r = row[0]!;
    return {
      player_id: playerId,
      date,
      ...r.payload,
      srpe_au: r.srpe_au,
      whoop_day_strain_load: r.whoop_day_strain_load,
      wellness_score: r.wellness_score,
    } as DailyRecord;
  }

  // ── Daily Reports ──
  async upsertDailyReport(
    playerId: string,
    date: string,
    report: FullReportResult,
  ): Promise<void> {
    await this.request<void>(`/rest/v1/daily_reports`, {
      method: "POST",
      body: { player_id: playerId, date, report },
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    });
  }

  async getDailyReport(
    playerId: string,
    date: string,
  ): Promise<FullReportResult | null> {
    const row = await this.request<Array<{ report: FullReportResult }>>(
      `/rest/v1/daily_reports`,
      {
        query: {
          player_id: `eq.${playerId}`,
          date: `eq.${date}`,
          select: "report",
          limit: 1,
        },
      },
    );
    return row && row.length > 0 ? row[0]!.report : null;
  }

  // ── 팀 배치용 기간 조회 (읽기 전용) ──
  async listRawDailyInputs(
    playerId: string,
    from: string,
    to: string,
  ): Promise<RawDailyInputRow[]> {
    const rows = await this.request<RawDailyInputRow[]>(`/rest/v1/daily_inputs`, {
      query: {
        player_id: `eq.${playerId}`,
        and: `(date.gte.${from},date.lte.${to})`,
        select: "date,payload,injury_reported,nordic_imbalance_pct,is_test_day",
        order: "date.asc",
      },
    });
    return rows ?? [];
  }

  async listStoredReports(
    playerId: string,
    from: string,
    to: string,
  ): Promise<StoredReportRow[]> {
    const rows = await this.request<StoredReportRow[]>(`/rest/v1/daily_reports`, {
      query: {
        player_id: `eq.${playerId}`,
        and: `(date.gte.${from},date.lte.${to})`,
        select: "date,report",
        order: "date.asc",
      },
    });
    return rows ?? [];
  }

  // 팀 전체 일정 + 이 선수의 개인 일정. 다른 선수의 개인 일정은 빼고 읽는다
  async listSchedule(playerId: string, from: string, to: string): Promise<ScheduleEntry[]> {
    const teams = await this.request<Array<{ team_id: string | null }>>(`/rest/v1/players`, {
      query: { id: `eq.${playerId}`, select: "team_id", limit: 1 },
    });
    const teamId = teams?.[0]?.team_id;
    if (!teamId) return [];
    const quoted = `"${playerId.replace(/["\\]/g, "\\$&")}"`;
    const [plans, matches] = await Promise.all([
      this.request<Array<{ plan_date: string; session_type: string; player_id: string | null }>>(`/rest/v1/training_plan`, {
        query: {
          team_id: `eq.${teamId}`,
          or: `(player_id.is.null,player_id.eq.${quoted})`,
          and: `(plan_date.gte.${from},plan_date.lte.${to})`,
          select: "plan_date,session_type,player_id",
        },
      }),
      this.request<Array<{ match_date: string; owner_player_id: string | null }>>(`/rest/v1/match_schedule`, {
        query: {
          team_id: `eq.${teamId}`,
          or: `(owner_player_id.is.null,owner_player_id.eq.${quoted})`,
          and: `(match_date.gte.${from},match_date.lte.${to})`,
          select: "match_date,owner_player_id",
        },
      }),
    ]);
    return [
      ...(plans ?? []).map((p) => ({ date: p.plan_date, type: p.session_type, individual: p.player_id != null })),
      ...(matches ?? []).map((m) => ({ date: m.match_date, type: "match", individual: m.owner_player_id != null })),
    ];
  }

  // ── Series (RPC) ──
  async getHistorySeries(
    playerId: string,
    endDate: string,
    days: number,
  ): Promise<HistorySeries> {
    const result = await this.request<HistorySeries>(
      `/rest/v1/rpc/get_history_series`,
      {
        method: "POST",
        body: { p_player_id: playerId, p_end_date: endDate, p_days: days },
      },
    );
    if (result == null) {
      throw new Error(`history not found for ${playerId}`);
    }
    return result;
  }

  async getFlagSignals(
    playerId: string,
    endDate: string,
    days: number,
  ): Promise<FullReportFlagSignals> {
    const result = await this.request<FullReportFlagSignals>(
      `/rest/v1/rpc/get_flag_signals`,
      {
        method: "POST",
        body: { p_player_id: playerId, p_end_date: endDate, p_days: days },
      },
    );
    return result ?? {};
  }

  // ── Tests ──
  async recordTestEvent(event: TestEvent): Promise<void> {
    await this.request<void>(`/rest/v1/test_events`, {
      method: "POST",
      body: event,
      headers: { Prefer: "return=minimal" },
    });
  }

  async listTestEvents(
    playerId: string,
    afterDate?: string,
  ): Promise<TestEvent[]> {
    const query: Record<string, string> = {
      player_id: `eq.${playerId}`,
      select: "*",
      order: "date.desc",
    };
    if (afterDate) query.date = `gte.${afterDate}`;
    const result = await this.request<TestEvent[]>(`/rest/v1/test_events`, {
      query,
    });
    return result ?? [];
  }

  async hasRecentTestWithin30d(
    playerId: string,
    endDate: string,
  ): Promise<boolean> {
    const result = await this.request<boolean>(
      `/rest/v1/rpc/has_recent_test_within_30d`,
      {
        method: "POST",
        body: { p_player_id: playerId, p_end_date: endDate },
      },
    );
    return result ?? false;
  }

  async getLatestTestSnapshots(
    playerId: string,
    endDate: string,
  ): Promise<LatestTestSnapshot[]> {
    const result = await this.request<LatestTestSnapshot[]>(
      `/rest/v1/rpc/get_latest_test_snapshots`,
      {
        method: "POST",
        body: { p_player_id: playerId, p_end_date: endDate },
      },
    );
    return result ?? [];
  }

  // ── 부상 상태 (supabase/injury-status.sql). 함수가 없는 DB 에서는 404 → null = 이전 방식 ──
  async getInjuryStatus(playerId: string, date: string): Promise<InjuryStatus | null> {
    return this.request<InjuryStatus>(`/rest/v1/rpc/get_injury_status`, {
      method: "POST",
      body: { p_player_id: playerId, p_date: date },
    });
  }

  // ── Days accumulated / RHR baseline (RPC) ──
  async getDaysAccumulated(
    playerId: string,
    endDate: string,
  ): Promise<number> {
    const result = await this.request<number>(
      `/rest/v1/rpc/get_days_accumulated`,
      {
        method: "POST",
        body: { p_player_id: playerId, p_end_date: endDate },
      },
    );
    return result ?? 0;
  }

  async getRestingHrBaseline(
    playerId: string,
    endDate: string,
    windowDays = 14,
  ): Promise<number | null> {
    const result = await this.request<number | null>(
      `/rest/v1/rpc/get_resting_hr_baseline`,
      {
        method: "POST",
        body: {
          p_player_id: playerId,
          p_end_date: endDate,
          p_window_days: windowDays,
        },
      },
    );
    return result ?? null;
  }

  // ── AI semantic queries (RPC) ──────────────────────────────────────
  // 설계: agents/ai-query-architecture.md
  // SQL:  supabase/ai-rpc.sql
  async getDistanceStats(
    playerId: string,
    startDate: string,
    endDate: string,
  ): Promise<DistanceStats> {
    const result = await this.request<DistanceStats>(
      `/rest/v1/rpc/get_distance_stats`,
      {
        method: "POST",
        body: {
          p_player_id: playerId,
          p_start_date: startDate,
          p_end_date: endDate,
        },
      },
    );
    if (result == null) {
      throw new Error(`get_distance_stats returned null for ${playerId}`);
    }
    return result;
  }

  async listPlayersInTeam(teamId: string | null): Promise<string[]> {
    const query: Record<string, string> = {
      select: "id",
      order: "id.asc",
    };
    if (teamId) query.team_id = `eq.${teamId}`;
    const rows = await this.request<Array<{ id: string }>>(
      `/rest/v1/players`,
      { query },
    );
    // 404 는 request() 가 null 로 돌려준다. "선수 0명" 으로 조용히 넘어가지 않게 오류로 알린다.
    if (rows == null) throw new Error("supabase GET /rest/v1/players → 404: URL 확인 필요");
    return rows.map((r) => r.id);
  }

  async getMetricRanking(
    playerId: string,
    metric: string,
    days = 7,
    direction: "asc" | "desc" = "desc",
    limit = 3,
  ): Promise<MetricRanking> {
    const r = await this.request<MetricRanking>(
      `/rest/v1/rpc/get_metric_ranking`,
      {
        method: "POST",
        body: {
          p_player_id: playerId,
          p_metric: metric,
          p_days: days,
          p_direction: direction,
          p_limit: limit,
        },
      },
    );
    if (r == null) throw new Error("get_metric_ranking returned null");
    return r;
  }

  async getPlayerFullContext(
    playerId: string,
    date?: string,
  ): Promise<PlayerFullContext> {
    const r = await this.request<PlayerFullContext>(
      `/rest/v1/rpc/get_player_full_context`,
      {
        method: "POST",
        body: { p_player_id: playerId, p_date: date ?? null },
      },
    );
    if (r == null) throw new Error("get_player_full_context returned null");
    return r;
  }

  async getMorningReadiness(
    date: string,
    teamId?: string,
  ): Promise<MorningReadiness> {
    const result = await this.request<MorningReadiness>(
      `/rest/v1/rpc/get_morning_readiness`,
      {
        method: "POST",
        body: { p_date: date, p_team_id: teamId ?? null },
      },
    );
    if (result == null) throw new Error("get_morning_readiness returned null");
    return result;
  }

  async getMetricsBeforeMatches(
    playerId: string,
    daysBefore = 2,
    lastNMatches = 3,
  ): Promise<MetricsBeforeMatches> {
    const result = await this.request<MetricsBeforeMatches>(
      `/rest/v1/rpc/get_metrics_before_matches`,
      {
        method: "POST",
        body: {
          p_player_id: playerId,
          p_days_before: daysBefore,
          p_last_n_matches: lastNMatches,
        },
      },
    );
    if (result == null) throw new Error("get_metrics_before_matches returned null");
    return result;
  }

  async getTeamDaySummary(
    date: string,
    teamId?: string,
  ): Promise<TeamDaySummary> {
    const result = await this.request<TeamDaySummary>(
      `/rest/v1/rpc/get_team_day_summary`,
      {
        method: "POST",
        body: { p_date: date, p_team_id: teamId ?? null },
      },
    );
    if (result == null) throw new Error("get_team_day_summary returned null");
    return result;
  }

  async getDayActivity(
    playerId: string,
    date: string,
  ): Promise<DayActivity> {
    const result = await this.request<DayActivity>(
      `/rest/v1/rpc/get_day_activity`,
      {
        method: "POST",
        body: { p_player_id: playerId, p_date: date },
      },
    );
    if (result == null) {
      throw new Error(`get_day_activity returned null for ${playerId}`);
    }
    return result;
  }

  async getHrvOnDaysBeforeMatches(
    playerId: string,
    daysBefore = 2,
    lastNMatches = 3,
  ): Promise<HrvBeforeMatches> {
    const result = await this.request<HrvBeforeMatches>(
      `/rest/v1/rpc/get_hrv_on_days_before_matches`,
      {
        method: "POST",
        body: {
          p_player_id: playerId,
          p_days_before: daysBefore,
          p_last_n_matches: lastNMatches,
        },
      },
    );
    if (result == null) {
      throw new Error(
        `get_hrv_on_days_before_matches returned null for ${playerId}`,
      );
    }
    return result;
  }

  // ── Text-to-SQL fallback (Phase 7-2차-γ) ──────────────────────────
  // SQL: supabase/text-to-sql.sql — 8중 가드 (SELECT/WITH only, 1000행, 3s)
  // 반환:
  //   성공 → { ok: true, rows: unknown[], row_count: number }
  //   거부 → { error: string, message: string, sqlstate?: string }
  async execReadonlySql(sql: string): Promise<ExecReadonlySqlResult> {
    const result = await this.request<ExecReadonlySqlResult>(
      `/rest/v1/rpc/exec_readonly_sql`,
      {
        method: "POST",
        body: { p_sql: sql },
      },
    );
    if (result == null) {
      throw new Error("exec_readonly_sql returned null");
    }
    return result;
  }
}

export type ExecReadonlySqlSuccess = {
  ok: true;
  rows: unknown[];
  row_count: number;
};
export type ExecReadonlySqlError = {
  error: string;
  message: string;
  sqlstate?: string;
};
export type ExecReadonlySqlResult = ExecReadonlySqlSuccess | ExecReadonlySqlError;

// ── AI semantic query 반환 타입 ─────────────────────────────────────
export type MetricRankingRow = {
  date: string;
  metric_value: number | null;
};
export type MetricRanking = {
  player_id: string;
  metric: string;
  direction: "asc" | "desc";
  days: number;
  start_date: string;
  end_date: string;
  limit: number;
  rows: MetricRankingRow[];
  row_count: number;
};

export type PlayerFullContext = {
  player: Record<string, unknown>;
  config: Record<string, unknown>;
  date: string;
  today: DayActivity | { has_data: false };
  last_7d_summary: Record<string, unknown>;
  last_14d_summary: Record<string, unknown>;
  recent_prescriptions: Array<Record<string, unknown>>;
  injuries_last_30d: Array<Record<string, unknown>>;
  latest_test_snapshots: Array<Record<string, unknown>>;
};

export type MorningReadinessPlayer = {
  player_id: string;
  display_name: string | null;
  team_id: string | null;
  has_data: boolean;
  submitted_at: string | null;
  hrv_ms: number | null;
  hrv_baseline_7d: number | null;
  hrv_delta: number | null;
  hrv_pct_vs_baseline: number | null;
  rhr_bpm: number | null;
  rhr_baseline_7d: number | null;
  rhr_delta: number | null;
  recovery_score: number | null;
  recovery_baseline_7d: number | null;
  sleep_performance: number | null;
  sleep_performance_baseline_7d: number | null;
  self_sleep_hours: number | null;
  mood: number | null;
  muscle_soreness: number | null;
  stress: number | null;
  wellness_score: number | null;
  baseline_sample_days: number | null;
};
export type MorningReadiness = {
  date: string;
  team_id: string | null;
  player_count: number;
  submitted_count: number;
  notes: string;
  players: MorningReadinessPlayer[];
};

export type MetricsBeforeMatchesSample = {
  match_date: string;
  target_date: string;
  has_data: boolean;
  session_type?: string | null;
  rpe?: number | null;
  duration_min?: number | null;
  srpe_au?: number | null;
  total_distance_m?: number | null;
  hsr_distance_m?: number | null;
  sprint_distance_m?: number | null;
  acd_load?: number | null;
  hrv_ms?: number | null;
  rhr_bpm?: number | null;
  recovery_score?: number | null;
  sleep_performance?: number | null;
  whoop_day_strain_load?: number | null;
  self_sleep_hours?: number | null;
  mood?: number | null;
  muscle_soreness?: number | null;
  stress?: number | null;
  wellness_score?: number | null;
  injury_reported: boolean;
  pain_areas?: string[] | null;
};
export type MetricsBeforeMatches = {
  player_id: string;
  days_before: number;
  last_n_matches: number;
  matches_found: number;
  samples: MetricsBeforeMatchesSample[];
};

export type TeamDaySummaryPlayer = {
  player_id: string;
  display_name: string | null;
  team_id: string | null;
  has_data: boolean;
  session_type?: string | null;
  rpe?: number | null;
  duration_min?: number | null;
  srpe_au?: number | null;
  wellness_score?: number | null;
  whoop_day_strain_load?: number | null;
  pain_areas?: string[] | null;
  injury_reported: boolean;
  is_test_day: boolean;
  total_distance_m?: number | null;
  submitted_at?: string | null;
};
export type TeamDaySummary = {
  date: string;
  team_id: string | null;
  player_count: number;
  submitted_count: number;
  injured_count: number;
  players: TeamDaySummaryPlayer[];
};

export type DayActivity = {
  player_id: string;
  date: string;
  has_data: boolean;
  session_type?: string | null;
  rpe?: number | null;
  duration_min?: number | null;
  srpe_au?: number | null;
  wellness_score?: number | null;
  whoop_day_strain_load?: number | null;
  pain_areas?: string[] | null;
  injury_reported?: boolean;
  nordic_imbalance_pct?: number | null;
  is_test_day?: boolean;
  submitted_at?: string | null;
  total_distance_m?: number | null;
  hsr_distance_m?: number | null;
  sprint_distance_m?: number | null;
  acd_load?: number | null;
  hrv_value_ms?: number | null;
  resting_hr_bpm?: number | null;
  recovery_score?: number | null;
  sleep_performance?: number | null;
};

export type DistanceStats = {
  player_id: string;
  start_date: string;
  end_date: string;
  sample_count: number;
  missing_days: number;
  avg_m: number | null;
  stddev_m: number | null;
  min_m: number | null;
  max_m: number | null;
  p25_m: number | null;
  p75_m: number | null;
  sum_m: number | null;
  unit: "meters";
};

export type HrvBeforeMatchesSample = {
  match_date: string;
  target_date: string;
  hrv_ms: number | null;
};

export type HrvBeforeMatches = {
  player_id: string;
  days_before: number;
  last_n_matches: number;
  matches_found: number;
  samples: HrvBeforeMatchesSample[];
  avg_hrv_ms: number | null;
  unit: "ms";
};
