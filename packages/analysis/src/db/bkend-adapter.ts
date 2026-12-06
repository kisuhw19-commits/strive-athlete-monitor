// ⚠️ DEPRECATED (2026-11-24): BaaS 결정이 Supabase 로 변경됨.
// 이 파일은 과거 설계 참고용으로 유지. 신규 개발은 supabase-adapter.ts 사용.
// 제거 시점: 실 Supabase 통합 테스트 그린 후.
//
// BkendPlayerDataStore — bkend.ai 기반 AsyncPlayerDataStore 어댑터 (skeleton).
//
// 사용 전 조건:
//   1. bkend.ai 프로젝트 생성 및 API 토큰 발급 (외부 블로커, 2026 Q1 예정)
//   2. 환경변수:
//        BKEND_API_URL     = https://api.bkend.ai/v1
//        BKEND_TOKEN       = 발급받은 Bearer 토큰
//        BKEND_PROJECT_ID  = 프로젝트 식별자
//   3. 아래 REST 경로는 관례적 설계 — bkend.ai 실 schema 확인 후 조정 필요
//
// 구조:
//   - request<T>() 헬퍼가 공통 Authorization / X-Project-Id 헤더 + 404 → null 변환
//   - 각 PlayerDataStore 메서드를 REST 경로에 매핑
//   - fetchImpl 주입 가능 (테스트에서 mock 교체)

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

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export type BkendConfig = {
  apiUrl: string;        // 예: https://api.bkend.ai/v1
  token: string;         // Bearer 토큰
  projectId: string;     // bkend.ai 프로젝트 식별자
  fetchImpl?: FetchLike; // 주입 가능 (테스트/노드 환경)
};

export function bkendConfigFromEnv(env: NodeJS.ProcessEnv = process.env): BkendConfig {
  const apiUrl = env.BKEND_API_URL;
  const token = env.BKEND_TOKEN;
  const projectId = env.BKEND_PROJECT_ID;
  if (!apiUrl || !token || !projectId) {
    throw new Error(
      "bkendConfigFromEnv: BKEND_API_URL / BKEND_TOKEN / BKEND_PROJECT_ID 환경변수 필요",
    );
  }
  return { apiUrl, token, projectId };
}

export class BkendPlayerDataStore implements AsyncPlayerDataStore {
  private readonly fetchImpl: FetchLike;

  constructor(private readonly config: BkendConfig) {
    this.fetchImpl =
      config.fetchImpl ??
      ((input, init) => fetch(input, init as RequestInit) as Promise<Response>);
  }

