// 실행: bun test supabase/functions/tests/ai-rx-context.test.ts
import { beforeAll, describe, expect, it } from "bun:test";
import { mdOf, ruleLines, statusLines, todayKr, toTiming } from "../ai-prescribe-workout/context.ts";

const T = "2030-03-14"; // 날짜와 값은 모두 지어낸 것이다. 실제 선수 기록을 넣지 않는다
const day = (date: string, o: object = {}) => ({ date, sleep_hours: 8, sleep_source: "whoop", hrv_ms: 60, hrv_source: "whoop", rhr_bpm: 50, recovery_score: 80, ...o });
const series = [day("2030-03-10"), day("2030-03-11"), day("2030-03-12"), day("2030-03-13", { recovery_score: 90, hrv_ms: 70 }), day(T, { sleep_hours: 5, hrv_ms: 50, recovery_score: 20 })];
const text = (o: object = {}) => statusLines({ today: T, rows: [], series, injury: { open: false }, ...o } as any).join("\n");

describe("AI 처방에 넘기는 선수 상태", () => {
  it("한국 날짜: UTC 로 전날인 아침도 오늘", () => expect(todayKr(new Date("2030-03-13T23:30:00Z"))).toBe(T));
  it("MD: 다가오는 경기 우선, 7일 밖은 없음", () => {
    const m = [{ match_date: "2030-03-10" }, { match_date: "2030-03-17" }];
    expect(mdOf(T, m)).toBe("MD-3");
    expect(mdOf("2030-03-11", m)).toBe("MD+1");
    expect(mdOf("2030-03-17", m)).toBe("MD(경기 당일)");
    expect(mdOf("2030-03-31", m)).toBeNull();
  });
  it("회복 점수를 어제 값과 함께 넘긴다", () => {
    expect(text()).toContain("WHOOP 회복 점수 20% (어제 90)");
    expect(text()).toContain("수면 5시간 (어제 8)");
  });
  it("답하지 않은 선수를 이상 없음으로 보지 않는다", () => {
    expect(text()).toContain("오늘 선수 응답: **없음**");
    expect(text()).not.toContain("통증 신고 없음");
  });
  it("답·통증·부상 유지", () => {
    const rows = [{ date: T, pain: [], wellness: { fatigue_1_10: 7, soreness_1_10: 4 } }];
    expect(text({ rows })).toContain("피로도 7/10, 근육통 4/10");
    expect(text({ rows })).toContain("통증 신고 없음 (오늘 응답 기준)");
    expect(text({ rows, injury: { open: true, since: "2030-03-12", areas: ["햄스트링"] } })).toContain("햄스트링 (2030-03-12 신고");
    expect(text({ injury: null })).toContain("읽지 못함");
  });
  it("기기가 바뀌면 어제 값과 비교하지 않는다", () => {
    const s = [day("2030-03-13", { hrv_source: "apple_health", hrv_ms: 40 }), day(T)];
    expect(text({ series: s })).toContain("- HRV 60ms\n");
  });
  it("하는 때에 따라 조건이 달라진다", () => {
    expect(ruleLines("before", false).join()).toContain("정적 스트레칭과 쿨다운은 넣지 않는다");
    expect(ruleLines("after", false).join()).toContain("플라이오·파워·최대 노력 운동을 넣지 않는다");
    expect(ruleLines(null, false).join()).toContain("정해지지 않음");
    expect(ruleLines(null, true).join()).not.toContain("정해지지 않음");
    expect(toTiming("noon")).toBeNull();
  });
});

describe("ai-prescribe-workout 요청 전체 흐름 (외부 호출은 가짜)", () => {
  let handler: (r: Request) => Promise<Response>;
  let sent: any = null, fail = "", forbidden = false;
  beforeAll(async () => {
    (globalThis as any).Deno = { env: { get: (k: string) => ({ ANTHROPIC_API_KEY: "x", SUPABASE_URL: "https://db.test", SUPABASE_ANON_KEY: "a" } as any)[k] }, serve: (h: any) => { handler = h; } };
    await import("../ai-prescribe-workout/index.ts");
  });
  const call = async (body: object) => {
    const real = globalThis.fetch; sent = null;
    globalThis.fetch = (async (u: any, init: any) => {
      const url = String(u), ok = (b: unknown) => new Response(JSON.stringify(b));
      if (fail && url.includes(fail)) return new Response("{}", { status: 500 });
      if (url.includes("anthropic")) { sent = JSON.parse(init.body); return ok({ content: [{ text: '{"title":"t","items":[{"name":"Dead Bug","sets":2,"reps":6}]}' }] }); }
      if (url.includes("get_personal_trend")) return ok(forbidden ? { ok: false, error: "forbidden_player" } : { ok: true, series });
      if (url.includes("get_personal_tests")) return ok({ ok: true, tests: [] });
      if (url.includes("get_injury_status")) return ok({ open: false });
      if (url.includes("/players?")) return ok([{ team_id: "vt" }]);
      if (url.includes("match_schedule")) return ok([{ match_date: "2030-03-17" }]);
      return ok([]);
    }) as any;
    try { return await handler(new Request("https://f.test", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify(body) })); } finally { globalThis.fetch = real; }
  };
  it("시점·MD 가 AI 에게 전달된다", async () => {
    const r = await call({ player_id: "v1", topic: "경기 전 활성화", timing: "before", start_date: T });
    expect(r.status).toBe(200);
    const p = sent.messages[0].content;
    expect(p).toContain("처방 시작일: 2030-03-14 = MD-3");
    expect(p).toContain("**팀 훈련 전**");
    expect(p).toContain("MD-3 기준 총거리 75%");
    expect(await r.json()).toMatchObject({ load_mode: "limit", load_conflicts: [] });
  });
  it("기록을 못 읽으면 처방하지 않는다", async () => {
    fail = "daily_inputs"; expect((await call({ player_id: "v1" })).status).toBe(500); expect(sent).toBeNull(); fail = "";
    forbidden = true; expect((await call({ player_id: "v1" })).status).toBe(403); expect(sent).toBeNull(); forbidden = false;
  });
});

