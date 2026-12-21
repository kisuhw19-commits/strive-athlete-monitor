// Strive Monitor — whoop-daily-pull Edge Function
//
// 매일 06:30 KST cron 에서 호출. whoop_connections 의 모든 선수에 대해:
//   1. 토큰 만료면 refresh_token 으로 갱신
//   2. Recovery / Sleep / Cycle (Day Strain) API 조회
//   3. submit_wearable_data(player_id, date, 'whoop', payload) RPC 로 저장
//
// 호출:
//   POST /functions/v1/whoop-daily-pull
//   Authorization: Bearer <service_role_key>
//   body: {}
//
// 환경변수:
//   WHOOP_CLIENT_ID, WHOOP_CLIENT_SECRET
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.46.1";

const WHOOP_TOKEN_URL = "https://api.prod.whoop.com/oauth/oauth2/token";
const WHOOP_API = "https://api.prod.whoop.com/developer/v1";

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
  if (!r.ok) throw new Error(`whoop_refresh_failed: ${r.status} ${await r.text()}`);
  return await r.json();
}

async function fetchWhoop(path: string, accessToken: string): Promise<any> {
  const r = await fetch(`${WHOOP_API}${path}`, {
    headers: { "authorization": `Bearer ${accessToken}` },
  });
  if (!r.ok) {
    const body = await r.text().catch(() => "");
    throw new Error(`whoop_api ${path} HTTP ${r.status}: ${body.slice(0, 200)}`);
  }
  return await r.json();
}

async function processOne(
  supa: ReturnType<typeof createClient>,
  conn: WhoopConnection,
  clientId: string,
  clientSecret: string,
): Promise<{ player_id: string; ok: boolean; reason?: string; dates?: string[] }> {
  try {
    let accessToken = conn.access_token;
    let newRefresh: string | null = null;
    let newExpires: string | null = null;

    // 토큰 만료 임박(< 10분)이면 refresh
    const expMs = new Date(conn.token_expires_at).getTime();
    if (expMs - Date.now() < 10 * 60 * 1000) {
      const tok = await refreshToken(conn.refresh_token, clientId, clientSecret);
      accessToken = tok.access_token;
      newRefresh = tok.refresh_token ?? conn.refresh_token;
      newExpires = new Date(Date.now() + tok.expires_in * 1000).toISOString();
    }

    // 최근 3일 범위 조회 (어제까지 데이터 확실히 포함)
    const now = new Date();
    const start = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const qp = `?start=${encodeURIComponent(start)}&limit=25`;

    const [recoveryRes, sleepRes, cycleRes] = await Promise.allSettled([
      fetchWhoop(`/recovery${qp}`, accessToken),
      fetchWhoop(`/activity/sleep${qp}`, accessToken),
      fetchWhoop(`/cycle${qp}`, accessToken),
    ]);

    // 날짜별로 데이터 묶기
    type DayPayload = {
      hrv_sdnn_ms?: number;
      resting_hr_bpm?: number;
      sleep_hours?: number;
      recovery_score?: number;
      day_strain?: number;
      average_hr_bpm?: number;
      kilojoule?: number;
      source: "whoop";
      recorded_at?: string;
    };
    const byDate = new Map<string, DayPayload>();
    const upsertDay = (dateStr: string, patch: Partial<DayPayload>) => {
      const cur = byDate.get(dateStr) ?? { source: "whoop" as const };
      byDate.set(dateStr, { ...cur, ...patch });
    };

    if (recoveryRes.status === "fulfilled") {
      for (const r of (recoveryRes.value?.records ?? [])) {
        const score = r?.score;
        const ts = r?.created_at ?? r?.updated_at;
        if (!ts) continue;
        const d = ts.slice(0, 10);
        upsertDay(d, {
          hrv_sdnn_ms: typeof score?.hrv_rmssd_milli === "number" ? score.hrv_rmssd_milli : undefined,
          resting_hr_bpm: typeof score?.resting_heart_rate === "number" ? score.resting_heart_rate : undefined,
          recovery_score: typeof score?.recovery_score === "number" ? score.recovery_score : undefined,
          recorded_at: ts,
        });
      }
    }
    if (sleepRes.status === "fulfilled") {
      for (const s of (sleepRes.value?.records ?? [])) {
        const score = s?.score;
        const ts = s?.end ?? s?.updated_at;
        if (!ts) continue;
        const d = ts.slice(0, 10);
        const totalMs = score?.stage_summary?.total_in_bed_time_milli
                      ?? score?.stage_summary?.total_sleep_time_milli
                      ?? null;
        upsertDay(d, {
          sleep_hours: typeof totalMs === "number" ? totalMs / 3_600_000 : undefined,
          recorded_at: ts,
        });
      }
    }
    if (cycleRes.status === "fulfilled") {
      for (const c of (cycleRes.value?.records ?? [])) {
        const score = c?.score;
        const ts = c?.end ?? c?.start ?? c?.updated_at;
        if (!ts) continue;
        const d = ts.slice(0, 10);
        upsertDay(d, {
          day_strain: typeof score?.strain === "number" ? score.strain : undefined,
          average_hr_bpm: typeof score?.average_heart_rate === "number" ? score.average_heart_rate : undefined,
          kilojoule: typeof score?.kilojoule === "number" ? score.kilojoule : undefined,
          recorded_at: ts,
        });
      }
    }

    // submit_my_wearable_data 는 선수 JWT 필요 → service_role 로 직접 upsert
    // get_my_player_id 우회해서 player_id 로 직접 저장하는 서버용 RPC 활용 or jsonb merge
    const dates: string[] = [];
    for (const [date, payload] of byDate) {
      // daily_inputs.payload.whoop = {...} merge
      const { data: existing } = await supa
        .from("daily_inputs")
        .select("payload")
        .eq("player_id", conn.player_id)
        .eq("date", date)
        .maybeSingle();
      const newPayload = { ...(existing?.payload ?? {}), whoop: payload };
      const { error: upErr } = await supa
        .from("daily_inputs")
        .upsert({ player_id: conn.player_id, date, payload: newPayload, submitted_at: new Date().toISOString() },
                { onConflict: "player_id,date" });
      if (upErr) throw new Error(`daily_inputs upsert: ${upErr.message}`);
      dates.push(date);
    }

    // connection 업데이트
    const updatePatch: any = {
      last_pull_at: new Date().toISOString(),
      last_pull_error: null,
    };
    if (newRefresh) {
      updatePatch.access_token = accessToken;
      updatePatch.refresh_token = newRefresh;
      updatePatch.token_expires_at = newExpires;
    }
    await supa.from("whoop_connections").update(updatePatch).eq("player_id", conn.player_id);

    return { player_id: conn.player_id, ok: true, dates };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await supa.from("whoop_connections")
      .update({ last_pull_at: new Date().toISOString(), last_pull_error: msg })
      .eq("player_id", conn.player_id);
    return { player_id: conn.player_id, ok: false, reason: msg };
  }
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

  const { data: conns, error: connErr } = await supa
    .from("whoop_connections")
    .select("player_id, access_token, refresh_token, token_expires_at");
  if (connErr) return json({ ok: false, error: "query_failed", message: connErr.message }, 500);

  if (!conns || conns.length === 0) {
    return json({ ok: true, processed: 0, message: "no_whoop_connections" }, 200);
  }

  const results = await Promise.all(
    (conns as WhoopConnection[]).map((c) => processOne(supa, c, clientId, clientSecret))
  );
  const success = results.filter((r) => r.ok).length;
  return json({
    ok: true,
    processed: results.length,
    success,
    failed: results.length - success,
    results,
  }, 200);
});