  private async request<T>(
    path: string,
    options: { method?: string; body?: unknown; query?: Record<string, string | number | undefined> } = {},
  ): Promise<T | null> {
    const method = options.method ?? "GET";
    const url = new URL(path.replace(/^\//, ""), ensureTrailingSlash(this.config.apiUrl));
    if (options.query) {
      for (const [k, v] of Object.entries(options.query)) {
        if (v == null) continue;
        url.searchParams.set(k, String(v));
      }
    }
    const resp = await this.fetchImpl(url.toString(), {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.config.token}`,
        "X-Project-Id": this.config.projectId,
      },
      ...(options.body != null
        ? { body: JSON.stringify(options.body) }
        : {}),
    });

    if (resp.status === 404) return null;
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      throw new Error(
        `bkend ${method} ${path} → ${resp.status}: ${txt || resp.statusText}`,
      );
    }
    // 204 No Content 또는 PUT/POST 결과가 비어 있을 수 있음
    if (resp.status === 204) return null;
    const text = await resp.text();
    if (text === "") return null;
    return JSON.parse(text) as T;
  }

  // ── Config ──
  async getPlayerConfig(playerId: string): Promise<PlayerConfig | null> {
    return this.request<PlayerConfig>(`/players/${encode(playerId)}/config`);
  }
  async upsertPlayerConfig(
    playerId: string,
    cfg: PlayerConfig,
  ): Promise<void> {
    await this.request<void>(`/players/${encode(playerId)}/config`, {
      method: "PUT",
      body: cfg,
    });
  }

  // ── Daily I/O ──
  async upsertDailyInput(
    playerId: string,
    date: string,
    input: DailyInputPayload,
  ): Promise<void> {
    await this.request<void>(
      `/players/${encode(playerId)}/daily-inputs/${date}`,
      { method: "PUT", body: input },
    );
  }
  async getDailyInput(
    playerId: string,
    date: string,
  ): Promise<DailyRecord | null> {
    return this.request<DailyRecord>(
      `/players/${encode(playerId)}/daily-inputs/${date}`,
    );
  }

  // ── Daily Reports ──
  async upsertDailyReport(
    playerId: string,
    date: string,
    report: FullReportResult,
  ): Promise<void> {
    await this.request<void>(
      `/players/${encode(playerId)}/daily-reports/${date}`,
      { method: "PUT", body: report },
    );
  }
  async getDailyReport(
    playerId: string,
    date: string,
  ): Promise<FullReportResult | null> {
    return this.request<FullReportResult>(
      `/players/${encode(playerId)}/daily-reports/${date}`,
    );
  }

  // ── Series ──
  async getHistorySeries(
    playerId: string,
    endDate: string,
    days: number,
  ): Promise<HistorySeries> {
    const result = await this.request<HistorySeries>(
      `/players/${encode(playerId)}/history`,
      { query: { end: endDate, days } },
    );
    if (result == null) throw new Error(`history not found for ${playerId}`);
    return result;
  }
  async getFlagSignals(
    playerId: string,
    endDate: string,
    days: number,
  ): Promise<FullReportFlagSignals> {
    const result = await this.request<FullReportFlagSignals>(
      `/players/${encode(playerId)}/flag-signals`,
      { query: { end: endDate, days } },
    );
    return result ?? {};
  }

  // ── Tests ──
  async recordTestEvent(event: TestEvent): Promise<void> {
    await this.request<void>(`/test-events`, { method: "POST", body: event });
  }
  async listTestEvents(
    playerId: string,
    afterDate?: string,
  ): Promise<TestEvent[]> {
    const q: Record<string, string> = {};
    if (afterDate) q.after = afterDate;
    const result = await this.request<TestEvent[]>(
      `/players/${encode(playerId)}/test-events`,
      { query: q },
    );
    return result ?? [];
  }
  async hasRecentTestWithin30d(
    playerId: string,
    endDate: string,
  ): Promise<boolean> {
    const result = await this.request<{ has_recent: boolean }>(
      `/players/${encode(playerId)}/has-recent-test`,
      { query: { end: endDate } },
    );
    return result?.has_recent ?? false;
  }
  async getLatestTestSnapshots(
    playerId: string,
    endDate: string,
  ): Promise<LatestTestSnapshot[]> {
    const result = await this.request<LatestTestSnapshot[]>(
      `/players/${encode(playerId)}/latest-tests`,
      { query: { end: endDate } },
    );
    return result ?? [];
  }

  // ── Days accumulated / RHR baseline ──
  async getDaysAccumulated(
    playerId: string,
    endDate: string,
  ): Promise<number> {
    const result = await this.request<{ days: number }>(
      `/players/${encode(playerId)}/days-accumulated`,
      { query: { end: endDate } },
    );
    return result?.days ?? 0;
  }
  async getRestingHrBaseline(
    playerId: string,
    endDate: string,
    windowDays = 14,
  ): Promise<number | null> {
    const result = await this.request<{ baseline_bpm: number | null }>(
      `/players/${encode(playerId)}/resting-hr-baseline`,
      { query: { end: endDate, window: windowDays } },
    );
    return result?.baseline_bpm ?? null;
  }
}

function ensureTrailingSlash(s: string): string {
  return s.endsWith("/") ? s : `${s}/`;
}
function encode(s: string): string {
  return encodeURIComponent(s);
}
