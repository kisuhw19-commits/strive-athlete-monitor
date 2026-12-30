// Strive Monitor — whoop-oauth-callback Edge Function
//
// WHOOP OAuth 2.0 authorization code → access_token + refresh_token 교환 후 whoop_connections 에 저장.
//
// 호출 패턴 1 (웹 redirect — iOS Safari ASWebAuthenticationSession 으로 code 캡처):
//   GET /functions/v1/whoop-oauth-callback?code=XXX&state=<일회용 번호, 빌드 55 까지는 user_jwt>
//   → 교환 후 HTML 페이지 리턴 (deep link com.sitng13.strivesync://whoop-callback?ok=1 로 이동)
//
// 호출 패턴 2 (앱이 직접 POST — 선수 JWT 로):
//   POST /functions/v1/whoop-oauth-callback
//   Authorization: Bearer <user_jwt>
//   body: { code: "XXX", redirect_uri: "com.sitng13.strivesync://whoop-callback" }
//
// 환경변수:
//   WHOOP_CLIENT_ID, WHOOP_CLIENT_SECRET
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.46.1";
import { isLinkState } from "./state.ts";

const WHOOP_TOKEN_URL = "https://api.prod.whoop.com/oauth/oauth2/token";
const DEFAULT_REDIRECT_APP = "com.sitng13.strivesync://whoop-callback";

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope?: string;
  token_type?: string;
}

function json(body: unknown, status: number, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

/** 연결하지 못했을 때 선수에게 보이는 화면 */
function page(title: string, text: string, status: number): Response {
  return new Response(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="font-family:-apple-system,sans-serif;text-align:center;padding:40px 20px;background:#0F172A;color:#F1F5F9"><h1 style="font-size:18px">${title}</h1><p style="color:#94A3B8;font-size:14px">${text}</p>
<a href="${DEFAULT_REDIRECT_APP}?ok=0" style="display:inline-block;margin-top:16px;padding:12px 24px;background:#10B981;color:#fff;border-radius:10px;text-decoration:none;font-weight:600">앱으로 돌아가기</a></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

async function exchangeCode(code: string, redirectUri: string, clientId: string, clientSecret: string): Promise<TokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    client_secret: clientSecret,
  });
  const r = await fetch(WHOOP_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!r.ok) {
    throw new Error(`whoop_token_exchange_failed: ${r.status} ${await r.text()}`);
  }
  return await r.json();
}

