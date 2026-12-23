// Strive Monitor — morning-sync-push Edge Function
// DB 예약(morning-schedule.sql)이 선수 현지 아침에 호출: 해당 선수에게 silent push → 앱이 백그라운드에서 깨어나 HealthKit 백필.
//
// 호출 방식:
//   POST /functions/v1/morning-sync-push
//   x-cron-secret: <DB 예약 비밀값>  또는  Authorization: Bearer <SERVICE_ROLE_KEY>
//   body: { player_ids?, team_id?, kind? }  (player_ids·team_id 생략 시 모든 활성 선수)
//     kind "remind" = 화면에 뜨는 미입력 알림. player_ids 가 꼭 있어야 한다. 그 외 = 보이지 않는 깨우기 신호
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
import { isServerCaller, requestedPlayers } from "../_shared/cron-auth.ts";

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

// ──────────────────── FCM HTTP v1 (Android) ────────────────────

interface ServiceAccount {
  project_id: string;
  private_key: string;
  client_email: string;
  token_uri?: string;
}

const REMIND = {
  title: "오늘 컨디션을 알려주세요",
  body: "훈련 전에 코치가 확인해요. 앱에서 컨디션 입력을 눌러 주세요.",
};
const REMIND_TTL_SEC = 2 * 3600; // 꺼져 있던 휴대폰에 한참 뒤 뜨지 않게

async function importPkcs8RsaKey(pem: string): Promise<CryptoKey> {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return await crypto.subtle.importKey(
    "pkcs8", bytes, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"],
  );
}

let _fcmTokenCache: { token: string; expiresAt: number } | null = null;
async function getFcmAccessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (_fcmTokenCache && _fcmTokenCache.expiresAt - now > 300) return _fcmTokenCache.token;

  const tokenUri = sa.token_uri ?? "https://oauth2.googleapis.com/token";
  const header = { alg: "RS256", typ: "JWT" };
  const claims = {
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: tokenUri,
    iat: now,
    exp: now + 3600,
  };
  const headerB64 = base64UrlEncode(JSON.stringify(header));
  const claimsB64 = base64UrlEncode(JSON.stringify(claims));
  const data = new TextEncoder().encode(`${headerB64}.${claimsB64}`);
  const key = await importPkcs8RsaKey(sa.private_key);
  const sig = await crypto.subtle.sign({ name: "RSASSA-PKCS1-v1_5" }, key, data);
  const jwt = `${headerB64}.${claimsB64}.${base64UrlEncode(sig)}`;

  const tokenResp = await fetch(tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  if (!tokenResp.ok) {
    throw new Error(`fcm oauth failed: ${tokenResp.status} ${await tokenResp.text()}`);
  }
  const j = await tokenResp.json();
  _fcmTokenCache = { token: j.access_token, expiresAt: now + (j.expires_in ?? 3600) };
  return j.access_token;
}

