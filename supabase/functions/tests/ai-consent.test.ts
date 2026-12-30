// AI 로 실제로 나가는 내용을 가로채 이름·선수 ID·동의하지 않은 선수의 기록이 없는지 본다. 가상 선수만 쓴다.
import { afterEach, beforeAll, expect, test } from "bun:test";
import { AiPrivacy, loadAiPrivacy, NOT_AGREED } from "../_shared/ai-consent.ts";
import { handleAiQuery } from "../_shared/handler.ts";

const P = (id: string, name: string, ai = true, x = {}) => ({ id, name, team_id: "T1", ai, ...x });
const players = [P("U16-김가상-가팀", "김가상", true, { aliases: ["김가상", "Gasang Kim"] }), P("A-Gyeonbon", "이견본"), P("U16-박거부-나팀", "박거부", false), P("U16-최민준-가팀", "최민준(가팀)"), P("U16-한민준-나팀", "한민준(나팀)")];

test("이름과 ID 를 번호로 바꾸고 되돌린다", () => {
  const p = new AiPrivacy(players);
  expect(p.hide("김가상 HRV 와 가상이는 어때, 견본 선수랑 비교")).toBe("P01 HRV 와 P01이는 어때, P02 선수랑 비교");
  expect(p.hide("u16-김가상-가팀, a-gyeonbon, GYEONBON, gasang  kim, 김 가상")).toBe("P01, P02, P02, P01, P01");
  expect(p.hide("민준이 오늘 어땠어")).toBe("이름이 같은 선수(P03, P04)이 오늘 어땠어");
  expect(p.hide("박거부랑 거부는")).toBe(`${NOT_AGREED}랑 ${NOT_AGREED}는`);
  expect(p.hide("가상현실 훈련, 견본품, MP01")).toBe("가상현실 훈련, 견본품, MP01"); // 다른 낱말은 그대로
  expect(p.show("P01은 좋고 P02, P99")).toBe("김가상은 좋고 이견본, P99");
  expect(p.toId("player_id = 'p01'")).toBe("player_id = 'U16-김가상-가팀'");
});
test("선수가 100명이 넘어도 번호가 섞이지 않는다", () => {
  const p = new AiPrivacy(Array.from({ length: 120 }, (_, i) => P(`X-No${i + 1000}`, `선수${i + 1000}`)));
  expect(p.show("P10 P100 P101")).toBe("선수1009 선수1099 선수1100");
  expect(p.toId(p.hide("X-No1099"))).toBe("X-No1099");
});
test("동의하지 않은 선수의 줄을 빼고 인원을 다시 센다", () => {
  const p = new AiPrivacy(players);
  expect(p.filter({ player_count: 3, submitted_count: 2, injured_count: 1, players: [{ player_id: "A-Gyeonbon", display_name: "이견본", has_data: true, injury_reported: false }, { player_id: "U16-박거부-나팀", has_data: true, injury_reported: true }, { player_id: "모르는선수", has_data: false }] }))
    .toEqual({ player_count: 1, submitted_count: 1, injured_count: 0, players: [{ player_id: "A-Gyeonbon", has_data: true, injury_reported: false }] });
});
test("동의 상태를 못 읽으면 오류", async () => {
  for (const r of [null, { ok: false }, { ok: true }]) expect(loadAiPrivacy(async () => r)).rejects.toThrow();
});

