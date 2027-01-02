// 실행: bun test ./center/tests
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { bundle } from "../tools/build-condition-score.ts";
const g = globalThis as any; g.window ??= g;
for (const f of ["../../frontend/sessions.js", "../../frontend/morning-check.js", "../../frontend/acwr-table.js", "../exercises.js", "../suggest.js", "../member.js", "../condition-score.js", "../demo-data.js", "../api.js"]) await import(f);
const { CenterSuggest: S, CenterMember: C, CenterApi: A, StriveMorning: M } = g, T = "2026-12-29";
const demo = () => A.create({}), read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const home = async (api = demo()) => (await api.home()).members, by = async (id: string, api = demo()) => api.member(id);
const lib = (await demo().library()).exercises, pastOf = (m: any) => ({ last: (n: string) => { for (const l of m.lessons) { const x = l.items.find((i: any) => i.name === n); if (x) return x.sets; } return null; }, aim(n: string) { return S.aimFrom(m.lessons[0]?.next_plan, n, this.last(n)); } });
const propose = (m: any, type?: string, asked?: any, ctx?: any) => { const c = { ...C.context(m, T, asked), ...ctx }, t = type || S.advise(c); return { c, t, items: S.suggest(lib, pastOf(m), c, t, Object.keys(S.GROUPS[t]), []) as any[] }; };
const ex = (n: string) => lib.find((e: any) => e.name === n);

describe("컨디션 상태", () => {
  it("구단용 판정과 같은 결과를 쓴다: 통증, 먼저 확인·확인 → 피곤함, 답 없음, 나머지", async () => {
    const tags: Record<string, string[]> = {};
    for (const m of await home()) {
      const st = C.status(m, T), a = M.assess({ id: m.id, name: m.name, timezone: "Asia/Seoul" }, m.rows, new Date("2026-12-29T03:00:00Z"), m.med);
      expect(st.key).toBe(a.group === "pain" ? "pain" : a.level === "first" || a.level === "check" ? "tired" : a.answered ? "ok" : "none");
      (tags[st.tag] ??= []).push(m.id);
    }
    expect(tags["통증"]).toEqual(["b", "f", "s"]); expect(tags["피곤함"]).toEqual(["e", "g", "p"]); expect(tags["답 없음"]).toEqual(["d", "h", "r"]); expect(tags["평소와 비슷"].length).toBe(15);
  });
  it("회원이 아파서 멈췄다고 답하면 맨 위로 올라간다", async () => {
    const api = demo(); await api.sendMessage("k", "note", "몸은 어때요?"); api.demoReply("k", "bad");
    const st = C.status((await home(api)).find((m: any) => m.id === "k"), T);
    expect([st.rank, st.tag]).toEqual([0, "통증"]);
    const c = C.context(await by("k", api), T); expect(c.pain).toEqual(["unknown"]); // 부위를 모르면 부담 부위가 있는 운동을 제안하지 않는다
    expect(propose(await by("k", api)).items.every((x) => ex(x.n).areas.length === 0)).toBe(true);
  });
  it("일정을 넣지 않은 회원과 일정이 없는 회원은 다르다", async () => {
    const h = await home(), w = (id: string) => C.week(h.find((m: any) => m.id === id), T);
    expect([w("m").entered, w("m").empty]).toEqual([false, false]); expect([w("u").entered, w("u").empty]).toEqual([true, true]);
  });
  it("기타는 적은 내용을 보이고 훈련으로 세지 않는다. 경기는 시각과 홈·원정을 적는다", async () => {
    const m = structuredClone(await by("u")), next = C.week(m, T).days[1].date;
    m.events.push({ id: "o", date: next, kind: "other", title: "학교 시험" }); const w = C.week(m, T), d = w.days[1];
    expect([d.type, d.others.map((e: any) => e.title), w.empty]).toEqual(["", ["학교 시험"], true]);
    expect(C.matchLabel({ time: "14:00:00", home_away: "away", title: "상대 미정" })).toBe("경기 14:00 원정");
    expect(C.matchLabel({ home_away: "home", title: "가상고" })).toBe("경기 홈 vs 가상고"); expect(C.matchLabel({ title: "상대 미정" })).toBe("경기");
  });
  it("챙길 차례: 7일 넘게 레슨도 한마디도 없던 회원. 오늘 레슨이 있으면 뺀다. 확인했어요만으로는 없어지지 않는다", async () => {
    const api = demo(), due = async () => (await home(api)).filter((m: any) => C.careDue(m, T)).map((m: any) => m.id);
    expect(await due()).toEqual(["h", "i", "u"]); await api.ack("i"); expect(await due()).toContain("i"); await api.sendMessage("i", "note", "잘 지내요?"); expect(await due()).toEqual(["h", "u"]);
    await api.sendMessage("u", "plan_request", "일정 부탁"); expect(await due()).toContain("u");
  });
});

