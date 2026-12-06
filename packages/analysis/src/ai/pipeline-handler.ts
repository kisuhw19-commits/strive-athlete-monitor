// Node 서버 전용 — 파이프라인 실행 HTTP 엔드포인트.
// POST /pipeline/run?team=<id>&date=<YYYY-MM-DD>
// Authorization: Bearer <코치 JWT>
//
// 플로우:
//   1) JWT 를 Supabase /auth/v1/user 로 검증 → user_id 획득
//   2) team_members 에서 user_id + team_id + role=coach 확인
//   3) TeamPipelineRunner.runForDate 실행 → summary 반환
//
// service_role_key 는 2단계 team_members 조회 + 파이프라인 pipeline 저장에 사용.
// 브라우저엔 절대 노출 금지.

import type { FetchLike } from "../db/bkend-adapter.js";
import {
  SupabasePlayerDataStore,
  TeamPipelineRunner,
  supabaseConfigFromEnv,
} from "../db/index.js";

export type PipelineDeps = {
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceKey: string;
  fetchImpl?: FetchLike;
  allowedOrigins?: string[];
};

export function pipelineDepsFromEnv(env: NodeJS.ProcessEnv = process.env): PipelineDeps {
  const cfg = supabaseConfigFromEnv(env);
  if (!cfg.serviceKey) {
    throw new Error("SUPABASE_SERVICE_KEY 필요 (파이프라인 저장에 사용)");
  }
  return {
    supabaseUrl: cfg.url,
    supabaseAnonKey: cfg.anonKey,
    supabaseServiceKey: cfg.serviceKey,
    allowedOrigins: (env.AI_ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim()),
  };
}

function corsHeaders(request: Request, allowed?: string[]): Record<string, string> {
  const origin = request.headers.get("origin") ?? "*";
  const list = allowed ?? ["*"];
  const allowedOrigin =
    list.includes("*") || list.includes(origin) ? origin : "null";
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

async function verifyCoachJwt(
  jwt: string,
  teamId: string,
  deps: PipelineDeps,
): Promise<{ ok: true; userId: string } | { ok: false; error: string; status: number }> {
  const fetchImpl =
    deps.fetchImpl ??
    ((input, init) => fetch(input, init as RequestInit) as Promise<Response>);
  // 1) JWT 검증 + user 정보
  const userResp = await fetchImpl(`${deps.supabaseUrl.replace(/\/$/, "")}/auth/v1/user`, {
    headers: {
      apikey: deps.supabaseAnonKey,
      Authorization: `Bearer ${jwt}`,
    },
  });
  if (!userResp.ok) {
    return { ok: false, error: "invalid_jwt", status: 401 };
  }
  const user = (await userResp.json()) as { id?: string };
  if (!user.id) {
    return { ok: false, error: "no_user_id", status: 401 };
  }

  // 2) team_members 에서 coach 확인 (service_role 로 bypass)
  const memberResp = await fetchImpl(
    `${deps.supabaseUrl.replace(/\/$/, "")}/rest/v1/team_members?user_id=eq.${user.id}&team_id=eq.${teamId}&role=eq.coach&select=user_id`,
    {
      headers: {
        apikey: deps.supabaseServiceKey,
        Authorization: `Bearer ${deps.supabaseServiceKey}`,
      },
    },
  );
  if (!memberResp.ok) {
    return { ok: false, error: "member_check_failed", status: 500 };
  }
  const members = (await memberResp.json()) as Array<{ user_id: string }>;
  if (members.length === 0) {
    return { ok: false, error: "not_coach_of_team", status: 403 };
  }
  return { ok: true, userId: user.id };
}

export async function handlePipelineRun(
  request: Request,
  deps: PipelineDeps,
): Promise<Response> {
  const cors = corsHeaders(request, deps.allowedOrigins);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, cors);
  }

  const url = new URL(request.url);
  const teamId = url.searchParams.get("team");
  const date = url.searchParams.get("date");
  if (!teamId) return json({ ok: false, error: "missing_team" }, 400, cors);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return json({ ok: false, error: "invalid_date" }, 400, cors);
  }

  // JWT 추출
  const authHeader = request.headers.get("authorization") ?? "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!jwt || jwt === deps.supabaseAnonKey) {
    return json({ ok: false, error: "auth_required" }, 401, cors);
  }

  const verify = await verifyCoachJwt(jwt, teamId, deps);
  if (!verify.ok) {
    return json({ ok: false, error: verify.error }, verify.status, cors);
  }

  // 파이프라인 실행 — service_role 로 (RLS bypass, 서버 내부용)
  const store = new SupabasePlayerDataStore({
    url: deps.supabaseUrl,
    anonKey: deps.supabaseAnonKey,
    serviceKey: deps.supabaseServiceKey,
    fetchImpl: deps.fetchImpl,
  });
  const runner = new TeamPipelineRunner(store);

  const t0 = Date.now();
  try {
    const summary = await runner.runForDate(teamId, date);
    const ms = Date.now() - t0;
    return json({ ok: true, elapsed_ms: ms, ...summary }, 200, cors);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return json({ ok: false, error: "pipeline_error", message }, 500, cors);
  }
}