async function sendFcmPush(
  accessToken: string,
  projectId: string,
  target: SendTarget,
  remind: boolean,
): Promise<{ player_id: string; ok: boolean; reason?: string }> {
  const url = `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`;
  // data-only message (silent) → FcmService.onMessageReceived 호출
  const payload = {
    message: remind
      ? {
        token: target.token,
        notification: REMIND,
        data: { kind: "wellness_reminder" },
        android: { priority: "HIGH" as const, ttl: `${REMIND_TTL_SEC}s` },
      }
      : {
        token: target.token,
        data: { kind: "morning_sync" },
        android: { priority: "HIGH" as const },
      },
  };
  try {
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        "authorization": `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (resp.ok) return { player_id: target.player_id, ok: true };
    const body = await resp.text().catch(() => "");
    let reason = `HTTP ${resp.status}`;
    try {
      const j = JSON.parse(body);
      if (j.error?.message) reason = j.error.message;
    } catch { /* */ }
    return { player_id: target.player_id, ok: false, reason };
  } catch (e) {
    return { player_id: target.player_id, ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

// ──────────────────── APNs 발송 ────────────────────

interface SendTarget {
  player_id: string;
  display_name: string;
  token: string;
  device_type: string;
  bundle_id?: string;
}

async function sendApnsPush(
  cfg: { host: string; teamId: string; keyId: string; p8Pem: string; bundleId: string },
  target: SendTarget,
  remind: boolean,
): Promise<{ player_id: string; ok: boolean; reason?: string }> {
  const jwt = await getApnsJwt(cfg.teamId, cfg.keyId, cfg.p8Pem);
  const url = `https://${cfg.host}/3/device/${target.token}`;
  const payload = remind
    ? { aps: { alert: REMIND, sound: "default" }, kind: "wellness_reminder" }
    : { aps: { "content-available": 1 }, kind: "morning_sync" };
  try {
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        "authorization": `bearer ${jwt}`,
        "apns-topic": target.bundle_id ?? cfg.bundleId,
        "apns-push-type": remind ? "alert" : "background",
        "apns-priority": remind ? "10" : "5",
        ...(remind ? { "apns-expiration": String(Math.floor(Date.now() / 1000) + REMIND_TTL_SEC) } : {}),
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

  const supa = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });
  if (!await isServerCaller(req, supa, serviceKey)) return json({ ok: false, error: "forbidden" }, 403);
  if (!apnsTeamId || !apnsKeyId || !apnsP8) return json({ ok: false, error: "missing_apns_env" }, 500);

  let body: { team_id?: string; player_ids?: string[]; kind?: string } = {};
  try { body = await req.json(); } catch { /* 빈 바디 허용 */ }
  const only = requestedPlayers(body);
  const remind = body.kind === "remind";
  // 화면에 뜨는 알림을 실수로 전체 선수에게 보내지 않는다
  if (remind && !only) return json({ ok: false, error: "player_ids_required" }, 400);

  // 활성 iOS device_tokens — 2단계 쿼리 (FK 없이도 작동)
  // 1) device_tokens 조회
  let tQuery = supa
    .from("device_tokens")
    .select("token, device_type, bundle_id, player_id")
    .in("device_type", ["ios", "android"])
    .not("token", "is", null);
  if (only) tQuery = tQuery.in("player_id", only);
  const { data: tokRows, error: tokErr } = await tQuery;
  if (tokErr) return json({ ok: false, error: "query_failed", message: tokErr.message }, 500);

  if (!tokRows || tokRows.length === 0) {
    return json({ ok: true, sent: 0, failed: 0, message: "no_device_tokens" }, 200);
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

  // iOS 는 APNs, Android 는 FCM
  const iosTargets = targets.filter((t) => t.device_type === "ios");
  const androidTargets = targets.filter((t) => t.device_type === "android");

  const results: { player_id: string; ok: boolean; reason?: string; platform?: string }[] = [];
  const BATCH = 20;

  // iOS APNs
  for (let i = 0; i < iosTargets.length; i += BATCH) {
    const chunk = iosTargets.slice(i, i + BATCH);
    const r = await Promise.all(chunk.map((t) => sendApnsPush(cfg, t, remind)));
    results.push(...r.map((x) => ({ ...x, platform: "ios" })));
  }

  // Android FCM
  if (androidTargets.length > 0) {
    const fcmSaJson = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON");
    if (!fcmSaJson) {
      for (const t of androidTargets) {
        results.push({ player_id: t.player_id, ok: false, reason: "missing_fcm_env", platform: "android" });
      }
    } else {
      try {
        const sa = JSON.parse(fcmSaJson);
        const accessToken = await getFcmAccessToken(sa);
        const projectId = sa.project_id;
        for (let i = 0; i < androidTargets.length; i += BATCH) {
          const chunk = androidTargets.slice(i, i + BATCH);
          const r = await Promise.all(chunk.map((t) => sendFcmPush(accessToken, projectId, t, remind)));
          results.push(...r.map((x) => ({ ...x, platform: "android" })));
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        for (const t of androidTargets) {
          results.push({ player_id: t.player_id, ok: false, reason: `fcm_error: ${msg}`, platform: "android" });
        }
      }
    }
  }

  const sent = results.filter((r) => r.ok).length;
  return json({
    ok: true,
    target_count: targets.length,
    sent,
    failed: targets.length - sent,
    // 공개 로그에 남을 수 있어 선수 ID 없이 실패 이유만
    errors: [...new Set(results.filter((r) => !r.ok).map((r) => `${r.platform} ${r.reason}`))],
  }, 200);
});