describe("제안 규칙", () => {
  const LOWER = ["트랩바 데드리프트", "힙 쓰러스트", "고블릿 스쿼트", "박스 점프", "옆으로 점프", "20m 스프린트", "Nordic"];
  it("햄스트링 통증: 어느 종류에도 하체 고중량, 점프, 스프린트, Nordic 이 없다", async () => {
    const m = await by("b"); expect(propose(m).t).toBe("boost");
    for (const t of ["train", "boost", "act", "rest"]) { const n = propose(m, t).items.map((x) => x.n); expect(n.length).toBeGreaterThan(0); for (const bad of [...LOWER, "햄스트링 스트레칭", "맨몸 스쿼트", "가벼운 자전거"]) expect(n).not.toContain(bad); }
  });
  it("모든 통증 부위와 종류에서 통증 확인이 필요한 운동은 제안하지 않는다", async () => {
    const m = await by("a");
    for (const a of [...Object.keys(S.AREAS), "unknown"]) for (const t of ["train", "boost", "act", "rest"]) for (const x of propose(m, t, null, { pain: [a], part: "가상" }).items) expect(S.risk([a], ex(x.n).areas, ex(x.n).load)).toBe(null);
  });
  it("경기 2일 전 보강, 전날·당일 액티베이션, 피곤하면 회복, 어제 60분 이상 뛰면 회복만", async () => {
    const m = await by("a"), adv = (o: object) => propose(m, undefined, null, o).t, pain = { pain: ["ham"], part: "햄스트링" };
    expect(adv({})).toBe("train"); expect(adv({ md: 3 })).toBe("train"); expect(adv({ md: undefined })).toBe("train"); expect(adv({ md: 2 })).toBe("boost"); expect(adv({ played: true })).toBe("rest"); expect(adv({ tired: true })).toBe("rest"); expect(adv(pain)).toBe("boost");
    for (const md of [0, 1]) {
      expect(adv({ md })).toBe("act"); expect(adv({ md, away: true })).toBe("act"); expect(adv({ md, tired: true })).toBe("rest"); expect(adv({ md, played: true })).toBe("rest"); expect(adv({ md, ...pain })).toBe("act"); expect(adv({ md, tired: true, ...pain })).toBe("rest");
      for (const t of ["train", "boost"]) expect(propose(m, t, null, { md }).items).toEqual([]);
      const act = propose(m, "act", null, { md }).items; expect(act.length).toBe(6); expect(act.every((x) => !ex(x.n).load && x.k !== "kg")).toBe(true); expect(propose(m, "rest", null, { md }).items.length).toBeGreaterThan(3);
      expect(S.reason({ ...C.context(m, T), md, matchText: md ? "내일 경기" : "오늘 경기" })).toContain("액티베이션 정도만");
    }
    for (const x of propose(m, "boost", null, { md: 2 }).items) expect(ex(x.n).load).toBe(null);
    for (const t of ["train", "boost", "act"]) expect(propose(m, t, null, { played: true }).items).toEqual([]);
    expect(adv({ played: true, ...pain })).toBe("rest"); // 통증이 있어도 어제 뛰었으면 비어 있는 보강을 추천하지 않는다
    expect(C.context(await by("g"), T).played).toBe(true); expect(propose(await by("g")).t).toBe("rest");
    expect(propose(await by("c")).t).toBe("act"); expect(propose(await by("q")).t).toBe("act"); // 내일 경기, 오늘 경기인 가상 회원
  });
  it("떨어져 있는 회원: 고중량, 점프, 강한 이심성 운동을 뺀다. 코치는 직접 넣을 수 있다", async () => {
    const m = await by("i"); for (const t of ["train", "boost"]) for (const x of propose(m, t).items) expect(ex(x.n).load).toBe(null);
    expect(S.check(ex("박스 점프"), "박스 점프", C.context(m, T))).toBe(null);
  });
  it("피곤하면 한 세트 적게, 막 시작한 회원은 고중량·점프 없이", async () => {
    const e = propose(await by("e"), "train").items; expect(e.find((x) => x.n === "풀업")!.sets.length).toBe(2); expect(e.every((x) => !ex(x.n).load)).toBe(true);
    const d = await by("d"), asked = { done: true, pain: "n", tired: "m" }, r = propose(d, undefined, asked); expect(r.c.fresh).toBe(true); expect(r.t).toBe("train"); expect(r.items.every((x) => !ex(x.n).load)).toBe(true);
  });
  it("답이 없으면 먼저 묻는다. 물어본 답을 반영한다", async () => {
    const d = await by("d"); expect(C.context(d, T).ask).toBe(true); expect(C.context(await by("a"), T).ask).toBe(false); expect(C.context(await by("b"), T).ask).toBe(false);
    const c = C.context(d, T, { done: true, pain: "y", area: "knee", tired: "l" }); expect([c.ask, c.pain, c.part, S.advise(c)]).toEqual([false, ["knee"], "무릎", "boost"]);
  });
  it("무게: 지난 무게, 지난 레슨에서 정한 무게. 스스로 올리지 않는다. 기록이 없는 고중량은 제안하지 않는다", async () => {
    const m = await by("a"), t = propose(m).items.find((x) => x.n === "트랩바 데드리프트")!; expect([t.sets, t.aim]).toEqual([[[82.5, 5], [82.5, 5], [82.5, 5]], true]);
    expect(propose(m, "train", null, { md: 3, tired: true }).items.some((x) => x.k === "kg")).toBe(false); expect(propose(await by("w"), "train", null, { away: false }).items.some((x) => x.k === "kg")).toBe(false);
    const w = [[80, 5]]; expect(S.aimFrom("트랩바는 그대로, 벤치 60kg", "트랩바 데드리프트", w)).toBe(null); expect(S.aimFrom("트랩바 200kg", "트랩바 데드리프트", w)).toBe(null); expect(S.aimFrom("트랩바 82.5kg", "트랩바 데드리프트", null)).toBe(null); expect(S.aimFrom("30m 3회", "20m 스프린트", [[20, 3.2]])).toBe(null);
  });
  it("코치가 넣는 운동: 통증 부위와 부위 정보가 없는 운동은 묻고, 그 밖에는 표시만 한다", async () => {
    const c = C.context(await by("b"), T); expect(S.check(ex("박스 점프"), "박스 점프", c)).toMatchObject({ pain: true, risk: "area" }); expect(S.check(null, "케틀벨 스윙", c)).toMatchObject({ pain: true, risk: "unknown" }); expect(S.check(ex("데드버그"), "데드버그", c)).toBe(null); expect(S.check(ex("벤치프레스"), "벤치프레스", c)).toBe(null);
    const near = { ...C.context(await by("a"), T), md: 1 }; expect(S.check(ex("박스 점프"), "박스 점프", near)).toEqual({ short: "경기가 가까움, 점프·스프린트" }); expect(S.check(null, "케틀벨 스윙", near)).toBe(null);
  });
  it("저장한 프로그램: 기록이 없는 회원은 무게를 비우고, 아픈 부위 운동은 뺀다", async () => {
    const p = (await demo().library()).programs.find((x: any) => x.name === "하체 근력 기본"), use = async (id: string) => { const m = await by(id); return S.useProgram(p, lib, pastOf(m), C.context(m, T), []); };
    const k = await use("k"); expect(k.items[0]).toMatchObject({ n: "트랩바 데드리프트", sets: [[null, 5], [null, 5], [null, 5]] }); expect(S.needWeight(k.items[0])).toBe(true);
    expect((await use("a")).items[0].sets[0]).toEqual([80, 5]); const b = await use("b"); expect(b.items).toEqual([]); expect(b.left.length).toBe(3);
  });
  it("코치 한마디 초안: 코치가 직접 넣은 운동이 있으면 중립적인 말을 쓴다", async () => { const c = C.context(await by("f"), T); expect(S.draft(c, "boost")).toContain("부담이 가지 않는 운동만"); expect(S.plain(c)).not.toContain("부담이 가지 않는"); });
});

