// 실행: bun test supabase/functions/tests/center-prescribe.test.ts  (회원과 값은 모두 지어낸 것이다)
import { beforeAll, describe, expect, it } from "bun:test";
import { allowed, askedOf, C, check, G, holdOf, memberOf, parse, pastOf, promptOf } from "../center-prescribe/plan.ts";
import { EXERCISES } from "../_shared/rx-areas.ts";
const g = globalThis as any, T = "2026-12-29";
let S: any;
beforeAll(async () => { for (const f of ["exercises", "demo-data"]) await import(`../../../center/${f}.js`); S = g.centerDemo(); });
// 서버가 돌려주는 모양으로 바꾼다
const get = (id: string, asked?: any, o: any = {}) => {
  const d = structuredClone(S.members.find((m: any) => m.id === id)), m = memberOf({ ...d, med: undefined, ...o.raw }, "board" in o ? o.board : { ok: true, players: [{ player_id: id, ...d.med }] }, T);
  const c = { ...C.context(m, T, askedOf(asked)), ...o.ctx }, last = pastOf(m); return { m, c, last, can: allowed(S.lib, c, last) };
};
const names = (x: { e: any }[]) => x.map((y) => y.e.name), everything = () => ({ items: S.lib.map((e: any) => ({ name: e.name, sets: 9, amount: 999 })) });

