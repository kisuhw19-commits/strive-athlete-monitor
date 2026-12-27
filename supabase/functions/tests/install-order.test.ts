// 새 DB 설치 순서(supabase/install/order.txt)에 빠진 SQL 파일이 없는지 확인한다.
// 실제로 빈 DB 에 넣어 보는 확인은 supabase/install/check.sh
import { expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";

const dir = new URL("../../", import.meta.url).pathname;
const text = readFileSync(dir + "install/order.txt", "utf8");
const run = text.split("\n").filter((l) => l && !l.startsWith("#"));
const skip = [...text.matchAll(/^# 제외 (\S+\.sql)/gm)].map((m) => m[1]);
const files = readdirSync(dir).filter((f) => f.endsWith(".sql"));

it("모든 SQL 파일이 설치 순서나 제외 목록에 한 번씩 있다", () => {
  expect([...run, ...skip].sort()).toEqual([...files].sort());
});
it("예시 자료는 설치하지 않는다", () => {
  expect(run.filter((f) => /sample|seed|mu16/.test(f))).toEqual([]);
});
it("선수 앱에 저작권이 확인되지 않은 운동 사진을 보내지 않는다", () => {
  expect(readFileSync(dir + "player-week-schedule.sql", "utf8")).not.toContain("cdn.jsdelivr.net");
  expect(readFileSync(dir + "../frontend/coach-dashboard.html", "utf8")).not.toContain("yuhonas/free-exercise-db");
});
