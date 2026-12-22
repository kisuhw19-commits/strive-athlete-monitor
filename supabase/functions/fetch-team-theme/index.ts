// fetch-team-theme — 구단 홈페이지 스크린샷 → Claude Vision → 11-slot 색상 JSON
//
// 흐름:
//   1. microlink.io 스크린샷 API (무료 tier) 로 홈페이지 캡처
//   2. Claude Vision (claude-sonnet-4-6) 에 이미지 전달
//      - 구단 primary/secondary/tertiary 3컬러 파악 후 11-slot 역할 배분
//   3. { ok, logo_url, theme } 반환
//
// 호출: POST /functions/v1/fetch-team-theme   body: { url }
// 응답: { ok, logo_url, theme: { topbar_bg, topbar_border, brand_bar, section_bar,
//                                 active_tab, player_accent, button_bg,
//                                 page_bg, card_bg, topbar_text, body_text } }
//
// 관리자만 (kisuhw19@gmail.com JWT) 호출. Verify JWT OFF 전제.
// Secrets: ANTHROPIC_API_KEY

const ADMIN_EMAIL = "kisuhw19@gmail.com";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const CLAUDE_MODEL = "claude-sonnet-4-6";
const MICROLINK_URL = "https://api.microlink.io";

interface ThemeResult {
  ok: boolean;
  url?: string;
  logo_url?: string;
  theme?: Record<string, string>;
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

function json(body: ThemeResult, status: number, h: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...h },
  });
}

function verifyAdmin(authHeader: string | null): boolean {
  const jwt = authHeader?.replace(/^Bearer\s+/i, "") ?? "";
  if (!jwt) return false;
  try {
    const parts = jwt.split(".");
    if (parts.length !== 3) return false;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return (payload.email ?? "").toLowerCase() === ADMIN_EMAIL;
  } catch {
    return false;
  }
}

// 큰 Uint8Array → base64 (스택 오버플로우 방지 — 32KB 단위 chunk)
function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
  }
  return btoa(binary);
}

const PROMPT = `이 스포츠 구단 홈페이지 스크린샷을 보고 아래 지침대로 11-slot 테마를 만들어줘.

## 1단계 — 구단의 공식 컬러 3개 파악
- **primary**: 가장 많이 쓰이고 구단의 아이덴티티를 대표하는 메인 컬러 (로고/유니폼 베이스)
- **secondary**: 보조로 자주 쓰이는 컬러
- **tertiary**: 강조/포인트로 쓰이는 컬러 (경계선·버튼·하이라이트에 자주 등장)

## 2단계 — 역할 배분 원칙
- **page_bg** = primary (본문 전체를 구단 메인 컬러로 채움 — 가장 넓은 면적)
- **card_bg** = primary 보다 **명도 15~25% 차이** 나는 톤 (page_bg 와 반드시 눈에 띄게 구분되어야 함 — 너무 비슷하면 카드 경계 안 보임)
  · 어두운 primary → card_bg 는 더 밝게 (한 단계 lighten)
  · 밝은 primary → card_bg 는 더 어둡게 (한 단계 darken)
- **topbar_bg** = secondary (상단 토픠에 보조 컬러)
- **topbar_border**, **brand_bar**, **section_bar**, **active_tab**, **player_accent**, **button_bg** = tertiary 중심 (포인트·강조)
  · 단조로움 피하기 위해 일부는 secondary 와 tertiary 섞어도 됨
- **topbar_text** = topbar_bg 대비 가독성 확보 (어두운 배경 → 밝은 글자 #F2F4F7, 밝은 배경 → 어두운 글자 #0F172A)
- **body_text** = card_bg/page_bg 대비 가독성 확보 (같은 규칙)

## 출력 포맷 — JSON 하나만, 주석/설명 없이
{
  "topbar_bg":      "#RRGGBB",
  "topbar_border":  "#RRGGBB",
  "brand_bar":      "#RRGGBB",
  "section_bar":    "#RRGGBB",
  "active_tab":     "#RRGGBB",
  "player_accent":  "#RRGGBB",
  "button_bg":      "#RRGGBB",
  "page_bg":        "#RRGGBB",
  "card_bg":        "#RRGGBB",
  "topbar_text":    "#RRGGBB",
  "body_text":      "#RRGGBB"
}`;