// ── 서버 함수 전체 흐름 ──
const real = globalThis.fetch;
let sent: string[] = [], calls: string[] = [];
afterEach(() => { globalThis.fetch = real; });
type Opt = { list?: unknown; steps?: object[]; rows?: any };
function mock({ list = { ok: true, players }, steps = [], rows = {} }: Opt) {
  sent = []; calls = [];
  const queue = [...steps];
  globalThis.fetch = (async (u: any, init: any = {}) => {
    const url = String(u);
    if (url.includes("api.anthropic.com")) {
      sent.push(String(init.body));
      return Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: "P01 은 괜찮습니다" }], usage: { input_tokens: 1, output_tokens: 1 }, ...queue.shift() });
    }
    const fn = url.split("/rpc/")[1] ?? url.split("/rest/v1/")[1].split("?")[0];
    calls.push(fn);
    if (fn in rows) return Response.json(rows[fn]);
    if (fn === "get_my_role") return Response.json({ role: "coach" });
    if (fn === "current_user_is_coach_of") return Response.json(true);
    if (fn === "get_ai_consent") return list === null ? new Response("x", { status: 404 }) : Response.json(list);
    if (fn === "get_team_day_summary") return Response.json({ player_count: 3, submitted_count: 3, players: [{ player_id: "U16-김가상-가팀", display_name: "김가상", has_data: true, note: "김가상 무릎 확인" }, { player_id: "U16-박거부-나팀", display_name: "박거부", has_data: true, rpe: 987 }] });
    return Response.json([]);
  }) as typeof fetch;
}
const env = { SUPABASE_URL: "https://db.test", SUPABASE_ANON_KEY: "a", ANTHROPIC_API_KEY: "k" };
const ask = async (body: object) => { const r = await handleAiQuery(new Request("https://x.test", { method: "POST", headers: { authorization: "Bearer j" }, body: JSON.stringify(body) }), env); return { status: r.status, body: await r.json() as any }; };
const secret = /가상|Gasang|견본|Gyeonbon|거부-|박거부|민준|가팀|나팀|987/;
const tool = (name: string, input: object) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name, input }] });

test("AI 질문: 이름과 동의하지 않은 선수의 기록이 나가지 않는다", async () => {
  mock({ steps: [tool("get_team_day_summary", { date: "2026-12-28", team_id: "T1" })] });
  const r = await ask({ question: "김가상이랑 박거부 비교해줘", teamId: "T1" });
  expect(r.status).toBe(200);
  expect(sent.length).toBe(2);
  for (const s of sent) expect(s).not.toMatch(secret);
  expect(r.body.finalText).toBe("김가상 은 괜찮습니다\n\nAI 이용에 동의하지 않은 선수 1명은 이 답에 들어 있지 않습니다.");
  expect(JSON.stringify(r.body.toolCalls)).not.toContain("987");
});
test("AI 가 동의하지 않은 선수나 없는 번호를 조회하면 막는다", async () => {
  mock({ steps: [tool("get_player_full_context", { player_id: "U16-박거부-나팀" }), tool("get_day_activity", { player_id: "P77", date: "2026-12-28" })] });
  const r = await ask({ question: "전체 상태", teamId: "T1" });
  expect(r.body.toolCalls.map((c: any) => c.is_error)).toEqual([true, true]);
  expect(calls).not.toContain("get_player_full_context");
  // AI 가 스스로 쓴 말(assistant)은 빼고, 우리가 보낸 것만 본다
  for (const b of sent) expect(JSON.stringify(JSON.parse(b).messages.filter((m: any) => m.role === "user"))).not.toMatch(secret);
});
test("AI 가 번호로 조회하면 그 선수로 이어진다", async () => {
  mock({ steps: [tool("get_day_activity", { player_id: "P01", date: "2026-12-28" })], rows: { get_day_activity: { player_id: "U16-김가상-가팀", rpe: 5 } } });
  const r = await ask({ question: "오늘 어땠어", playerId: "U16-김가상-가팀" });
  expect(r.body.toolCalls[0].input.player_id).toBe("U16-김가상-가팀");
  expect(sent[1]).toContain('\\"player_id\\":\\"P01\\"');
  expect(r.body.finalText).not.toContain("동의하지 않은");
});
test("자유 조회는 볼 수 있는 선수가 모두 동의했을 때만, 이름 없이", async () => {
  const sql = tool("exec_readonly_sql", { sql: "select rpe from daily_inputs" });
  mock({ steps: [sql] });
  let r = await ask({ question: "q", teamId: "T1", enableTextToSql: true });
  expect(sent[0]).not.toContain("exec_readonly_sql"); expect(r.body.toolCalls[0].is_error).toBe(true); expect(calls).not.toContain("exec_readonly_sql");
  const all = { ok: true, players: players.map((p) => ({ ...p, ai: true })) };
  mock({ list: all, steps: [sql, tool("exec_readonly_sql", { sql: "select left(display_name,2) from players" })], rows: { exec_readonly_sql: { ok: true, rows: [] } } });
  r = await ask({ question: "q", teamId: "T1", enableTextToSql: true });
  expect(r.body.toolCalls.map((c: any) => c.is_error)).toEqual([false, true]);
});
test("동의하지 않은 선수, 권한 없는 선수, 확인 실패는 AI 를 부르지 않는다", async () => {
  mock({}); expect((await ask({ question: "q", playerId: "U16-박거부-나팀" })).body.error).toBe("ai_consent_required"); expect(sent.length).toBe(0);
  mock({}); expect((await ask({ question: "q", playerId: "남의선수" })).body.error).toBe("forbidden_player"); expect(sent.length).toBe(0);
  mock({ list: null }); expect((await ask({ question: "q", teamId: "T1" })).body.error).toBe("consent_check_failed"); expect(sent.length).toBe(0);
});

