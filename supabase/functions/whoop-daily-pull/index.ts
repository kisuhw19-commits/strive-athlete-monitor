// Strive Monitor — whoop-daily-pull Edge Function
//
// 매일 06:30 KST cron 에서 호출. whoop_connections 의 모든 선수에 대해:
//   1. 토큰 만료면 refresh_token 으로 갱신
//   2. Recovery / Sleep / Cycle (Day Strain) v2 API 조회
//   3. daily_inputs.payload.whoop 에 날짜별로 병합 (날짜 규칙은 whoop-days.ts)
//
// 호출:
//   POST /functions/v1/whoop-daily-pull
//   Authorization: Bearer <service_role_key>
//   body: { "days": 3 }   — 생략 시 3, 최대 60 (과거 데이터 다시 채우기용)
//
// 응답은 공개 GitHub Actions 로그에 남으므로 선수 ID·WHOOP 응답 본문을 넣지 않는다.
//
// 환경변수:
//   WHOOP_CLIENT_ID, WHOOP_CLIENT_SECRET
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.46.1";
import { buildWhoopDays } from "./whoop-days.ts";

const WHOOP_TOKEN_URL = "https://api.prod.whoop.com/oauth/oauth2/token";
const WHOOP_API = "https://api.prod.whoop.com/developer/v2";

interface WhoopConnection {
  player_id: string;
  access_token: string;
  refresh_token: string;
  token_expires_at: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

async function refreshToken(refreshToken: string, clientId: string, clientSecret: string): Promise<TokenResponse> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
    scope: "offline",
  });
  const r = await fetch(WHOOP_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!r.ok) throw new Error(`token_refresh HTTP ${r.status}`);
  return await r.json();
}

// 모든 페이지를 읽는다 (한 번에 최대 25건)
async function fetchAll(path: string, startIso: string, accessToken: string): Promise<any[]> {
  const out: any[] = [];
  let next: string | null = null;
  for (let page = 0; page < 10; page++) {
    const q = new URLSearchParams({ start: startIso, limit: "25" });
    if (next) q.set("nextToken", next);
    const r = await fetch(`${WHOOP_API}${path}?${q}`, {
      headers: { "authorization": `Bearer ${accessToken}` },
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const body = await r.json();
    out.push(...(body?.records ?? []));
    next = body?.next_token ?? null;
    if (!next) break;
  }
  return out;
}

type PullResult = { ok: boolean; days: number; errors: string[] };

async function processOne(
  supa: ReturnType<typeof createClient>,
  conn: WhoopConnection,
  clientId: string,
  clientSecret: string,
  days: number,
): Promise<PullResult> {
  const errors: string[] = [];
  let saved = 0;
  try {
    let accessToken = conn.access_token;

    // 토큰 만료 임박(< 10분)이면 refresh
    const expMs = new Date(conn.token_expires_at).getTime();
    if (expMs - Date.now() < 10 * 60 * 1000) {
      const tok = await refreshToken(conn.refresh_token, clientId, clientSecret);
      accessToken = tok.access_token;
      // WHOOP refresh_token 은 1회용 — 뒤 단계가 실패해도 연결이 끊기지 않게 바로 저장한다.
      const { error } = await supa.from("whoop_connections").update({
        access_token: tok.access_token,
        refresh_token: tok.refresh_token ?? conn.refresh_token,
        token_expires_at: new Date(Date.now() + tok.expires_in * 1000).toISOString(),
      }).eq("player_id", conn.player_id);
      if (error) throw new Error("token_save_failed");
    }

    // 하루 더 읽어 첫날 주기와 수면을 연결한다
    const start = new Date(Date.now() - (days + 1) * 24 * 60 * 60 * 1000).toISOString();
    const load = async (name: string, path: string): Promise<any[]> => {
      try {
        return await fetchAll(path, start, accessToken);
      } catch (e) {
        errors.push(`${name} ${e instanceof Error ? e.message : "error"}`);
        return [];
      }
    };
    const [recoveries, sleeps, cycles] = await Promise.all([
      load("recovery", "/recovery"),
      load("sleep", "/activity/sleep"),
      load("cycle", "/cycle"),
    ]);

    for (const [date, whoop] of buildWhoopDays({ recoveries, sleeps, cycles })) {
      const { data: existing, error: readErr } = await supa
        .from("daily_inputs")
        .select("payload")
        .eq("player_id", conn.player_id)
        .eq("date", date)
        .maybeSingle();
      // 읽기에 실패했는데 저장하면 선수 입력이 지워지므로 멈춘다
      if (readErr) throw new Error("daily_inputs_read_failed");
      const prev = (existing?.payload ?? {}) as Record<string, any>;
      const payload = { ...prev, whoop: { ...(prev.whoop ?? {}), ...whoop } };
      const { error: upErr } = await supa
        .from("daily_inputs")
        .upsert({ player_id: conn.player_id, date, payload }, { onConflict: "player_id,date" });
      if (upErr) throw new Error("daily_inputs_save_failed");
      saved++;
    }
  } catch (e) {
    errors.push(e instanceof Error ? e.message : "unknown_error");
  }
  await supa.from("whoop_connections")
    .update({ last_pull_at: new Date().toISOString(), last_pull_error: errors.length ? errors.join("; ") : null })
    .eq("player_id", conn.player_id);
  return { ok: errors.length === 0, days: saved, errors };
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const clientId = Deno.env.get("WHOOP_CLIENT_ID");
  const clientSecret = Deno.env.get("WHOOP_CLIENT_SECRET");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!clientId || !clientSecret) return json({ ok: false, error: "missing_whoop_env" }, 500);
  if (!supabaseUrl || !serviceKey) return json({ ok: false, error: "missing_supabase_env" }, 500);

  const supa = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const body = await req.json().catch(() => ({}));
  const days = Math.min(60, Math.max(1, Math.floor(Number(body?.days) || 3)));

  const { data: conns, error: connErr } = await supa
    .from("whoop_connections")
    .select("player_id, access_token, refresh_token, token_expires_at");
  if (connErr) return json({ ok: false, error: "query_failed" }, 500);

  if (!conns || conns.length === 0) {
    return json({ ok: true, processed: 0, message: "no_whoop_connections" }, 200);
  }

  const results = await Promise.all(
    (conns as WhoopConnection[]).map((c) => processOne(supa, c, clientId, clientSecret, days))
  );
  const success = results.filter((r) => r.ok).length;
  return json({
    ok: true,
    processed: results.length,
    success,
    failed: results.length - success,
    days_saved: results.reduce((a, r) => a + r.days, 0),
    errors: [...new Set(results.flatMap((r) => r.errors))],
  }, 200);
});
