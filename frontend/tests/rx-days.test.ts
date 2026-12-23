// 실행: bun test ./frontend/tests/rx-days.test.ts
import { expect, test } from "bun:test";
import "../rx-days.js";
const R = (globalThis as any).StriveRx;
const T = "2026-12-24"; // 목
const rx = (o: object = {}) => ({ status: "active", from_date: "2026-12-28", to_date: "2027-01-10", weekdays: [1, 3, 5], ...o });
const range = (from: string, n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 864e5).toISOString().slice(0, 10));
const hit = (w: object, from = "2026-12-20", n = 40) => range(from, n).filter((d) => R.onDay(w, d, T));

test("2주 월·수·금은 6일만", () => {
  expect(hit(rx())).toEqual(["2026-12-28", "2026-12-30", "2027-01-01", "2027-01-04", "2027-01-06", "2027-01-08"]);
});
test("요일이 비면 기간 안의 매일, 하루짜리는 그날만", () => {
  expect(hit(rx({ weekdays: null })).length).toBe(14);
  expect(hit(rx({ weekdays: [] })).length).toBe(14);
  expect(hit(rx({ to_date: "2026-12-28", weekdays: null }))).toEqual(["2026-12-28"]);
});
test("종료일이 없으면 다음 주에도, 일요일은 7", () => {
  expect(hit(rx({ to_date: null, weekdays: [2, 7] }), "2027-02-01", 14)).toEqual(["2027-02-02", "2027-02-07", "2027-02-09", "2027-02-14"]);
});
test("취소는 빠지고 완료는 오늘까지", () => {
  expect(hit(rx({ status: "cancelled" }))).toEqual([]);
  expect(hit(rx({ status: "completed", from_date: "2026-12-22", weekdays: null }))).toEqual(["2026-12-22", "2026-12-23", T]);
});
test("저장 전 확인: 기간 안에 고른 요일이 없음", () => {
  expect(R.hasAnyDay("2026-12-28", "2026-12-30", [5])).toBe(false);
  expect(R.hasAnyDay("2026-12-28", "2027-01-01", [5])).toBe(true);
  expect(R.hasAnyDay("2026-12-28", "2026-12-27", null)).toBe(false);
  expect(R.hasAnyDay("2026-12-28", null, [5])).toBe(true);
});
test("기간 표시", () => {
  expect(R.periodText(rx())).toBe("12-28 ~ 01-10 · 월 수 금");
  expect(R.periodText(rx({ to_date: null, weekdays: null }))).toBe("12-28 ~ · 매일");
  expect(R.periodText(rx({ to_date: "2026-12-28" }))).toBe("12-28");
});
