// 실행: bun test ./frontend/tests/workout-requests.test.ts
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import "../workout-requests.js";
import "../staff-role.js";
const R = (globalThis as any).StriveRequests, S = (globalThis as any).StriveStaff, NOW = Date.parse("2026-12-31T10:00:00Z");
const row = (more = {}) => ({ id: "r1", player_id: "p1", name: "가상하나", body: "상체 30분", created_at: "2026-12-31T09:30:00Z", ...more });
const view = (more = {}) => R.view({ rows: [row()], bell: "off", busy: false, failed: false, ...more }, NOW);
test("보낸 지 얼마나 됐는지", () => {
  const at = (iso: string) => R.ago(iso, NOW);
  expect([at("2026-12-31T09:59:40Z"), at("2026-12-31T09:01:00Z"), at("2026-12-31T07:00:00Z"), at("2026-12-29T09:00:00Z"), at("2026-12-31T10:05:00Z")]).toEqual(["방금", "59분 전", "3시간 전", "2일 전", "방금"]);
});
test("이름, 요청 글, 세 가지 버튼", () => { const h = view(); for (const t of ["가상하나", "상체 30분", "30분 전", "AI 처방 만들기", "직접 만들기", "운동 없이 끝내기", "<em>1</em>"]) expect(h).toContain(t); });
test("선수가 적은 글은 화면 코드로 바뀌지 않는다", () => { const h = view({ rows: [row({ name: "<b>x", body: '<img src=x onerror="a">', id: '"><i' })] }); expect(h).not.toMatch(/<img|<b>x|"><i/); expect(h).toContain("&lt;img"); });
test("요청이 없을 때와 못 읽었을 때를 구분한다", () => { expect(view({ rows: [] })).toContain("기다리는 요청이 없습니다"); const f = view({ rows: [], failed: true }); expect(f).toContain("불러오지 못했습니다"); expect(f).not.toContain("없습니다."); });
test("처리하는 동안 두 번 누를 수 없다", () => expect(view({ busy: true }).match(/ disabled/g)!.length).toBe(3));
test("버튼은 열람 전용 계정에서 숨는다", () => { const h = view(); expect(h).toMatch(/class="wr-act" data-write/); expect(h).toMatch(/data-wr="bell" data-write/); });
test("구단 관계자와 의무 트레이너에게는 요청을 불러오지 않는다", () => {
  const can = (role: string | null) => R.canSee({ role: () => role, readOnly: S.readOnly, medicalOnly: S.medicalOnly });
  expect(["physical_coach", "coach", "head_coach", null].map(can)).toEqual([true, true, true, true]); expect(["club_official", "medical_trainer"].map(can)).toEqual([false, false]);
  expect(S.isWrite("https://x.test/rest/v1/rpc/close_workout_request", "POST")).toBe(true); expect(S.isWrite("https://x.test/functions/v1/workout-push", "POST")).toBe(true); expect(S.isWrite("https://x.test/rest/v1/rpc/get_workout_requests", "POST")).toBe(false);
});
test("알림 상태마다 할 일을 알려 준다", () => { expect(R.bellText("home")).toContain("홈 화면"); expect(R.bellText("denied")).toContain("알림 허용"); expect(R.bellText("no")).toContain("받을 수 없습니다"); });
test("알림 워커는 화면 파일을 저장하거나 가로채지 않고, 선수용 워커와 폴더가 다르다", () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8"), w = read("../push/notify-sw.js").replace(/^\/\/.*$/gm, "");
  expect(w).not.toMatch(/caches|'fetch'|importScripts|claim/); expect(read("../workout-requests.js")).toContain("scope: './push/'");
});