describe("ACWR", () => {
  const row = (d: string, min: number | null) => ({ date: d, injury: false, payload: min ? { rpe_sessions: [{ rpe: 5, duration_min: min }], internal_load: { rpe: 5, duration_min: min } } : {} });
  const days = Array.from({ length: 40 }, (_, i) => M.addDays(T, i - 40)), dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
  it("소속팀 일정이 있는 주는 구단용 계산과 같은 값", async () => {
    const inputs = days.map((d) => row(d, dow(d) === 0 ? null : 80)), events = days.filter((d) => dow(d) !== 0).map((d) => ({ date: d, kind: "training" }));
    const want = g.StriveAcwr.acwrTable(inputs.map((i) => ({ date: i.date, payload: i.payload })), events.map((e) => ({ date: e.date, type: "training", individual: true })), T, 1).srpe[0].acwr;
    expect(want).toBeGreaterThan(0.5); expect(C.acwr({ inputs, events, plan_days: [] }, T).rpe.v).toBeCloseTo(want, 10);
  });
  it("레슨만 있는 주의 빈 날은 쉰 날(0)로 세지 않는다", () => {
    const inputs = days.map((d) => row(d, [2, 4].includes(dow(d)) ? 60 : null)), events = days.filter((d) => [2, 4].includes(dow(d))).map((d) => ({ date: d, kind: "lesson" }));
    const r = C.acwr({ inputs, events, plan_days: [] }, T).rpe; expect(r.v).toBe(null); expect(r.why).toContain("기록이 없습니다"); // 0 으로 세면 값이 나와 버린다
    expect(C.acwr({ inputs, events: events.map((e) => ({ ...e, kind: "training" })), plan_days: [] }, T).rpe.v).not.toBe(null);
  });
  it("회원이 없음이라고 고른 날은 쉰 날, 레슨 날에 기록이 없으면 빠진 날", () => {
    const s = C.schedule([{ date: "2026-12-22", kind: "lesson" }, { date: "2026-12-23", kind: "training" }, { date: "2026-12-15", kind: "lesson" }], ["2026-12-16", "2026-12-23"]);
    expect(s).toEqual([{ date: "2026-12-22", type: "training", individual: true }, { date: "2026-12-23", type: "training", individual: true }, { date: "2026-12-16", type: "rest", individual: true }]);
  });
  it("기록이 14일 안 되면 이유를 보여준다", () => { const r = C.acwr({ inputs: days.slice(-9).map((d) => row(d, 80)), events: [], plan_days: [] }, T).rpe; expect([r.v, r.why]).toEqual([null, "기록이 9일입니다. 14일부터 계산합니다."]); });
});