Deno.serve(async (req: Request): Promise<Response> => {
  const origin = req.headers.get("origin");
  const h = cors(origin);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, h);
  if (!verifyAdmin(req.headers.get("authorization"))) {
    return json({ ok: false, error: "forbidden" }, 403, h);
  }

  const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!anthropicKey) return json({ ok: false, error: "missing_anthropic_key" }, 500, h);

  let body: { url?: string };
  try { body = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, h); }
  const rawUrl = (body.url || "").trim();
  if (!rawUrl) return json({ ok: false, error: "missing_url" }, 400, h);

  // URL 정규화 + SSRF 방어
  let targetUrl: URL;
  try {
    targetUrl = new URL(rawUrl.startsWith("http") ? rawUrl : `https://${rawUrl}`);
  } catch {
    return json({ ok: false, error: "invalid_url" }, 400, h);
  }
  if (!["http:", "https:"].includes(targetUrl.protocol)) {
    return json({ ok: false, error: "bad_protocol" }, 400, h);
  }
  if (/^(localhost|127\.|10\.|192\.168\.|0\.|169\.254\.)/.test(targetUrl.hostname)) {
    return json({ ok: false, error: "private_host_blocked" }, 400, h);
  }

  try {
    // ───── 1) microlink 스크린샷 (무료 tier — 기본 파라미터만)
    const mlQs = new URLSearchParams({
      url: targetUrl.toString(),
      screenshot: "true",
      meta: "true",
    });
    const mlResp = await fetch(`${MICROLINK_URL}/?${mlQs.toString()}`, {
      headers: { Accept: "application/json" },
    });
    if (!mlResp.ok) {
      const errBody = await mlResp.text().catch(() => "");
      return json({
        ok: false,
        error: "screenshot_failed",
        message: `microlink HTTP ${mlResp.status}: ${errBody.slice(0, 200)}`,
      }, 502, h);
    }
    const ml = await mlResp.json();
    const shotUrl: string | undefined = ml?.data?.screenshot?.url;
    const logoUrl: string | null = ml?.data?.logo?.url || ml?.data?.image?.url || null;
    if (!shotUrl) {
      return json({ ok: false, error: "no_screenshot", message: JSON.stringify(ml).slice(0, 300) }, 502, h);
    }

    // ───── 2) 스크린샷 → base64
    const imgResp = await fetch(shotUrl);
    if (!imgResp.ok) {
      return json({ ok: false, error: "screenshot_fetch_failed", message: `HTTP ${imgResp.status}` }, 502, h);
    }
    const bytes = new Uint8Array(await imgResp.arrayBuffer());
    const b64 = uint8ToBase64(bytes);
    const mediaType = imgResp.headers.get("content-type")?.split(";")[0] || "image/png";

    // ───── 3) Claude Vision 호출
    const aResp = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: {
        "x-api-key": anthropicKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: CLAUDE_MODEL,
        max_tokens: 500,
        messages: [{
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType, data: b64 } },
            { type: "text", text: PROMPT },
          ],
        }],
      }),
    });
    if (!aResp.ok) {
      const errText = await aResp.text().catch(() => "");
      return json({
        ok: false,
        error: "claude_failed",
        message: `HTTP ${aResp.status}: ${errText.slice(0, 300)}`,
      }, 502, h);
    }
    const aJson = await aResp.json();
    const text: string = (aJson?.content?.[0]?.text || "").trim();

    // JSON 추출
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) {
      return json({ ok: false, error: "no_json_in_response", message: text.slice(0, 300) }, 502, h);
    }
    let theme: Record<string, string>;
    try {
      theme = JSON.parse(m[0]);
    } catch (e) {
      return json({ ok: false, error: "json_parse_failed", message: e instanceof Error ? e.message : String(e) }, 502, h);
    }

    return json({ ok: true, url: targetUrl.toString(), logo_url: logoUrl, theme }, 200, h);
  } catch (e) {
    return json({
      ok: false,
      error: "server_error",
      message: e instanceof Error ? e.message : String(e),
    }, 502, h);
  }
});