describe("센터 AI 처방", () => {
  it("운동 목록의 부담 부위가 구단용 확인표와 같다", () => {
    expect(S.lib.length).toBe(EXERCISES.length);
    for (const e of EXERCISES) { const x = S.lib.find((l: any) => l.name === e.ko); expect([e.ko, [...x.areas].sort(), x.load, x.sets.length]).toEqual([e.ko, e.areas.filter((a) => a !== "arm").sort(), e.load, e.sets]); }
  });
  it("AI 가 목록을 전부 답해도 아픈 부위에 부담이 가는 운동은 남지 않는다", () => {
    for (const a of Object.keys(G.AREAS)) {
      const { c, can, last } = get("i", null, { ctx: { pain: [a], part: "가상" } }), r = check(everything(), can, c, last); expect(r.items.length).toBeGreaterThan(1); expect(r.items.length).toBeLessThanOrEqual(8);
      for (const x of can) expect(G.risk([a], x.e.areas, x.e.load)).toBe(null); for (const i of r.items) { expect(names(can)).toContain(i.name); expect(i.sets.length).toBeLessThanOrEqual(3); }
    }
  });
  it("경기 전날·당일은 액티베이션과 회복, 어제 뛰었거나 전날 피곤하면 회복만, 경기 이틀 전에는 고강도 없음", () => {
    for (const md of [0, 1]) { const can = get("i", null, { ctx: { md } }).can; expect(can.length).toBeGreaterThan(5); expect(can.every((x) => !x.e.load && x.types.every((t) => ["act", "rest"].includes(t)))).toBe(true); expect(get("i", null, { ctx: { md, tired: true } }).can.every((x) => x.types.join() === "rest")).toBe(true); }
    expect(get("g").can.every((x) => x.types.join() === "rest")).toBe(true); expect(get("i", null, { ctx: { md: 2 } }).can.every((x) => !x.e.load)).toBe(true);
  });
  it("부위를 모르거나 상태를 못 읽거나 오늘 답이 없으면 만들지 않는다. 물어본 뒤에는 만든다", () => {
    const h = (id: string, a?: any, o?: any) => { const x = get(id, a, o); return holdOf(x.m, x.c)?.error ?? null; };
    expect(h("a")).toBe(null); expect(h("b")).toBe(null); expect(h("a", null, { board: null })).toBe("pain_hold"); expect(h("d")).toBe("ask_first"); expect(h("d", { done: true, pain: "n", tired: "m" })).toBe(null);
    expect(h("a", null, { board: { ok: true, players: [{ player_id: "a", pending: { areas: ["목"] }, injuries: [], watch: null }] } })).toBe("pain_hold"); expect(h("a", null, { raw: { messages: [{ reply: "hurt", replied_at: `${T}T10:00:00+09:00` }] } })).toBe("pain_hold");
    for (const bad of [{ done: true, pain: "y", tired: "l", area: "x" }, { done: true, pain: "n" }, { pain: "n", tired: "l" }, "x", null]) expect(askedOf(bad)).toBe(null);
  });
  it("무게는 AI 가 정하지 않는다: 지난 무게를 쓰고, 없으면 비운다", () => {
    const a = get("a"), r = check({ items: [{ name: "트랩바데드리프트", sets: 3, amount: 5, weight: 200 }, { name: "힙 쓰러스트", sets: 3, amount: 8 }, { name: "20m 스프린트", sets: 4, amount: 30 }] }, a.can, a.c, a.last);
    expect(r.items.map((i) => [i.name, i.sets[0]])).toEqual([["트랩바 데드리프트", [80, 5]], ["힙 쓰러스트", [null, 8]], ["20m 스프린트", [30, 3.4]]]);
  });
  it("이상한 답: 없는 운동은 이름을 알리고 버리고, 같은 운동은 한 번, 값은 범위 안으로", () => {
    const a = get("a"), r = check({ items: [{ name: "뎁스 점프", sets: 3 }, { name: "플랭크", sets: 99, amount: 900 }, { name: "플랭크" }, { name: "데드버그", sets: -1, amount: "x" }, { name: "가벼운 자전거", sets: 5, amount: 90 }, {}, null, { name: 3 }] }, a.can, a.c, a.last);
    expect(r.cut).toEqual(["뎁스 점프"]); expect(r.items.map((i) => [i.name, i.sets])).toEqual([["플랭크", Array(5).fill([60])], ["데드버그", [[8]]], ["가벼운 자전거", [[30]]]]);
    expect(check(null, a.can, a.c, a.last).items).toEqual([]); expect(parse('```json\n{"items":[],"reason":"a"}\n```')).toEqual({ items: [], reason: "a" }); for (const bad of ["", "{", "안 됩니다", '{"items":1}']) expect(parse(bad)).toBe(null);
  });
  it("AI 에게 보내는 글: 이름과 상대팀이 없고, 요청·통증·일정·고를 수 있는 운동이 있다", () => {
    const x = get("f", null, { raw: { name: "한샘플" } }); x.m.events.find((e: any) => e.kind === "match" && e.date >= T).title = "비밀고";
    const p = promptOf({ ...x, today: T, request: "상체 30분", say: "코어도 넣어", alias: "P01" }); expect(p).not.toContain("한샘플"); expect(p).not.toContain("비밀고");
    for (const w of ["P01", "상체 30분", "코어도 넣어", "발목", "2027-01-02: 경기", "[고를 수 있는 운동]"]) expect(p.includes(w) || w).toBe(true); expect(p).not.toContain("박스 점프");
  });
  it("점수의 방향과 판정을 함께 보내고, 시간을 비운 날도 RPE 를 보낸다", () => {
    const d = S.members.find((m: any) => m.id === "a"), y = "2026-12-28", w = { fatigue_1_10: 4, soreness_1_10: 4, pain: false };
    const inputs = [...structuredClone(d.inputs).filter((i: any) => i.date !== y && i.date !== T), { date: y, payload: { rpe_sessions: [{ period: "afternoon", rpe: 7 }] } }, { date: T, payload: { wellness_self_report: w } }];
    const x = get("a", null, { raw: { inputs } }), p = promptOf({ ...x, today: T, request: "", say: "", alias: "P01" });
    expect(p).toContain("높을수록 나쁨): 피로 4"); expect(p).toContain("근육통 4"); expect(p).toContain("컨디션 판정: "); expect(p).not.toContain("판정: 답 없음"); expect(promptOf({ ...get("d", { done: true, pain: "n", tired: "m" }), today: T, request: "", say: "", alias: "P01" })).toContain("컨디션 판정: 많이 피곤하지 않음");
    expect(p).toContain("어제 훈련 시간 모름, RPE 7"); expect(p).toContain(`${y}: 시간 모름, RPE 7`);
    const none = get("a", null, { raw: { inputs: inputs.filter((i: any) => i.date !== y) } }); expect(promptOf({ ...none, today: T, request: "", say: "", alias: "P01" })).toContain("- 어제: 기록 없음");
  });
});