// AI 처방 함수는 Deno.serve 로 시작하므로 처리 함수만 받아 온다
let rx: (r: Request) => Promise<Response>;
beforeAll(async () => {
  (globalThis as any).Deno = { env: { get: (k: string) => ({ ...env, SUPABASE_SERVICE_ROLE_KEY: "s" } as any)[k] }, serve: (h: any) => { rx = h; } };
  await import("../ai-prescribe-workout/index.ts" + "?consent"); // 다른 시험이 먼저 불러왔어도 새로 읽는다
});
const make = async (body: object) => { const r = await rx(new Request("https://x.test", { method: "POST", headers: { authorization: "Bearer j" }, body: JSON.stringify(body) })); return { status: r.status, body: await r.json() as any }; };
const day = new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10);
const rxRows = { players: [{ team_id: "T1", birthdate: "2010-01-01", player_configs: { config: {} } }], get_personal_tests: { tests: [{ meta: { metrics: [] }, history: [{ date: day, raw_data: {} }] }] }, get_personal_trend: { ok: true, series: [] }, get_injury_status: { open: false } };
const answer = { content: [{ type: "text", text: JSON.stringify({ title: "P01 하체", purpose: "strength", description: "P01 은 정상", items: [{ name: "Squat", sets: 3, reps: 5 }], reasoning: "x" }) }] };

test("AI 처방: 번호만 보내고 결과는 이름으로", async () => {
  mock({ steps: [answer], rows: rxRows });
  const r = await make({ player_id: "U16-김가상-가팀", topic: "김가상 하체, 박거부처럼", start_date: day });
  expect(r.body.ok).toBe(true); expect(sent.length).toBe(1);
  expect(sent[0]).toContain("선수 ID: P01"); expect(JSON.parse(sent[0]).messages[0].content).not.toMatch(secret);
  expect(r.body.title).toBe("김가상 하체");
});
test("AI 처방: 동의하지 않은 선수는 막고, 동계 공통 루틴은 AI 없이 준다", async () => {
  mock({ rows: rxRows });
  expect((await make({ player_id: "U16-박거부-나팀", topic: "하체", start_date: day })).body.error).toBe("ai_consent_required");
  const r = await make({ player_id: "U16-박거부-나팀", topic: "하체", start_date: day, phase: "preseason", main_type: "tt" });
  expect(r.body.ok).toBe(true); expect(sent.length).toBe(0);
  mock({ list: null, rows: rxRows }); expect((await make({ player_id: "U16-김가상-가팀", start_date: day })).body.error).toBe("consent_check_failed"); expect(sent.length).toBe(0);
});