describe("sRPE", () => {
  const load = (...rpe_sessions: any[]) => C.dayLoad([{ date: T, payload: { rpe_sessions } }], T);
  it("RPE × 훈련 시간. 두 번 훈련한 날은 더한다", () => {
    expect(load({ period: "afternoon", rpe: 7, duration_min: 75 })).toMatchObject({ min: 75, rpe: 7, srpe: 525 });
    expect(load({ period: "morning", rpe: 4, duration_min: 25 }, { period: "afternoon", rpe: 7, duration_min: 75 })).toMatchObject({ min: 100, srpe: 625 });
  });
  it("시간을 모르면 계산하지 않는다", () => {
    expect(load({ period: "afternoon", rpe: 7 })).toMatchObject({ min: null, rpe: 7, srpe: null });
    expect(load({ period: "morning", rpe: 4, duration_min: 25 }, { period: "afternoon", rpe: 7 })).toMatchObject({ min: null, srpe: null });
  });
  it("GPS에 시간이 있으면 그 시간을 쓴다", () => {
    const p = { rpe_sessions: [{ period: "afternoon", rpe: 6 }], gps_sessions: [{ period: "afternoon", source: "player_manual", duration_min: 80 }] };
    expect(C.dayLoad([{ date: T, payload: p }], T)).toMatchObject({ min: 80, srpe: 480 });
  });
});

describe("통증 이력", () => {
  it("이어진 신고는 하나로, 없음이라고 답한 날까지 센다", async () => {
    const h = C.painHistory((await by("b")).inputs, T); expect(h.map((x: any) => [x.from, x.area, x.days])).toEqual([[T, "햄스트링", null], ["2026-12-13", "햄스트링", 3], ["2026-10-25", "햄스트링", 5]]);
  });
});

