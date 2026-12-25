// 실행: bun test ./frontend/tests/sched-range.test.ts
import { expect, test } from "bun:test";
import "../sched-range.js";
const R = (globalThis as any).StriveRange;
const base = { from: "2026-12-28", to: "2027-01-10", weekdays: [1, 3, 5] };

test("해가 바뀌는 2주, 월·수·금, 선수 2명 = 12건", () => {
  const p = R.plan({ ...base, ids: ["a", "b"] });
  expect([p.rows.length, p.days, p.problem]).toEqual([12, 6, null]);
  expect(R.summary({ ...base, people: "선수 2명" }, p)).toBe("12/28 ~ 1/10 · 월 수 금 · 6일 · 선수 2명 → 12건");
});
test("하루, 전체는 1건", () => {
  const o = { from: "2026-12-28", to: "2026-12-28", weekdays: null };
  const p = R.plan({ ...o, ids: [null] });
  expect(p.rows).toEqual([{ day: "2026-12-28", id: null }]);
  expect(R.summary({ ...o, people: "팀 전체" }, p)).toBe("12/28 · 1일 · 팀 전체 → 1건");
});
test("경기일은 그 선수에게서만 빠진다", () => {
  const p = R.plan({ ...base, weekdays: null, ids: ["a", "b"], skip: (d: string, id: string) => d === "2027-01-02" && id === "a" });
  expect([p.rows.length, p.days, p.skipped]).toEqual([27, 14, 1]);
});
test("저장을 막는 경우", () => {
  const ok = { from: "2026-12-28", to: "2026-12-28", mode: "all", ids: [] };
  expect(R.problem(ok)).toBeNull();
  expect(R.problem({ ...ok, to: "2026-12-27" })).toContain("빠릅니다");
  expect(R.problem({ ...ok, mode: "many" })).toContain("선수");
  expect(R.problem({ ...ok, mode: "one" })).toContain("선수");
  expect(R.problem({ ...ok, to: "2027-12-28" })).toContain("92일");
  expect(R.problem({ ...ok, to: "2027-03-29" })).toBeNull();
  expect(R.problem({ ...ok, to: "2027-03-30" })).toContain("92일");
  expect(R.plan({ from: "2026-12-28", to: "2026-12-30", weekdays: [5], ids: [null] }).problem).toContain("맞는 날이 없습니다");
  expect(R.plan({ from: "2026-12-28", to: "2027-03-20", weekdays: null, ids: Array(10).fill("a") }).problem).toContain("500건");
});
test("묶음 범위와 달력 한 칸", () => {
  const g = [{ id: 1, plan_date: "2026-12-28", group_id: "g" }, { id: 2, plan_date: "2026-12-28", group_id: "g" }, { id: 3, plan_date: "2026-12-30", group_id: "g" }];
  expect(["one", "after", "all"].map((s) => R.scoped(g, g[2], s, "plan_date").length)).toEqual([1, 1, 3]);
  expect(R.scoped(g, g[0], "after", "plan_date").length).toBe(3);
  expect(R.collapse([{ id: 9 }, g[0], g[1], { id: 8 }]).map((x: any[]) => x.length)).toEqual([1, 2, 1]);
});
test("팀 MD 는 팀 경기만", () => {
  const m = [{ owner_player_id: "a" }, { owner_player_id: null }];
  expect([R.mdMatches(m, false).length, R.mdMatches(m, true).length]).toEqual([1, 2]);
});
