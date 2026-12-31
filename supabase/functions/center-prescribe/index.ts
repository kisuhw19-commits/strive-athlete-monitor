// Strive Monitor 센터용: AI 처방 초안 (센터용 프로젝트 sh-center 에만 배포한다)
//
//   POST { player_id, say?: 코치의 말, asked?: 물어본 답 } → { ok, type, items, reason, cut }
//
// 초안만 만든다. 저장하거나 회원에게 보내지 않는다. 그 센터의 코치만 부를 수 있고, 모든 기록은 코치의 로그인으로 읽는다.
// AI 이용에 동의하지 않은 회원은 만들지 않고, 이름 대신 번호를 보낸다(_shared/ai-consent.ts). 로그에 회원 정보를 남기지 않는다.
// deno-lint-ignore-file no-explicit-any
import { loadAiPrivacy } from "../_shared/ai-consent.ts";
import { allowed, askedOf, C, check, G, holdOf, M, memberOf, parse, pastOf, promptOf, SYSTEM } from "./plan.ts";

const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, apikey, content-type", "access-control-allow-methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const fail = (status: number, error: string, message: string) => reply({ ok: false, error, message }, status);

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return fail(405, "method_not_allowed", "잘못된 요청입니다.");
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, key = Deno.env.get("ANTHROPIC_API_KEY"), auth = req.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return fail(401, "auth", "로그인이 만료됐습니다. 다시 로그인해 주세요.");
  const body = await req.json().catch(() => null), pid = body?.player_id, say = String(body?.say ?? "").trim().slice(0, 500);
  if (typeof pid !== "string" || !pid) return fail(400, "bad_request", "회원을 고른 뒤 다시 해 주세요.");
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: anon, authorization: auth, "content-type": "application/json" }, body: JSON.stringify(args) });
    if (r.status === 401) throw new Error("auth"); if (!r.ok) throw new Error(`${fn} ${r.status}`); return await r.json();
  };

  const today = M.dateIn("Asia/Seoul", new Date());
  let raw: any, privacy: Awaited<ReturnType<typeof loadAiPrivacy>>, board: any, lib: any, requests: any[];
  try {
    raw = await rpc("center_member", { p_player: pid, p_date: today });
    if (raw?.can_edit !== true) return fail(403, "auth", "코치만 처방을 만들 수 있습니다.");
    const team = await fetch(`${url}/rest/v1/players?select=team_id&id=eq.${encodeURIComponent(pid)}`, { headers: { apikey: anon, authorization: auth } }).then((r) => r.json()).then((x) => x?.[0]?.team_id);
    if (!team) throw new Error("team");
    [privacy, board, lib, requests] = await Promise.all([loadAiPrivacy(rpc), rpc("get_medical_board", { p_team_id: team }).catch(() => null), rpc("center_library", { p_team: team }), rpc("center_requests", { p_team: team })]);
  } catch (e) {
    const m = (e as Error).message; console.error("read", m);
    return m === "auth" ? fail(401, "auth", "로그인이 만료됐습니다. 다시 로그인해 주세요.") : fail(503, "read", "회원 기록을 읽지 못했습니다. 잠시 뒤 다시 해 주세요.");
  }
  if (!privacy.canUse(pid)) return fail(403, "ai_consent", "이 회원은 AI 이용에 동의하지 않았습니다. \"제안받기\"나 \"직접 만들기\"를 써 주세요.");
  if (!key) return fail(503, "no_ai_key", "AI 키를 아직 등록하지 않았습니다. 등록하기 전에는 \"제안받기\"를 써 주세요.");

  const m = memberOf(raw, board, today), c = C.context(m, today, askedOf(body.asked)), hold = holdOf(m, c), last = pastOf(m);
  if (hold) return fail(409, hold.error, hold.message);
  const can = allowed(lib.exercises, c, last);
  if (can.length < 2) return fail(409, "empty", lib.exercises.length ? "오늘 상태에 맞는 운동이 목록에 거의 없습니다. 직접 골라 주세요." : "운동 목록이 비어 있습니다.");
  const request = requests.find((r) => r.player_id === pid)?.body ?? "";
  const prompt = privacy.hide(promptOf({ m, c, today, request, say, can, last, alias: privacy.aliasOf(pid)! }));

  let answer: any = null;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: AbortSignal.timeout(60_000), headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: Deno.env.get("ANTHROPIC_MODEL") ?? "claude-sonnet-4-6", max_tokens: 1500, system: SYSTEM, messages: [{ role: "user", content: prompt }] }),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) {
      console.error("ai", r.status, j?.error?.type);
      return r.status === 401 || r.status === 403 ? fail(502, "ai_key", "AI 키가 맞지 않습니다. 등록한 키를 확인해 주세요.")
        : /credit|billing/i.test(j?.error?.message ?? "") ? fail(502, "ai_credit", "AI 사용 금액이 부족합니다. Anthropic 콘솔에서 충전해 주세요.") : fail(502, "ai", "AI가 답하지 않았습니다. 잠시 뒤 다시 해 주세요.");
    }
    answer = parse((j?.content ?? []).filter((x: any) => x.type === "text").map((x: any) => x.text).join(""));
  } catch (e) { console.error("ai", (e as Error).name); return fail(502, "ai", "AI가 답하지 않았습니다. 잠시 뒤 다시 해 주세요."); }
  const { items, cut } = check(answer, can, c, last);
  if (!items.length) return fail(502, "ai_empty", "초안을 만들지 못했습니다. 다시 누르거나 \"제안받기\"를 써 주세요.");
  return reply({ ok: true, type: G.advise(c), items, cut, reason: privacy.show(String(answer.reason ?? "").trim().slice(0, 600)) });
});