describe("통증 확인", () => {
  const one = async (api: any, id: string) => { const m = await api.member(id); return { m, tag: C.status(m, T).tag, c: C.context(m, T) }; };
  it("괜찮음: 표시가 없어지고, 신고한 날에는 그 부위 운동을 계속 뺀다", async () => {
    const api = demo(), a = await one(api, "b"); expect([a.tag, a.c.checked]).toEqual(["통증", null]); await api.reviewPain("b", "fit", a.m.med.pending.reported_at);
    const b = await one(api, "b"); expect(b.tag).not.toBe("통증"); expect([b.c.pain, b.c.checked]).toEqual([["ham"], "fit"]); expect(C.score(await api.member("b"), T).text).not.toBe("통증 확인 먼저");
    const s = propose(await api.member("b")); expect(s.items.length).toBeGreaterThan(0); for (const e of s.items) expect(S.risk(["ham"], ex(e.n).areas, ex(e.n).load)).toBeFalsy();
    const next = { ...b.m, rows: b.m.rows.filter((r: any) => r.date < T) }; expect(C.context(next, T).pain).toEqual([]); // 신고가 없는 다음 날부터는 평소대로
  });
  it("지켜보기: 다음 날에도 그 부위 운동을 빼고, 괜찮음으로 끝낸다", async () => {
    const api = demo(); await api.reviewPain("b", "watch"); const { m, tag, c } = await one(api, "b"); expect([tag, c.checked]).toEqual(["지켜보는 중", "watch"]);
    const next = { ...m, rows: m.rows.filter((r: any) => r.date < T) }; expect(C.context(next, T).pain).toEqual(["ham"]); expect(await api.reviewPain("b", "watch").catch((e: any) => e.message)).toContain("이미 확인"); await api.reviewPain("b", "fit"); expect((await one(api, "b")).m.med.watch).toBe(null);
  });
  it("그 사이 새 신고가 있거나 권한이 없으면 저장하지 않는다. 부위를 적지 않은 신고는 모르는 부위로 뺀다", async () => {
    const api = demo(); expect(await api.reviewPain("b", "fit", "2026-12-01T00:00:00Z").catch((e: any) => e.message)).toContain("새 통증 신고"); expect((await one(api, "b")).tag).toBe("통증");
    api.role = "official"; expect(await api.reviewPain("b", "fit").catch((e: any) => e.code)).toBe("auth"); expect(C.avoidOf({ rows: [], med: { pending: null, injuries: [], watch: { areas: [] } } }, T).codes).toEqual(["unknown"]);
  });
});

describe("저장 (가상 회원용은 서버와 같은 규칙으로 거절한다)", () => {
  const item = (n: string, o: object = {}) => ({ exercise_id: ex(n).id, source: "coach", done: true, sets: [{ t1: 30, t2: 5, a1: 32.5, a2: 5 }], ...o }), W = (o: object) => ({ player_id: "a", date: T, channel: "lesson", items: [], ...o });
  const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => e.code), why = async (p: Promise<unknown>) => p.then(() => "", (e) => e.message);
  it("레슨에서 했음을 누르지 않은 운동은 저장되지 않는다", async () => { const api = demo(); await api.saveWorkout(W({ plan_id: "a-0L", items: [item("플랭크"), item("데드버그", { done: false })] })); const m = await by("a", api); expect(m.lessons[0].items.map((x: any) => x.name)).toEqual(["플랭크"]); expect(m.lesson_count).toBe(9); expect((await home(api)).find((x: any) => x.id === "a").recorded).toBe(true); });
  it("다른 기기에서 먼저 고친 기록, 같은 레슨 두 번은 덮어쓰지 않는다", async () => { const api = demo(), r = await api.saveWorkout(W({ plan_id: "a-0L", items: [item("플랭크")] })); await api.saveWorkout(W({ ...r, plan_id: "a-0L", items: [item("데드버그")] })); expect(await code(api.saveWorkout(W({ ...r, items: [item("풀업")] })))).toBe("stale"); expect(await code(api.saveWorkout(W({ plan_id: "a-0L", items: [item("풀업")] })))).toBe("stale"); });
  it("무게가 비면 거절, 통증 회원은 확인해야 저장", async () => {
    const api = demo(); expect(await why(api.saveWorkout(W({ channel: "sent", player_id: "k", items: [item("힙 쓰러스트", { sets: [{ t1: null, t2: 8 }] })] })))).toContain("무게");
    expect(await code(api.saveWorkout(W({ channel: "sent", player_id: "f", items: [item("박스 점프")] })))).toBe("pain"); expect(await code(api.saveWorkout(W({ channel: "sent", player_id: "f", items: [item("박스 점프", { risk_confirmed: true })] })))).toBe("ok");
    expect(await code(api.saveWorkout(W({ channel: "sent", player_id: "f", items: [{ name: "새 운동", kind: "reps", source: "coach", sets: [{ t1: 5 }] }] })))).toBe("pain");
  });
  it("확인했어요: 답이 없거나 통증이 있으면 거절", async () => { const api = demo(); expect(await why(api.ack("d"))).toContain("답이 없습니다"); expect(await why(api.ack("b"))).toContain("살펴봐"); expect(await why(api.ack("a"))).toBe(""); });
  it("열람 전용은 저장할 수 없고 메모를 받지 않는다", async () => { const api = demo(); api.role = "official"; expect(await code(api.ack("a"))).toBe("auth"); expect(await code(api.saveLesson({ player_id: "a", date: T, time: "10:00" }))).toBe("auth"); const m = await by("a", api); expect(m.can_edit).toBe(false); expect("memo" in m.lessons[0] || "next_plan" in m.lessons[0]).toBe(false); });
  it("초대 코드와 가입 승인: 승인하면 회원이 되고, 열람 전용은 못 한다", async () => {
    const api = demo(); expect((await api.home()).pending).toBe(1); expect((await api.invites()).code).toBe(null); await api.makeCode(); const v = await api.invites(); expect(v.code).toMatch(/^CENTER-/); const n = (await api.home()).members.length;
    await api.approve(v.pending[0].id, true); const h = await api.home(); expect([h.members.length, h.pending]).toEqual([n + 1, 0]); const m = await by(v.pending[0].id, api); expect(C.status(m, api.today()).tag).toBe("답 없음"); expect(await why(api.approve("x", true))).toContain("찾지 못");
    const r = demo(); await r.approve("new1", false); expect((await r.home()).members.length).toBe(n); r.role = "official"; expect(await code(r.invites())).toBe("auth"); expect((await r.home()).pending).toBe(0);
  });
  it("저장한 프로그램에 무게를 남기지 않는다", async () => { const api = demo(); await api.saveProgram("시험", [{ exercise_id: ex("힙 쓰러스트").id, sets: [[60, 8]] }]); expect((await api.library()).programs.at(-1).items[0].sets).toEqual([[null, 8]]); expect(await why(api.saveProgram("시험", []))).toContain("같은 이름"); });
});