Deno.serve(async (req: Request): Promise<Response> => {
  const url = new URL(req.url);
  const clientId = Deno.env.get("WHOOP_CLIENT_ID");
  const clientSecret = Deno.env.get("WHOOP_CLIENT_SECRET");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!clientId || !clientSecret) return json({ ok: false, error: "missing_whoop_env" }, 500);
  if (!supabaseUrl || !serviceKey) return json({ ok: false, error: "missing_supabase_env" }, 500);

  try {
    let code: string | null = null;
    let userJwt: string | null = null;
    let redirectUri: string | null = null;

    if (req.method === "GET") {
      // 웹 redirect 흐름
      code = url.searchParams.get("code");
      userJwt = url.searchParams.get("state");  // 일회용 번호 또는 user_jwt
      redirectUri = url.searchParams.get("redirect_uri")
        ?? `${supabaseUrl}/functions/v1/whoop-oauth-callback`;
    } else if (req.method === "POST") {
      const authHeader = req.headers.get("authorization");
      userJwt = authHeader?.replace(/^Bearer\s+/i, "") ?? null;
      const body = await req.json().catch(() => ({}));
      code = body.code ?? null;
      redirectUri = body.redirect_uri ?? DEFAULT_REDIRECT_APP;
    } else {
      return json({ ok: false, error: "method_not_allowed" }, 405);
    }

    if (!code) return json({ ok: false, error: "missing_code" }, 400);
    if (!userJwt) return json({ ok: false, error: "missing_user_jwt" }, 401);
    if (!redirectUri) return json({ ok: false, error: "missing_redirect_uri" }, 400);

    // 1) state → player_id. 빌드 56 부터는 일회용 번호(whoop-link.sql), 55 까지는 user JWT
    const supaService = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
    let pid: string | null = null;
    if (req.method === "GET" && isLinkState(userJwt)) {
      const { data, error } = await supaService.rpc("use_whoop_link", { p_state: userJwt });
      if (error) throw new Error("use_whoop_link_failed");
      pid = data ?? null;
      if (!pid) return page("연결 시간이 지났어요", "앱으로 돌아가 WHOOP 연결하기를 다시 눌러 주세요.", 403);
    } else {
      const supaUser = createClient(supabaseUrl, serviceKey, {
        global: { headers: { Authorization: `Bearer ${userJwt}` } },
        auth: { persistSession: false },
      });
      const { data, error } = await supaUser.rpc("get_my_player_id");
      if (error || !data) return json({ ok: false, error: "no_player_mapping", message: error?.message }, 403);
      pid = data;
    }

    // 2) 동의하지 않은 선수는 WHOOP 에서 토큰을 받기 전에 멈춘다 (supabase/consent.sql)
    const { data: blocked, error: consentErr } = await supaService.rpc("consent_blocked_players", { p_player_ids: [pid] });
    if (consentErr || !Array.isArray(blocked)) return json({ ok: false, error: "consent_check_failed", message: "동의 상태를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요." }, 503);
    if (blocked.length) return json({ ok: false, error: "consent_required", message: "개인정보 이용에 동의한 뒤 WHOOP을 연결해 주세요." }, 403);

    // 3) code → token 교환
    const tok = await exchangeCode(code, redirectUri, clientId, clientSecret);

    // 4) WHOOP 프로필 조회 (whoop_user_id 저장)
    let whoopUserId: string | null = null;
    try {
      const profResp = await fetch("https://api.prod.whoop.com/developer/v1/user/profile/basic", {
        headers: { "authorization": `Bearer ${tok.access_token}` },
      });
      if (profResp.ok) {
        const prof = await profResp.json();
        whoopUserId = String(prof.user_id ?? prof.id ?? "");
      }
    } catch { /* optional */ }

    // 5) whoop_connections upsert (service_role)
    const expiresAt = new Date(Date.now() + tok.expires_in * 1000).toISOString();
    const { error: upErr } = await supaService.from("whoop_connections").upsert({
      player_id: pid,
      whoop_user_id: whoopUserId,
      access_token: tok.access_token,
      refresh_token: tok.refresh_token,
      token_expires_at: expiresAt,
      scopes: tok.scope,
      connected_at: new Date().toISOString(),
      last_pull_error: null,
    }, { onConflict: "player_id" });
    if (upErr) return json({ ok: false, error: "db_upsert_failed", message: upErr.message }, 500);

    // 6) 응답: GET 이면 HTML (앱으로 돌아가기 링크) / POST 이면 JSON
    if (req.method === "GET") {
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>WHOOP 연결 완료</title>
<style>body{font-family:-apple-system,sans-serif;text-align:center;padding:40px 20px;background:#0F172A;color:#F1F5F9}
.c{max-width:420px;margin:auto;background:#1E293B;padding:28px;border-radius:14px}
.ok{font-size:48px;margin-bottom:10px}h1{font-size:18px;margin:8px 0}p{color:#94A3B8;font-size:13px}
a.btn{display:inline-block;margin-top:16px;padding:12px 24px;background:#10B981;color:white;border-radius:10px;text-decoration:none;font-weight:600}</style></head>
<body><div class="c"><div class="ok">✅</div><h1>WHOOP 연결 완료</h1>
<p>앱이 매일 아침 자동으로<br/>WHOOP 데이터를 가져옵니다.</p>
<a class="btn" href="${DEFAULT_REDIRECT_APP}?ok=1">앱으로 돌아가기</a>
<p style="margin-top:14px;font-size:11px">자동으로 돌아가지 않으면 위 버튼을 누르세요.</p></div>
<script>setTimeout(function(){location.href='${DEFAULT_REDIRECT_APP}?ok=1'},800)</script></body></html>`;
      return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    return json({ ok: true, player_id: pid, whoop_user_id: whoopUserId }, 200);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return json({ ok: false, error: "server_error", message: msg }, 500);
  }
});
