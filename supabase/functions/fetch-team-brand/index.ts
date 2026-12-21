// fetch-team-brand — 구단 홈페이지 URL 에서 로고/색상/팀명 자동 추출
//
// 호출: POST /functions/v1/fetch-team-brand
//   body: { url: "https://fcseoul.com" }
//   response: { ok, logo_url, primary_color, team_name, favicon_url }
//
// 관리자만 호출 (JWT 검증 후 email = kisuhw19@gmail.com 체크)

const ADMIN_EMAIL = "kisuhw19@gmail.com";

interface BrandResult {
  ok: boolean;
  url?: string;
  logo_url?: string;
  favicon_url?: string;
  primary_color?: string;
  team_name?: string;
  error?: string;
  message?: string;
}

function cors(origin: string | null): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin ?? "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function json(body: BrandResult, status: number, h: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...h },
  });
}

async function verifyAdmin(authHeader: string | null): Promise<boolean> {
  const jwt = authHeader?.replace(/^Bearer\s+/i, "") ?? "";
  if (!jwt) return false;
  try {
    // JWT payload decode (verify 안 하고 email 만 확인 — Supabase 가 이미 route 레벨에서 validate)
    const parts = jwt.split(".");
    if (parts.length !== 3) return false;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return (payload.email ?? "").toLowerCase() === ADMIN_EMAIL;
  } catch {
    return false;
  }
}

function absolutize(base: URL, maybeRel: string): string {
  try { return new URL(maybeRel, base).toString(); } catch { return maybeRel; }
}

function extract(html: string, baseUrl: URL): Omit<BrandResult, "ok"> {
  const result: Omit<BrandResult, "ok"> = {};

  // 1. 팀명 — og:site_name > og:title > <title>
  let m = html.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i);
  if (!m) m = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  if (!m) m = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (m) result.team_name = m[1].trim().slice(0, 80);

  // 2. 로고 — og:image > apple-touch-icon > icon
  m = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
  if (m) result.logo_url = absolutize(baseUrl, m[1]);
  if (!result.logo_url) {
    m = html.match(/<link[^>]+rel=["']apple-touch-icon["'][^>]+href=["']([^"']+)["']/i);
    if (m) result.logo_url = absolutize(baseUrl, m[1]);
  }
  if (!result.logo_url) {
    m = html.match(/<link[^>]+rel=["'](?:shortcut )?icon["'][^>]+href=["']([^"']+)["']/i);
    if (m) result.logo_url = absolutize(baseUrl, m[1]);
  }
  // favicon fallback
  result.favicon_url = absolutize(baseUrl, "/favicon.ico");

  // 3. 색상 — theme-color
  m = html.match(/<meta[^>]+name=["']theme-color["'][^>]+content=["']([^"']+)["']/i);
  if (m) {
    const c = m[1].trim();
    // #RRGGBB 또는 #RGB 형식
    if (/^#[0-9a-fA-F]{3,8}$/.test(c)) result.primary_color = c;
    else if (/^rgb\(/.test(c)) {
      // rgb(r, g, b) → hex
      const nums = c.match(/\d+/g);
      if (nums && nums.length >= 3) {
        result.primary_color = "#" + nums.slice(0, 3).map((n) => parseInt(n, 10).toString(16).padStart(2, "0")).join("");
      }
    }
  }

  return result;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const origin = req.headers.get("origin");
  const h = cors(origin);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, h);

  if (!(await verifyAdmin(req.headers.get("authorization")))) {
    return json({ ok: false, error: "forbidden" }, 403, h);
  }

  let body: { url?: string };
  try { body = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, h); }
  const rawUrl = (body.url || "").trim();
  if (!rawUrl) return json({ ok: false, error: "missing_url" }, 400, h);

  // URL 정규화 + SSRF 방어 (http/https 만)
  let url: URL;
  try { url = new URL(rawUrl.startsWith("http") ? rawUrl : `https://${rawUrl}`); } catch {
    return json({ ok: false, error: "invalid_url" }, 400, h);
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    return json({ ok: false, error: "bad_protocol" }, 400, h);
  }
  // localhost / 내부망 차단
  if (/^(localhost|127\.|10\.|192\.168\.|0\.|169\.254\.)/.test(url.hostname)) {
    return json({ ok: false, error: "private_host_blocked" }, 400, h);
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const resp = await fetch(url.toString(), {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (StriveMonitor/1.0 brand-fetcher)",
        "Accept": "text/html,application/xhtml+xml",
      },
      redirect: "follow",
    });
    clearTimeout(timer);
    if (!resp.ok) return json({ ok: false, error: "fetch_failed", message: `HTTP ${resp.status}` }, 502, h);
    const html = (await resp.text()).slice(0, 500_000);   // 500KB 상한
    const extracted = extract(html, url);
    return json({ ok: true, url: url.toString(), ...extracted }, 200, h);
  } catch (e) {
    return json({ ok: false, error: "fetch_error", message: e instanceof Error ? e.message : String(e) }, 502, h);
  }
});