describe("Supabase 연결 준비", () => {
  const cfg = { url: "https://center.invalid", anonKey: "anon" };
  const wire = (reply: (path: string, body: any) => [number, unknown]) => { const calls: any[] = []; g.StriveAuth = { getSession: async () => ({ access_token: "jwt", user: { email: "x" } }), ensureSession: async () => ({ user: { email: "x" } }) }; g.location ??= { href: "https://x.invalid/center/" }; g.fetch = async (u: string, o: any) => { const p = u.replace(`${cfg.url}/rest/v1/`, ""), b = o.body ? JSON.parse(o.body) : null; calls.push([p, b]); const [s, j] = reply(p, b); return { ok: s < 400, status: s, json: async () => j }; }; return calls; };
  it("두 쪽이 같은 이름의 함수를 가진다", () => { const a = A.demo(g.centerDemo()), b = A.live(cfg), f = (x: any) => Object.keys(x).filter((k) => typeof x[k] === "function"); for (const k of f(a).filter((k) => k !== "demoReply")) expect(f(b)).toContain(k); });
  it("서버가 돌려준 모양으로 홈과 회원 차트를 계산한다", async () => {
    const d = A.demo(g.centerDemo()), raw = await d.member("b"), today = M.dateIn("Asia/Seoul", new Date()), shift = C.gap(T, today), mv = (x: any): any => (typeof x === "string" && /^\d{4}-\d\d-\d\d$/.test(x) ? M.addDays(x, shift) : Array.isArray(x) ? x.map(mv) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, mv(v)])) : x), m = mv(raw);
    const calls = wire((p) => { const n = p.split("?")[0]; if (n === "rpc/get_coach_contexts") return [200, [{ team_id: "C1", team_name: "가상", is_personal: false }]]; if (n === "rpc/center_library") return [200, { can_edit: true, exercises: lib, programs: [] }]; if (n === "rpc/get_medical_board") return [200, { ok: true, players: [{ player_id: "b", ...m.med }] }]; if (n === "rpc/center_home") return [200, [{ id: "b", name: "이예시", position: "WF", plan_days: null, events: m.events, next_lesson: m.next_lesson, acked: false, last_care: null, message: null }]]; if (n === "rpc/center_member") return [200, { ...m, rows: undefined, med: undefined }]; if (n === "daily_inputs") return [200, /date=lt/.test(p) ? [] : m.rows.map((r: any) => ({ ...r, player_id: "b" }))]; return [200, []]; });
    const api = A.live(cfg); await api.init(); const h = await api.home(); expect(C.status(h.members[0], api.today()).tag).toBe("통증"); const x = await api.member("b"); expect(C.context(x, api.today()).pain).toEqual(["ham"]); expect(C.acwr(x, api.today()).rpe.v).toBeCloseTo(C.acwr(raw, T).rpe.v, 1);
    expect(calls.every(([p]) => !/service_role/.test(p))).toBe(true); await api.saveWorkout({ player_id: "b" }); expect(calls.at(-1)).toEqual(["rpc/center_save_workout", { p: { player_id: "b" } }]);
    expect(await api.reviewPain("b", "fit", "2026-12-29T00:00:00Z").catch((e: any) => e.message)).toContain("저장하지 못했습니다"); expect(calls.at(-1)).toEqual(["rpc/medical_review_pain", { p_player_id: "b", p_decision: "fit", p_seen: "2026-12-29T00:00:00Z" }]);
  });
  it("서버: 승인 전인 회원은 카드에 없고, 쓸 수 있는 초대 코드만 보인다", async () => {
    const calls = wire((p) => { const n = p.split("?")[0]; if (n === "rpc/get_coach_contexts") return [200, [{ team_id: "C1", team_name: "가상" }]]; if (n === "rpc/center_library") return [200, { can_edit: true, exercises: [], programs: [] }]; if (n === "rpc/center_home") return [200, [{ id: "a", name: "가" }, { id: "w", name: "나" }]]; if (n === "rpc/get_pending_players") return [200, { ok: true, players: [{ player_id: "w", display_name: "나" }] }];
      if (n === "rpc/coach_list_invite_codes") return [200, { ok: true, codes: [{ code: "OLD", team_id: "C1", is_active: true, expires_at: "2020-01-01T00:00:00Z" }, { code: "OTHER", team_id: "C2", is_active: true }, { code: "FULL", team_id: "C1", is_active: true, max_uses: 1, uses_count: 1 }, { code: "GOOD", team_id: "C1", is_active: true, max_uses: null }] }]; if (n === "rpc/alpha_approve_player") return [200, { ok: false, error: "not_coach" }]; return [200, []]; });
    const api = A.live(cfg); await api.init(); const h = await api.home(); expect([h.pending, h.members.map((m: any) => m.id).join()]).toEqual([1, "a"]); expect((await api.invites()).code).toBe("GOOD"); expect(await api.approve("w", true).catch((e: any) => e.message)).toBe("코치만 할 수 있습니다."); expect(calls.at(-1)).toEqual(["rpc/alpha_approve_player", { p_player_id: "w", p_approve: true }]);
  });
  it("오류는 쉬운 말로 바꾸고, 영어 원문과 코드는 보이지 않는다", async () => {
    const api = A.live(cfg), get = async (s: number, j: unknown) => { wire(() => [s, j]); return api.ack("b").then(() => null, (e: any) => [e.code, e.message]); };
    expect(await get(400, { code: "40001", message: "다른 곳에서 먼저 고친 기록입니다." })).toEqual(["stale", "다른 곳에서 먼저 고친 기록입니다."]); expect((await get(409, { code: "23505", message: 'duplicate key value violates unique constraint "workouts_lesson_once"' }))![0]).toBe("stale"); expect((await get(400, { code: "P0002", message: "트랩바 운동은 통증 확인이 필요합니다." }))![0]).toBe("pain"); expect(await get(401, {})).toEqual(["auth", "로그인이 만료됐습니다. 다시 로그인해 주세요."]);
    expect((await get(400, { code: "22P02", message: "invalid input syntax for type uuid" }))![1]).toBe("처리하지 못했습니다 (HTTP 400). 다시 시도해 주세요."); g.fetch = async () => { throw new TypeError("Failed to fetch"); }; expect(await api.ack("b").catch((e: any) => e.code)).toBe("net");
  });
});

