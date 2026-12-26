// 실행: bun test ./frontend/tests/staff-role.test.ts
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import "../staff-role.js";
const S = (globalThis as any).StriveStaff;
const rpc = (n: string) => S.isWrite(`https://x.test/rest/v1/rpc/${n}`, "POST");

test("역할 5가지, 열람 전용은 구단 관계자뿐, 의무 트레이너는 MEDICAL 만", () => {
  expect(Object.values(S.ROLES).map((r: any) => r.name)).toEqual(["의무 트레이너", "피지컬 코치", "코치", "감독", "구단 관계자"]);
  expect(Object.keys(S.ROLES).filter(S.readOnly)).toEqual(["club_official"]);
  expect(S.sections("medical_trainer")).toEqual(["medical"]);
  for (const r of ["physical_coach", "coach", "head_coach", "club_official"]) expect(S.sections(r)).toBeNull();
});

test("화면이 부르는 읽기 함수는 막지 않는다", () => {
  for (const n of ["get_team_overview", "get_coach_contexts", "list_gps_upload_dates", "coach_list_invite_codes", "my_coach_status"]) expect(rpc(n)).toBe(false);
  expect(S.isWrite("https://x.test/rest/v1/training_plan?select=*", "GET")).toBe(false);
  expect(S.isWrite("https://x.test/functions/v1/account-password", "POST")).toBe(false); // 본인 비밀번호 변경
});

test("대시보드와 선수 상세가 부르는 저장 함수는 모두 저장으로 본다", () => {
  const src = ["coach-dashboard.html", "player-detail.html", "morning-check.js"].map((f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8")).join("\n");
  const names = new Set([...src.matchAll(/(?:rpc\/|liveRpc\('|sb\.rpc\(')([a-z_]+)/g)].map((m) => m[1]));
  const reads = [...names].filter((n) => !rpc(n));
  expect(reads.filter((n) => !/^(get_|list_|my_|coach_list_)/.test(n))).toEqual([]);
  expect(names.size).toBeGreaterThan(30);
  expect(S.isWrite("https://x.test/rest/v1/training_plan?id=eq.1", "DELETE")).toBe(true);
  for (const f of ["ai-query", "ai-prescribe-workout", "send-push"]) expect(S.isWrite(`https://x.test/functions/v1/${f}`, "POST")).toBe(true);
});

test("훈련 심박 구간은 구단 관계자에게만 가린다. 화면은 조회 전에 역할을 확인한다", () => {
  expect(S.sessionHr("club_official")).toBe(false);
  for (const r of ["physical_coach", "coach", "head_coach", null, undefined]) expect(S.sessionHr(r)).toBe(true);
  const f = (n: string) => readFileSync(new URL(`../${n}`, import.meta.url), "utf8");
  expect(f("coach-dashboard.html")).toContain("if (StriveStaff.sessionHr(StriveStaff.role())) data.hr_sessions =");
  expect(f("player-detail.html")).toContain('id="hrCard" hidden');
});