describe("훈련량 기준 (명세 §6.5)", async () => {
  const { conflicts, dayLoad, highReasons, loadContext, matchRef } = await import("../ai-prescribe-workout/context.ts");
  const fx: any = Bun.YAML.parse(await Bun.file(new URL("../../../qa/fixtures/extra-workout-load.yaml", import.meta.url)).text());
  const A = fx.match_average, g = (td: number, hsr: number, o: object = {}) => ({ total_distance_m: td, hsr_distance_m: hsr, session_type: "training", duration_min: 80, ...o });
  const match = { date: "2030-03-03", gps_sessions: [g(A.total_distance_m, A.hsr_distance_m, { session_type: "match", duration_min: 90 })] };
  for (const c of fx.cases) it(c.name, () => {
    const l = dayLoad({ gps_sessions: [g(c.td, c.hsr)] }, matchRef([match]));
    expect(highReasons(l, c.md).length > 0).toBe(c.recovery);
  });
  const M = [{ match_date: "2030-03-17" }]; // T(3/14) = MD-3
  const run = (o: object) => loadContext({ day: T, today: T, timing: "after", multi: false, gpsRows: [match], matches: M, plans: [], ...o } as any);
  const today = (td: number, hsr: number) => ({ date: T, gps_sessions: [g(td, hsr)] });

  it("경기 기준: 60분 미만 출전은 빼고, 하루 두 번 훈련은 더한다", () => {
    const short = { date: "2030-03-05", gps_sessions: [g(2000, 100, { session_type: "match", duration_min: 20 })] };
    expect(matchRef([match, short])).toEqual({ td: 10000, hsr: 1000, count: 1 });
    expect(dayLoad({ gps_sessions: [g(3000, 200), g(2000, 100)] }, matchRef([match]))).toMatchObject({ tdPct: 50, hsrPct: 30 });
  });
  it("훈련 후 + 많이 뜀 → 회복·이완", () => {
    const r = run({ gpsRows: [match, today(8000, 750)] });
    expect(r.mode).toBe("recovery");
    expect(r.rules.join()).toContain("회복·이완 세션으로만");
    expect(r.basis.join()).toContain("총거리 80%");
  });
  it("훈련 후 + 기준 이내 → 요청대로", () => expect(run({ gpsRows: [match, today(5000, 300)] }).mode).toBe("normal"));
  it("훈련 후인데 오늘 GPS 없음 → 바꾸지 않고 알린다", () => {
    const r = run({});
    expect(r.mode).toBe("normal");
    expect(r.basis.join()).toContain("올린 뒤 다시 받으면");
  });
  it("훈련 전 MD-3 → 고강도를 빼고, 등록된 훈련과 MD 기준을 함께 준다", () => {
    const r = run({ timing: "before", plans: [{ plan_date: T, session_type: "training", title: "전술", duration_min: 90, planned_rpe: 7 }] });
    expect(r.mode).toBe("limit");
    expect(r.lines.join()).toContain("등록된 일정 훈련 전술 90분 계획 RPE 7, MD-3 기준 총거리 75%·고속 주행 70%");
  });
  it("훈련 전, 어제 많이 뜀 → 줄인다", () => {
    const r = run({ timing: "before", matches: [], gpsRows: [match, { date: "2030-03-13", gps_sessions: [g(8000, 200)] }] });
    expect(r.mode).toBe("limit");
    expect(r.rules.join()).toContain("어제 훈련량이 많았다");
  });
  it("GPS 도 경기 기준도 없으면 자동으로 바꾸지 않는다", () => {
    expect(run({ gpsRows: [] })).toMatchObject({ mode: "normal" });
    const r = run({ gpsRows: [today(12000, 2000)] });
    expect(r.mode).toBe("normal");
    expect(r.basis.join()).toContain("경기 대비 %를 계산하지 못했습니다");
  });
  it("여러 주 처방에는 전환을 적용하지 않는다", () => expect(run({ multi: true, gpsRows: [match, today(9000, 900)] })).toMatchObject({ mode: "normal", rules: [] }));
  it("조건과 어긋나는 운동을 알린다", () => {
    const n = (...names: string[]) => names.map((name) => ({ name, load_type: "bodyweight" }));
    expect(conflicts(n("Foam Roll Quads", "Broad Jump", "Dead Bug", "Standing Hip Flexor Stretch"), "recovery")).toEqual(["Broad Jump"]);
    expect(conflicts(n("Glute Bridge", "Lateral Band Walk", "World's Greatest Stretch"), "limit")).toEqual([]);
    expect(conflicts(n("Broad Jump"), "normal")).toEqual([]);
  });
});
