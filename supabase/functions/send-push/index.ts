// Strive Monitor — send-push Edge Function
// 코치가 호출: 선수 휴대폰에 화면 알림을 보낸다. iPhone 은 APNs, 안드로이드는 FCM (_shared/fcm.ts).
//
// 환경변수 (Supabase secrets):
//   APNS_TEAM_ID       — Apple Developer Team ID (10자, 예: TPPUDML9SA)
//   APNS_KEY_ID        — APNs Key ID (10자, 예: UH9946492X)
//   APNS_P8_KEY        — .p8 PEM 전체 내용 (BEGIN PRIVATE KEY 포함)
//   APNS_BUNDLE_ID     — 앱 Bundle ID (com.sitng13.StriveSync2026)
//   APNS_HOST          — api.push.apple.com (Production, 기본)
//                       또는 api.sandbox.push.apple.com (Sandbox)
//   FCM_SERVICE_ACCOUNT_JSON      ← 안드로이드. morning-sync-push 와 같은 값
//   SUPABASE_URL                  ← 자동 주입
//   SUPABASE_SERVICE_ROLE_KEY     ← 자동 주입 (RPC 호출용)
//
// 라우트:
//   POST /functions/v1/send-push
//     body: { team_id, title?, body?, target?: "missing_input" | string[] }
//
// 흐름:
//   1. JWT 검증 (코치 role)
//   2. target 에 따라 토큰 조회
//      - "missing_input" (기본): get_missing_input_tokens RPC
//      - string[]: get_player_tokens(player_ids) — 특정 선수 지정
//   3. APNs JWT 생성 (ES256, 1h TTL)
//   4. 각 토큰에 HTTP/2 POST (병렬)
//   5. 결과 집계

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.46.1";
import { fcmSender } from "../_shared/fcm.ts";

// ─────────────────────────────────────────────────────────────
// APNs JWT (ES256)
// ─────────────────────────────────────────────────────────────

function base64UrlEncode(input: ArrayBuffer | Uint8Array | string): string {
  let bytes: Uint8Array;
  if (typeof input === "string") {
    bytes = new TextEncoder().encode(input);
  } else if (input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
  } else {
    bytes = input;
  }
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
    "pkcs8",
    pkcs8,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
}

/** APNs provider JWT (ES256). 1시간 TTL.
 *  병렬 요청 대비: Promise 로 캐시해서 첫 호출이 진행 중이면 나머지는 await.
 *  이 방식 아니면 batch 발송 시 TooManyProviderTokenUpdates 발생 (각 호출이 동시에 JWT 생성).
 */
let _jwtPromise: Promise<string> | null = null;
let _jwtExpiresAt = 0;
async function getApnsJwt(teamId: string, keyId: string, p8Pem: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (_jwtPromise && _jwtExpiresAt - now > 300) return _jwtPromise;

  _jwtPromise = (async () => {
    const header = { alg: "ES256", kid: keyId, typ: "JWT" };
    const payload = { iss: teamId, iat: now };
    const h = base64UrlEncode(JSON.stringify(header));
    const p = base64UrlEncode(JSON.stringify(payload));
    const data = new TextEncoder().encode(`${h}.${p}`);
    const key = await importP8Key(p8Pem);
    const sig = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      data,
    );
    return `${h}.${p}.${base64UrlEncode(sig)}`;
  })();
  _jwtExpiresAt = now + 3300;
  return _jwtPromise;
}

// ─────────────────────────────────────────────────────────────
// APNs 발송
// ─────────────────────────────────────────────────────────────

interface ApnsConfig {
  host: string;        // api.push.apple.com 또는 api.sandbox.push.apple.com
  teamId: string;
  keyId: string;
  p8Pem: string;
  bundleId: string;
}

interface SendTarget {
  player_id: string;
  display_name: string;
  device_type: "ios" | "android";
  token: string;
  bundle_id?: string | null;
}

interface SendResult {
  player_id: string;
  display_name: string;
  ok: boolean;
  status?: number;
  reason?: string;
}

async function sendOneApns(
  cfg: ApnsConfig,
  target: SendTarget,
  payload: unknown,
): Promise<SendResult> {
  const jwt = await getApnsJwt(cfg.teamId, cfg.keyId, cfg.p8Pem);
  const url = `https://${cfg.host}/3/device/${target.token}`;
  try {
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        "authorization": `bearer ${jwt}`,
        "apns-topic": target.bundle_id ?? cfg.bundleId,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (resp.ok) {
      return { player_id: target.player_id, display_name: target.display_name, ok: true, status: resp.status };
    }
    const body = await resp.text().catch(() => "");
    let reason = `HTTP ${resp.status}`;
    try {
      const j = JSON.parse(body);
      if (j.reason) reason = j.reason;
    } catch { /* ignore */ }
    return { player_id: target.player_id, display_name: target.display_name, ok: false, status: resp.status, reason };
  } catch (e) {
    return {
      player_id: target.player_id,
      display_name: target.display_name,
      ok: false,
      reason: e instanceof Error ? e.message : String(e),
    };
  }
}

// ─────────────────────────────────────────────────────────────
// Deno.serve
// ─────────────────────────────────────────────────────────────

