// Deno 호환 SupabasePlayerDataStore 최소 포팅 — AI Edge Function 전용.
// packages/analysis/src/db/supabase-adapter.ts 에서 AI 쿼리에 필요한 메서드만 복제.
// 운영 pipeline (full CRUD) 은 Node 쪽 어댑터를 그대로 사용 — 이건 질의 전용.

export type SupabaseStoreConfig = {
  url: string;
  anonKey: string;
  jwt?: string;         // 사용자 JWT — RLS 자동 적용
  serviceKey?: string;  // 서버사이드 bypass (주의 — Edge Function 기본 미사용)
};

export class EdgeSupabaseStore {
  constructor(private readonly cfg: SupabaseStoreConfig) {}

  private authHeaders(): Record<string, string> {
    const apikey = this.cfg.serviceKey ?? this.cfg.anonKey;
    const bearer = this.cfg.jwt ?? apikey;
    return {
      apikey,
      Authorization: `Bearer ${bearer}`,
      "Content-Type": "application/json",
    };
  }

  private async rpc<T>(name: string, body: Record<string, unknown>): Promise<T> {
    const url = `${this.cfg.url.replace(/\/$/, "")}/rest/v1/rpc/${name}`;
    const resp = await fetch(url, {
      method: "POST",
      headers: this.authHeaders(),
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      throw new Error(`supabase RPC ${name} → ${resp.status}: ${txt || resp.statusText}`);
    }
    if (resp.status === 204) {
      throw new Error(`supabase RPC ${name} returned 204 (empty)`);
    }
    const text = await resp.text();
    if (text === "") {
      throw new Error(`supabase RPC ${name} returned empty body`);
    }
    return JSON.parse(text) as T;
  }

  // 선수·코치·관리자만 AI 질문을 쓴다. 팀을 지정했으면 그 팀에서의 역할로 본다
  async getStaffAccess(teamId?: string): Promise<{ allowed: boolean }> {
    const me = await this.rpc<{ role?: string; player_id?: string | null }>("get_my_role", {});
    if (me.role === "player" || me.role === "parent" || (me.role === "medical" && me.player_id)) return { allowed: true };
    const real = teamId === "personal_all" ? "personal" : teamId;
    if (!real) return { allowed: me.role === "coach" || await this.rpc<boolean>("is_admin", {}) === true };
    return { allowed: await this.rpc<boolean>("current_user_is_coach_of", { _team_id: real }) === true };
  }

  getDistanceStats(playerId: string, startDate: string, endDate: string) {
    return this.rpc<DistanceStats>("get_distance_stats", {
      p_player_id: playerId,
      p_start_date: startDate,
      p_end_date: endDate,
    });
  }

  getDayActivity(playerId: string, date: string) {
    return this.rpc<DayActivity>("get_day_activity", {
      p_player_id: playerId,
      p_date: date,
    });
  }

  getTeamDaySummary(date: string, teamId?: string) {
    return this.rpc<TeamDaySummary>("get_team_day_summary", {
      p_date: date,
      p_team_id: teamId ?? null,
    });
  }

  getMetricRanking(
    playerId: string,
    metric: string,
    days = 7,
    direction: "asc" | "desc" = "desc",
    limit = 3,
  ) {
    return this.rpc<MetricRanking>("get_metric_ranking", {
      p_player_id: playerId,
      p_metric: metric,
      p_days: days,
      p_direction: direction,
      p_limit: limit,
    });
  }

  getPlayerFullContext(playerId: string, date?: string) {
    return this.rpc<PlayerFullContext>("get_player_full_context", {
      p_player_id: playerId,
      p_date: date ?? null,
    });
  }

  getMorningReadiness(date: string, teamId?: string) {
    return this.rpc<MorningReadiness>("get_morning_readiness", {
      p_date: date,
      p_team_id: teamId ?? null,
    });
  }

  getMetricsBeforeMatches(playerId: string, daysBefore = 2, lastNMatches = 3) {
    return this.rpc<MetricsBeforeMatches>("get_metrics_before_matches", {
      p_player_id: playerId,
      p_days_before: daysBefore,
      p_last_n_matches: lastNMatches,
    });
  }

  getHrvOnDaysBeforeMatches(
    playerId: string,
    daysBefore = 2,
    lastNMatches = 3,
  ) {
    return this.rpc<HrvBeforeMatches>("get_hrv_on_days_before_matches", {
      p_player_id: playerId,
      p_days_before: daysBefore,
      p_last_n_matches: lastNMatches,
    });
  }

  execReadonlySql(sql: string) {
    return this.rpc<ExecReadonlySqlResult>("exec_readonly_sql", { p_sql: sql });
  }

  getUpcomingSchedule(playerId: string, days = 14) {
    return this.rpc<UpcomingSchedule>("get_upcoming_schedule", {
      p_player: playerId,
      p_days: days,
    });
  }

  getTeamUpcomingSchedule(teamId: string, days = 14) {
    return this.rpc<TeamUpcomingSchedule>("get_team_upcoming_schedule", {
      p_team_id: teamId,
      p_days: days,
    });
  }

  getTeamRoster(teamId: string) {
    return this.rpc<TeamRoster>("get_team_roster", { p_team_id: teamId });
  }
}

export type TeamRoster = {
  ok: boolean;
  team_id?: string;
  players?: Array<{ id: string; display_name: string | null }>;
  error?: string;
};

export type TeamUpcomingSchedule = {
  ok: boolean;
  team_id?: string;
  today?: string;
  days?: number;
  next_match?: {
    date: string; opponent: string; home_away: string;
    venue: string | null; kickoff: string | null;
    competition: string | null; days_away: number;
  } | null;
  team_sessions?: Array<{ date: string; session_type: string; title: string | null; duration_min: number | null; planned_rpe: number | null; days_away: number; }>;
  error?: string;
  message?: string;
};

export type UpcomingSchedule = {
  ok: boolean;
  player?: { player_id: string; display_name: string; team_id: string };
  today?: string;
  next_match?: {
    date: string; opponent: string; home_away: string;
    venue: string | null; kickoff: string | null;
    competition: string | null; days_away: number;
  } | null;
  team_sessions?: Array<{ date: string; session_type: string; title: string | null; duration_min: number | null; planned_rpe: number | null; days_away: number; }>;
  individual_sessions?: Array<{ date: string; session_type: string; title: string | null; days_away: number; }>;
  active_prescriptions?: Array<{ id: string; title: string; from_date: string; to_date: string | null; days_until_start: number; days_until_end: number | null; }>;
  error?: string;
  message?: string;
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
  today: unknown;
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
