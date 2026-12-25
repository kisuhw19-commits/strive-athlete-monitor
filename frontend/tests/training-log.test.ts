// 실행: bun test ./frontend/tests/training-log.test.ts
import { expect, test } from "bun:test";
import "../training-log.js";
const L = (globalThis as any).StriveLog;

test("긴 변만 2400 으로 줄이고 작은 사진은 그대로", () => {
  expect(L.fit(4032, 3024)).toEqual({ w: 2400, h: 1800 });
  expect(L.fit(3024, 4032)).toEqual({ w: 1800, h: 2400 });
  expect(L.fit(800, 600)).toEqual({ w: 800, h: 600 });
});
test("하루 일정에만 붙인다", () => {
  expect(L.allowed({ ranged: false, bulk: false, days: 0 })).toBe(true);
  expect(L.allowed({ ranged: true, bulk: false, days: 0 })).toBe(false);   // 기간 등록
  expect(L.allowed({ ranged: false, bulk: true, days: 1 })).toBe(true);    // 같은 날 여러 선수
  expect(L.allowed({ ranged: false, bulk: true, days: 5 })).toBe(false);   // 여러 날 묶음 수정
});
test("다른 일정이 쓰는 사진은 지우지 않는다", () => {
  expect(L.orphans(["t/a.jpg", "t/b.jpg"], [{ log_paths: ["t/b.jpg"] }, { log_paths: null }])).toEqual(["t/a.jpg"]);
  expect(L.orphans(["t/a.jpg"], [])).toEqual(["t/a.jpg"]);
});
