// Strive Monitor — morning-sync-push Edge Function
// 매일 아침 (07:30 KST) 크론에서 호출: 모든 활성 iOS 선수에게 silent push → 앱이 백그라운드에서 깨어나 HealthKit 백필.
//
// 호출 방식:
//   POST /functions/v1/morning-sync-push
//   Authorization: Bearer <SERVICE_ROLE_KEY>   ← GitHub Actions 등 서버에서만 호출
//   body: {}  (team_id 생략 시 모든 활성 선수, 지정 시 해당 팀만)
//
// 환경변수 (send-push 와 동일):
//   APNS_TEAM_ID / APNS_KEY_ID / APNS_P8_KEY / APNS_BUNDLE_ID / APNS_HOST
//   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY
//
// Silent push 포맷:
//   apns-push-type: background
//   apns-priority: 5 (low)
//   aps: { content-available: 1 }   ← alert 없음, 앱만 깨움
//   data: { kind: "morning_sync" }  ← AppDelegate 가 확인

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.46.1";

// ──────────────────── APNs JWT (send-push 동일 로직) ────────────────────

function base64UrlEncode(input: ArrayBuffer | Uint8Array | string): string {
  let bytes: Uint8Array;
  if (typeof input === "string") bytes = new TextEncoder().encode(input);
  else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
  else bytes = input;
  let str = "";
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function pemToPkcs8(pem: string): Uint8Array {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function importP8Key(p8Pem: string): Promise<CryptoKey> {
  const pkcs8 = pemToPkcs8(p8Pem);
  return await crypto.subtle.importKey(
    "pkcs8", pkcs8, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"],
  );
}

let _jwtPromise: Promise<string> | null = null;
let _jwtExpiresAt = 0;
async function getApnsJwt(teamId: string, keyId: string, p8Pem: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (_jwtPromise && _jwtExpiresAt - now > 300) return _jwtPromise;
  _jwtPromise = (async () => {
    const header = { alg: "ES256", kid: keyId, typ: "JWT" };
    const claims = { iss: teamId, iat: now };
    const headerB64 = base64UrlEncode(JSON.stringify(header));
    const claimsB64 = base64UrlEncode(JSON.stringify(claims));
    const data = new TextEncoder().encode(`${headerB64}.${claimsB64}`);
    const key = await importP8Key(p8Pem);
    const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, data);
    return `${headerB64}.${claimsB64}.${base64UrlEncode(sig)}`;
  })();
  _jwtExpiresAt = now + 3300;
  return _jwtPromise;
}

// ──────────────────── 발송 ────────────────────

interface SendTarget {
  player_id: string;
  display_name: string;
  token: string;
  device_type: string;
  bundle_id?: string;
}

async function sendBackgroundPush(
  cfg: { host: string; teamId: string; keyId: string; p8Pem: string; bundleId: string },
  target: SendTarget,
): Promise<{ player_id: string; ok: boolean; reason?: string }> {
  const jwt = await getApnsJwt(cfg.teamId, cfg.keyId, cfg.p8Pem);
  const url = `https://${cfg.host}/3/device/${target.token}`;
  const payload = {
    aps: { "content-available": 1 },
    kind: "morning_sync",
  };
  try {
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        "authorization": `bearer ${jwt}`,
        "apns-topic": target.bundle_id ?? cfg.bundleId,
        "apns-push-type": "background",
        "apns-priority": "5",
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (resp.ok) return { player_id: target.player_id, ok: true };
    const body = await resp.text().catch(() => "");
    let reason = `HTTP ${resp.status}`;
    try { const j = JSON.parse(body); if (j.reason) reason = j.reason; } catch { /* */ }
    return { player_id: target.player_id, ok: false, reason };
  } catch (e) {
    return { player_id: target.player_id, ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

// ──────────────────── Deno.serve ────────────────────

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const apnsTeamId = Deno.env.get("APNS_TEAM_ID");
  const apnsKeyId = Deno.env.get("APNS_KEY_ID");
  const apnsP8 = Deno.env.get("APNS_P8_KEY");
  const apnsBundle = Deno.env.get("APNS_BUNDLE_ID") ?? "com.sitng13.StriveSync2026";
  const apnsHost = Deno.env.get("APNS_HOST") ?? "api.push.apple.com";

  if (!supabaseUrl || !serviceKey) return json({ ok: false, error: "missing_supabase_env" }, 500);
  if (!apnsTeamId || !apnsKeyId || !apnsP8) return json({ ok: false, error: "missing_apns_env" }, 500);

  let body: { team_id?: string } = {};
  try { body = await req.json(); } catch { /* 빈 바디 허용 */ }

  const supa = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  // 활성 iOS device_tokens — 2단계 쿼리 (FK 없이도 작동)
  // 1) device_tokens 조회
  const { data: tokRows, error: tokErr } = await supa
    .from("device_tokens")
    .select("token, device_type, bundle_id, player_id")
    .eq("device_type", "ios")
    .not("token", "is", null);
  if (tokErr) return json({ ok: false, error: "query_failed", message: tokErr.message }, 500);

  if (!tokRows || tokRows.length === 0) {
    return json({ ok: true, sent: 0, failed: 0, message: "no_ios_device_tokens" }, 200);
  }

  // 2) 해당 player_id 들로 players 조회
  const playerIds = Array.from(new Set(tokRows.map((r: any) => r.player_id).filter(Boolean)));
  let pQuery = supa.from("players")
    .select("id, display_name, team_id, pending_approval")
    .in("id", playerIds);
  if (body.team_id) pQuery = pQuery.eq("team_id", body.team_id);

  const { data: pRows, error: pErr } = await pQuery;
  if (pErr) return json({ ok: false, error: "query_failed", message: pErr.message }, 500);

  const playerMap = new Map<string, any>();
  for (const p of (pRows || [])) {
    if (!p.pending_approval) playerMap.set(p.id, p);
  }

  const targets: SendTarget[] = tokRows
    .map((r: any) => {
      const p = playerMap.get(r.player_id);
      if (!p) return null;
      return {
        player_id: p.id,
        display_name: p.display_name,
        token: r.token,
        device_type: r.device_type,
        bundle_id: r.bundle_id,
      };
    })
    .filter(Boolean) as SendTarget[];

  if (targets.length === 0) {
    return json({ ok: true, sent: 0, failed: 0, message: "no_active_ios_devices" }, 200);
  }

  const cfg = { host: apnsHost, teamId: apnsTeamId, keyId: apnsKeyId, p8Pem: apnsP8, bundleId: apnsBundle };

  // 배치 20개씩 병렬
  const results: { player_id: string; ok: boolean; reason?: string }[] = [];
  const BATCH = 20;
  for (let i = 0; i < targets.length; i += BATCH) {
    const chunk = targets.slice(i, i + BATCH);
    const r = await Promise.all(chunk.map((t) => sendBackgroundPush(cfg, t)));
    results.push(...r);
  }

  const sent = results.filter((r) => r.ok).length;
  return json({
    ok: true,
    target_count: targets.length,
    sent,
    failed: targets.length - sent,
    results: results.filter((r) => !r.ok), // 성공은 간략화
  }, 200);
});
