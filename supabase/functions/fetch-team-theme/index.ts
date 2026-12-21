// fetch-team-theme — 구단 홈페이지 스크린샷 → Claude Vision → 7-slot 색상 JSON
//
// 흐름:
//   1. microlink.io 스크린샷 API 로 홈페이지 캡처
//   2. Claude Vision (claude-sonnet-4-5) 에 이미지 전달 → 7-slot hex 색 반환
//   3. 로고 URL + 7-slot theme 조합해서 응답
//
// 호출: POST /functions/v1/fetch-team-theme   body: { url }
// 응답: { ok, logo_url, theme: { topbar_bg, topbar_border, brand_bar, section_bar, active_tab, player_accent, button_bg } }
//
// 관리자만 (admin JWT) 호출.
// Secrets: ANTHROPIC_API_KEY (Supabase Dashboard → Edge Functions → Secrets)

const ADMIN_EMAIL = "kisuhw19@gmail.com";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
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

async function verifyAdmin(authHeader: string | null): Promise<boolean> {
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

Deno.serve(async (req: Request): Promise<Response> => {
  const origin = req.headers.get("origin");
  const h = cors(origin);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, h);
  if (!(await verifyAdmin(req.headers.get("authorization")))) {
    return json({ ok: false, error: "forbidden" }, 403, h);
  }

  const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!anthropicKey) return json({ ok: false, error: "missing_anthropic_key" }, 500, h);

  let body: { url?: string };
  try { body = await req.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, h); }
  const rawUrl = (body.url || "").trim();
  if (!rawUrl) return json({ ok: false, error: "missing_url" }, 400, h);

  let targetUrl: URL;
  try { targetUrl = new URL(rawUrl.startsWith("http") ? rawUrl : `https://${rawUrl}`); } catch {
    return json({ ok: false, error: "invalid_url" }, 400, h);
  }
  if (!["http:", "https:"].includes(targetUrl.protocol)) {
    return json({ ok: false, error: "bad_protocol" }, 400, h);
  }
  if (/^(localhost|127\.|10\.|192\.168\.|0\.|169\.254\.)/.test(targetUrl.hostname)) {
    return json({ ok: false, error: "private_host_blocked" }, 400, h);
  }

  try {
    // ───── 1) microlink 로 스크린샷 + og:image 동시 추출
    const mlQs = new URLSearchParams({
      url: targetUrl.toString(),
      screenshot: "true",
      meta: "true",
      "viewport.width": "1366",
      "viewport.height": "768",
      waitUntil: "networkidle0",
    });
    const mlResp = await fetch(`${MICROLINK_URL}/?${mlQs.toString()}`, {
      headers: { Accept: "application/json" },
    });
    if (!mlResp.ok) {
      return json({ ok: false, error: "screenshot_failed", message: `microlink HTTP ${mlResp.status}` }, 502, h);
    }
    const ml = await mlResp.json();
    const shotUrl = ml?.data?.screenshot?.url;
    const logoUrl = ml?.data?.logo?.url || ml?.data?.image?.url || null;
    if (!shotUrl) {
      return json({ ok: false, error: "no_screenshot" }, 502, h);
    }

    // ───── 2) 스크린샷 → base64 (Claude 입력)
    const imgResp = await fetch(shotUrl);
    if (!imgResp.ok) return json({ ok: false, error: "screenshot_fetch_failed" }, 502, h);
    const buf = new Uint8Array(await imgResp.arrayBuffer());
    // 큰 이미지 (수십만 바이트) 스택 오버플로우 방지 — 32KB 단위 chunk
    let binary = "";
    const CHUNK = 0x8000;
    for (let i = 0; i < buf.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, Array.from(buf.subarray(i, i + CHUNK)));
    }
    const b64 = btoa(binary);
    const mediaType = imgResp.headers.get("content-type")?.split(";")[0] || "image/png";

    // ───── 3) Claude Vision 호출
    const prompt = `이 스포츠 구단 홈페이지 스크린샷을 분석해서 코치 대시보드 테마에 쓸 7개 영역 색상을 뽑아줘.

출력 포맷 — JSON 하나만, 다른 글자 없이:
{
  "topbar_bg":      "#RRGGBB",  // 상단 네비게이션 배경
  "topbar_border":  "#RRGGBB",  // 상단 네비 아래 경계선/강조선
  "brand_bar":      "#RRGGBB",  // 로고/브랜드명 주변 포인트
  "section_bar":    "#RRGGBB",  // 섹션 헤더 포인트 (주 title 색)
  "active_tab":     "#RRGGBB",  // 활성 메뉴 하이라이트
  "player_accent":  "#RRGGBB",  // 주요 강조색 (버튼 테두리/링크 등)
  "button_bg":      "#RRGGBB",  // CTA 버튼 배경
  "page_bg":        "#RRGGBB",  // 본문 전체 배경
  "card_bg":        "#RRGGBB",  // 카드/섹션 블록 배경
  "topbar_text":    "#RRGGBB",  // 탑바 글자 (topbar_bg 대비 가독성)
  "body_text":      "#RRGGBB"   // 본문/카드 글자 (page_bg·card_bg 대비 가독성)
}

구단의 아이덴티티 (주 색상 + 보조 색상) 를 반영하되, 어두운 배경에서도 가독성 유지되는 조합으로.`;

    const aResp = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: {
        "x-api-key": anthropicKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-6",
        max_tokens: 400,
        messages: [{
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType, data: b64 } },
            { type: "text", text: prompt },
          ],
        }],
      }),
    });
    if (!aResp.ok) {
      return json({ ok: false, error: "claude_failed", message: `HTTP ${aResp.status}: ${await aResp.text()}` }, 502, h);
    }
    const aJson = await aResp.json();
    const text = (aJson.content?.[0]?.text || "").trim();

    // JSON 추출
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return json({ ok: false, error: "no_json_in_response", message: text.slice(0, 200) }, 502, h);

    let theme: Record<string, string>;
    try { theme = JSON.parse(m[0]); } catch (e) {
      return json({ ok: false, error: "json_parse_failed", message: String(e) }, 502, h);
    }

    return json({ ok: true, url: targetUrl.toString(), logo_url: logoUrl, theme }, 200, h);
  } catch (e) {
    return json({ ok: false, error: "server_error", message: e instanceof Error ? e.message : String(e) }, 502, h);
  }
});