function cors(origin: string | null): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin ?? "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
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

Deno.serve(async (req: Request): Promise<Response> => {
  const origin = req.headers.get("origin");
  const corsHeaders = cors(origin);

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, corsHeaders);
  }

  // JWT 추출 → service_role 로 Supabase 접근
  const authHeader = req.headers.get("authorization");
  const userJwt = authHeader?.replace(/^Bearer\s+/i, "") ?? "";
  if (!userJwt) {
    return json({ ok: false, error: "missing_auth" }, 401, corsHeaders);
  }

  // Env
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const apnsTeamId = Deno.env.get("APNS_TEAM_ID");
  const apnsKeyId = Deno.env.get("APNS_KEY_ID");
  const apnsP8 = Deno.env.get("APNS_P8_KEY");
  const apnsBundle = Deno.env.get("APNS_BUNDLE_ID") ?? "com.sitng13.StriveSync2026";
  const apnsHost = Deno.env.get("APNS_HOST") ?? "api.push.apple.com";

  if (!supabaseUrl || !serviceKey) {
    return json({ ok: false, error: "missing_supabase_env" }, 500, corsHeaders);
  }

  // Body
  let body: {
    team_id?: string;
    title?: string;
    body?: string;
    target?: "missing_input" | string[];
    dry_run?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "invalid_json" }, 400, corsHeaders);
  }
  const teamId = body.team_id;
  if (!teamId) {
    return json({ ok: false, error: "missing_team_id" }, 400, corsHeaders);
  }

  const title = body.title || "📝 세션 입력 알림";
  const alertBody = body.body || "오늘 세션을 아직 입력하지 않았어요. 지금 입력해주세요.";
  const target = body.target ?? "missing_input";

  // Supabase (user JWT 로 RPC 호출 → 코치 role 체크는 RPC 내부에서)
  const supaUser = createClient(supabaseUrl, serviceKey, {
    global: { headers: { Authorization: `Bearer ${userJwt}` } },
    auth: { persistSession: false },
  });

  // 타겟 토큰 조회
  let targets: SendTarget[] = [];
  if (target === "missing_input") {
    const { data, error } = await supaUser.rpc("get_missing_input_tokens", { p_team_id: teamId });
    if (error) return json({ ok: false, error: "rpc_failed", message: error.message }, 500, corsHeaders);
    if (!data?.ok) return json({ ok: false, error: data?.error ?? "rpc_error" }, 403, corsHeaders);
    targets = (data.targets ?? []) as SendTarget[];
  } else if (Array.isArray(target)) {
    const { data, error } = await supaUser.rpc("get_player_tokens", {
      p_team_id: teamId,
      p_player_ids: target,
    });
    if (error) return json({ ok: false, error: "rpc_failed", message: error.message }, 500, corsHeaders);
    if (!data?.ok) return json({ ok: false, error: data?.error ?? "rpc_error" }, 403, corsHeaders);
    targets = (data.targets ?? []) as SendTarget[];
  }


  if (body.dry_run) {
    return json({
      ok: true,
      dry_run: true,
      target_count: targets.length,
      targets: targets.map((t) => ({ player_id: t.player_id, display_name: t.display_name })),
    }, 200, corsHeaders);
  }

  if (targets.length === 0) {
    return json({ ok: true, sent: 0, failed: 0, results: [], message: "대상 선수 없음" }, 200, corsHeaders);
  }

  // APNs 설정
  const cfg: ApnsConfig = {
    host: apnsHost,
    teamId: apnsTeamId ?? "",
    keyId: apnsKeyId ?? "",
    p8Pem: apnsP8 ?? "",
    bundleId: apnsBundle,
  };

  const apnsPayload = {
    aps: {
      alert: { title, body: alertBody },
      sound: "default",
      "mutable-content": 1,
    },
    data: {
      type: "session_reminder",
      sent_at: new Date().toISOString(),
    },
  };

  // 병렬 발송 (한 번에 최대 20개씩 배치)
  const BATCH = 20;
  const results: SendResult[] = [];
  // 한쪽 설정이 없거나 틀려도 다른 쪽 휴대폰에는 보낸다
  const apnsReady = !!(apnsTeamId && apnsKeyId && apnsP8);
  const android = await fcmSender(Deno.env.get("FCM_SERVICE_ACCOUNT_JSON"));
  const sendOne = async (t: SendTarget): Promise<SendResult> => {
    const who = { player_id: t.player_id, display_name: t.display_name };
    if (t.device_type === "android") return { ...who, ...await android(t.token, title, alertBody) };
    return apnsReady ? await sendOneApns(cfg, t, apnsPayload) : { ...who, ok: false, reason: "missing_apns_env" };
  };
  for (let i = 0; i < targets.length; i += BATCH) {
    const chunk = targets.slice(i, i + BATCH);
    const chunkResults = await Promise.all(
      chunk.map(sendOne)
    );
    results.push(...chunkResults);
  }

  const sent = results.filter((r) => r.ok).length;
  const failed = results.length - sent;

  return json({
    ok: true,
    team_id: teamId,
    target_count: targets.length,
    sent,
    failed,
    results,
  }, 200, corsHeaders);
});