describe("운동 요청과 AI 초안", () => {
  it("보내면 요청이 끝난다. 운동 없이 끝낼 수도 있고, 열람 전용은 못 한다", async () => {
    const api = demo(), open = async () => (await api.home()).members.filter((m: any) => m.request).map((m: any) => m.id); expect(await open()).toEqual(["f", "i"]);
    const r = await api.aiDraft({ player_id: "i" }); expect(r.items.length).toBeGreaterThan(2); expect(await open()).toEqual(["f", "i"]); // 초안만으로는 끝나지 않는다
    await api.saveWorkout({ player_id: "i", date: T, channel: "sent", items: [{ exercise_id: ex("데드버그").id, source: "suggested", sets: [{ t1: 8 }] }] }); expect(await open()).toEqual(["f"]); await api.closeRequest("f"); expect(await open()).toEqual([]);
    api.role = "official"; expect(await api.aiDraft({ player_id: "i" }).catch((e: any) => e.code)).toBe("auth");
  });
  it("서버: 요청을 회원에게 붙이고, 함수가 쓴 안내만 보인다", async () => {
    const sent: any[] = []; g.StriveAuth = { getSession: async () => ({ access_token: "jwt" }), ensureSession: async () => ({ user: {} }) }; let ans: [number, any] = [200, { ok: true, items: [] }];
    g.fetch = async (u: string, o: any) => { sent.push([u, o?.body && JSON.parse(o.body)]); const j = u.includes("get_coach_contexts") ? [200, [{ team_id: "C1", team_name: "가상" }]] : ans; return new Response(JSON.stringify(j[1]), { status: j[0] as number }); };
    const api = A.live({ url: "https://center.invalid", anonKey: "anon" }); await api.init(); expect((await api.aiDraft({ player_id: "b", say: "상체" })).ok).toBe(true); expect(sent.at(-1)).toEqual(["https://center.invalid/functions/v1/center-prescribe", { player_id: "b", say: "상체" }]);
    ans = [503, { ok: false, error: "no_ai_key", message: "AI 키를 아직 등록하지 않았습니다." }]; expect(await api.aiDraft({}).catch((e: any) => e.message)).toBe("AI 키를 아직 등록하지 않았습니다."); ans = [404, { code: "NOT_FOUND", message: "Requested function was not found" }]; expect(await api.aiDraft({}).catch((e: any) => e.message)).toBe("처리하지 못했습니다 (HTTP 404). 다시 시도해 주세요.");
    await api.closeRequest("b", "R1").catch(() => {}); expect(sent.at(-1)).toEqual(["https://center.invalid/rest/v1/rpc/center_close_request", { p_id: "R1" }]);
  });
  it("알림용 서비스 워커는 화면 파일을 저장하거나 가로채지 않는다", () => { const s = read("../notify-sw.js").replace(/^\/\/.*$/gm, ""); expect(s).not.toMatch(/caches|'fetch'|importScripts/); });
});

