// 실행: bun test ./frontend/tests/week-entry.test.ts
import { expect, test } from "bun:test";
import "../sched-range.js";
import "../home-calendar.js";
import "../week-entry.js";
const W = (globalThis as any).StriveWeek, R = (globalThis as any).StriveRange, H = (globalThis as any).StriveHomeCal;
const A = "2026-12-28"; // 월요일. 해를 넘기는 주
const L = (d: string, type = "training", title = "", more = {}) => ({ d, type, title, time: "", place: "", ha: "home", ...more });
const Q = (lines: any[], more = {}) => ({ anchor: A, lines, old: [], mode: "all", ids: [], fillRest: false, ...more });
const ctx = (toLocal = (date: string, time: string) => ({ date, time })) => { let n = 0; return { team: "t1", tz: "Asia/Seoul", toLocal, uuid: () => `u${++n}`, withPlace: R.withPlace }; };
const rank = (off: number) => (off >= 3 ? off + 1.5 : off > 0 ? off + 0.1 : -off);

test("해를 넘기는 주의 날짜", () => expect(W.week(A)).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]));
test("하루 두 번 훈련 + 경기 + 휴식", () => {
  const q = Q([L(A, "training", "SSG 4v4", { time: "10:30", place: "보조구장" }), L(A, "gym", "", { time: "15:00" }), L("2027-01-02", "match", "가상 시티", { time: "14:00", place: "주경기장", ha: "away" }), L("2027-01-03", "rest")]);
  expect(W.problem(q)).toBeNull();
  expect(W.summary(q, "팀 전체")).toBe("훈련 2 · 경기 1 · 휴식 1 · 팀 전체 → 4건 저장");
  const { matches, plans } = W.rows(q, ctx());
  expect(matches).toEqual([expect.objectContaining({ match_date: "2027-01-02", kickoff_time: "14:00", opponent: "가상 시티", home_away: "away", venue: "주경기장", owner_player_id: null, group_id: null })]);
  expect(plans.map((p: any) => [p.plan_date, p.session_time, p.session_type, p.title, p.description])).toEqual([
    [A, "10:30", "training", "SSG 4v4", "📍 보조구장"], [A, "15:00", "gym", "보강", null], ["2027-01-03", null, "rest", "휴식", null]]);
  expect(new Set(plans.map((p: any) => Object.keys(p).join())).size).toBe(1); // 한 요청의 줄은 칸 이름이 같아야 저장된다
});
test("저장을 막는 경우", () => {
  expect(W.problem(Q([L("2027-01-02", "match", " ")]))).toBe("1/2 경기의 상대 팀을 적어 주세요.");
  expect(W.problem(Q([L(A), L(A, "rest")]))).toContain("12/28에 휴식과");
  expect(W.problem(Q([L(A, "rest"), L(A, "rest")]))).toContain("휴식과");
  expect(W.problem(Q([]))).toContain("추가해 주세요");
  expect(W.problem(Q([L(A)], { mode: "many" }))).toContain("선수를 선택");
  expect(W.problem(Q([L("2027-01-10", "match", "")]))).toContain("추가해 주세요"); // 다른 주에 적은 것은 보지 않는다
  expect(W.problem(Q(Array.from({ length: 6 }, () => L(A)), { mode: "many", ids: Array.from({ length: 90 }, (_, i) => `p${i}`) }))).toContain("500건");
});
test("이미 저장된 휴식·훈련과 부딪히는지는 같은 대상끼리만 본다", () => {
  const team = [{ d: A, type: "training", who: null }];
  expect(W.problem(Q([L(A, "rest")], { old: team }))).toContain("휴식과");
  expect(W.problem(Q([L(A)], { old: [{ d: A, type: "rest", who: null }] }))).toContain("휴식과");
  expect(W.problem(Q([L(A, "rest")], { old: team, mode: "one", ids: ["a"] }))).toBeNull(); // 팀은 훈련, 이 선수만 휴식
  expect(W.problem(Q([L(A, "rest")], { old: [{ d: A, type: "training", who: "a" }] }))).toBeNull();
});
test("비워 둔 날을 휴식으로: 저장된 일정이 있는 날은 건너뛴다", () => {
  const old = [{ d: "2026-12-29", type: "training", who: null }, { d: "2026-12-30", type: "training", who: "a" }];
  const days = (q: any) => W.rows(q, ctx()).plans.filter((p: any) => p.session_type === "rest").map((p: any) => p.plan_date.slice(8)).join();
  expect(days(Q([L(A)], { old, fillRest: true }))).toBe("30,31,01,02,03");
  expect(days(Q([L(A)], { old, fillRest: true, mode: "one", ids: ["a"] }))).toBe("31,01,02,03");
  expect(W.rows(Q([L(A)], { old }), ctx()).plans.length).toBe(1);
});
test("여러 명 3명 5줄 = 15건, 같은 줄끼리 묶음 5개", () => {
  const { plans } = W.rows(Q(W.week(A).slice(0, 5).map((d: string) => L(d)), { mode: "many", ids: ["a", "b", "c"] }), ctx());
  const g = Map.groupBy(plans, (p: any) => p.group_id) as Map<string, any[]>;
  expect([plans.length, g.size]).toEqual([15, 5]);
  for (const x of g.values()) expect([new Set(x.map((p) => p.plan_date)).size, x.length]).toEqual([1, 3]);
  expect(W.rows(Q([L(A)], { mode: "many", ids: ["a"] }), ctx()).plans[0].group_id).toBeNull();
});
test("시각은 활동 지역으로 바꾸고, 시각이 없으면 날짜를 그대로 둔다", () => {
  const { plans } = W.rows(Q([L(A, "training", "", { time: "00:30" }), L("2026-12-30")], { mode: "one", ids: ["a"] }), ctx(() => ({ date: "2026-12-27", time: "23:30" })));
  expect(plans.map((p: any) => [p.plan_date, p.session_time])).toEqual([["2026-12-27", "23:30"], ["2026-12-30", null]]);
});
test("지난주 불러오기: 토요일 경기 → 일요일 경기면 하루씩 밀린다", () => {
  const last = [L("2026-12-22", "training", "SSG"), L("2026-12-24", "training", "전술"), L("2026-12-26", "match", "가상 A"), L("2026-12-27", "boost", "보강")];
  const matchDays = ["2026-12-26", "2027-01-03"], mdOf = (d: string) => H.mdOf(d, matchDays, rank)?.text || "";
  const by = (b: string, busyDays: string[] = []) => W.copy({ by: b, anchor: A, last, matchDays, busyDays, mdOf });
  expect(by("md").lines.map((s: any) => [s.d, s.title])).toEqual([["2026-12-30", "SSG"], ["2027-01-01", "전술"]]); // MD-4, MD-2
  expect(by("dow").lines.map((s: any) => [s.d, s.title, s.type])).toEqual([["2026-12-29", "SSG", "training"], ["2026-12-31", "전술", "training"]]); // 일요일은 이번 주 경기
  expect(by("dow", ["2026-12-29"])).toMatchObject({ kept: ["2026-12-29"], none: false });
  expect(W.copy({ by: "dow", anchor: A, last: [last[2]], matchDays, busyDays: [], mdOf }).none).toBe(true);
});
test("장소: 설명의 다른 줄은 남는다", () => {
  expect(R.place("전술\n📍 보조구장")).toBe("보조구장");
  expect(R.noPlace("전술\n📍 보조구장\n둘째")).toBe("전술\n둘째");
  expect(R.withPlace("전술\n📍 옛 장소", "새 장소")).toBe("전술\n📍 새 장소");
  expect(R.withPlace("전술\n📍 옛 장소", "")).toBe("전술");
  expect([R.withPlace("", " "), R.place(null)]).toEqual(["", ""]);
});