describe("파일", () => {
  const files = ["config.js", "api.js", "app.js", "demo-data.js", "suggest.js", "member.js", "exercises.js", "ui.js", "index.html", "../frontend/notify.js", "notify-sw.js"];
  it("서버 주소는 config.js 한 곳에만 있고, 구단용 주소와 비밀 키가 없다", () => {
    const club = read("../../supabase/morning-schedule.sql").match(/https:\/\/(\w+)\.supabase\.co/)![1];
    for (const f of files) { expect(read(`../${f}`)).not.toContain(club); expect(read(`../${f}`)).not.toMatch(/sb_secret|eyJ[A-Za-z0-9_-]{20}/); if (f !== "config.js") expect(read(`../${f}`)).not.toMatch(/supabase\.co|sb_publishable/); }
    expect(read("../config.js")).toMatch(/url: 'https:\/\/\w+\.supabase\.co', anonKey: 'sb_publishable_/);
  });
  it("?demo 로 열면 서버 설정이 있어도 가상 회원으로 연다", () => { const c = { url: "https://x", anonKey: "k" }; expect(A.create(c, true).mode).toBe("demo"); expect(A.create(c, false).mode).toBe("live"); expect(A.create({ url: "", anonKey: "" }).mode).toBe("demo"); });
  it("운동 사진 저장소와 HTML 넣기를 쓰지 않는다", () => { for (const f of files) expect(read(`../${f}`)).not.toMatch(/free-exercise-db|innerHTML|insertAdjacentHTML|document\.write/); });
  it("기본 운동 SQL 이 운동 목록과 같다", () => { expect(spawnSync("node", [new URL("../tools/build-exercises.cjs", import.meta.url).pathname, "--check"]).status).toBe(0); });
});

describe("홈: 펼친 회원의 컨디션 점수", () => {
  it("묶어 둔 계산이 서버 함수(my-condition/score.ts)와 같다", async () => { expect(read("../condition-score.js") === await bundle()).toBe(true); });
  it("회원 앱과 같은 점수가 나온다. 통증·답 없음·기록 부족이면 숫자가 없다", async () => {
    const { conditionScore } = await import("../../supabase/functions/my-condition/score.ts"); let n = 0;
    for (const x of await home()) {
      const m = await by(x.id), r: any = conditionScore(m.rows, new Date("2026-12-29T03:00:00Z"), "Asia/Seoul", m.med), v = C.score(m, T);
      if (r.state === "score") { n++; expect(v.value).toBe(r.score); expect(v.items.length).toBe(r.items.length); expect(v.items[0]).toMatch(/^피로 .+ \(평소 .+\)$/); } else expect(v.value).toBeUndefined();
    }
    expect(n).toBeGreaterThan(10);
    expect(C.score(await by("b"), T).text).toBe("통증 확인 먼저"); expect(C.score(await by("d"), T).text).toBe("오늘 답이 없습니다");
    const few = await by("a"); few.rows = few.rows.slice(-5); expect(C.score(few, T).text).toBe("9일 데이터가 더 필요합니다");
    expect(C.score({ ...(await by("a")), hurt: "hurt" }, T).value).toBeUndefined(); // 운동하다 아파서 멈춘 회원
  });
  it("점수로 순서를 정하거나 운동을 고르지 않는다", () => { expect(read("../suggest.js")).not.toMatch(/CenterScore|\.score\(/); expect(read("../app.js").match(/C\.score\(/g)?.length).toBe(1); });
});
