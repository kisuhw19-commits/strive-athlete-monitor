// 실행: bun test frontend/tests/morning-check.test.ts
import { describe, expect, it } from "bun:test";
import "../morning-check.js";
const M = (globalThis as any).StriveMorning;
const NOW = new Date("2026-12-23T00:00:00Z"); // 한국 09:00, 말레이시아 08:00
const T = "2026-12-23", d = (n: number) => M.addDays(T, -n);
const app = (f: number, s: number, o: object = {}) => ({ fatigue_1_10: f, soreness_1_10: s, stress_1_10: 3, mood_1_10: 7, total: 11 - f + 11 - s + 8 + 7, ...o });
const P = (o: object = {}) => ({ id: "A", name: "가", team: "t", ...o });
const run = (rows: object[], p = P(), now = NOW) => M.assess(p, rows, now);
const hist = (n: number, mk: (i: number) => object) => Array.from({ length: n }, (_, i) => ({ date: d(i + 1), ...mk(i + 1) }));
const calm = (i: number) => ({ wellness: app(3 + (i % 2), 3) }); // 피로 점수 7~8

describe("분류", () => {
  it("답이 없으면 미수신 — 기기 값이 정상이어도 이상 없음이 아니다", () => {
    expect(run([]).group).toBe("missing");
    const r = run([{ date: T, whoop: { recovery_score: 80, hrv_rmssd_ms: 90, sleep_hours: 8 } }]);
    expect([r.group, r.answered, r.device.received]).toEqual(["missing", false, true]);
    expect(run([{ date: T, wellness: { sleep_hours: null, mood: null } }]).answered).toBe(false);
  });
  it("평소와 비슷하면 이상 없음, 기록 14일 미만이면 비교하지 않고 표시만", () => {
    const r = run([...hist(20, calm), { date: T, wellness: app(4, 3) }]);
    expect([r.group, r.baseline]).toEqual(["ok", null]);
    const s = run([...hist(13, calm), { date: T, wellness: app(6, 3) }]);
    expect([s.group, s.baseline]).toEqual(["ok", 13]);
  });
  it("피로: 평소보다 2점·1.5SD 이상 나쁨, 3점 이하는 기록 수와 무관", () => {
    expect(run([...hist(20, calm), { date: T, wellness: app(6, 3) }]).check[0]).toContain("피로 평소보다 나쁨 5/10 (평소 7.5)");
    expect(run([...hist(20, calm), { date: T, wellness: app(5, 3) }]).group).toBe("ok"); // 1.5점 차이
    expect(run([{ date: T, wellness: app(8, 3) }]).check[0]).toBe("피로 심함 3/10");
  });
  it("저장 형식: 시트는 높을수록 좋음, 웹 폼은 근육통만", () => {
    expect(M.wellness({ source: "google_sheets_webapp", fatigue: 8, muscle_soreness: 9, total: 42 })).toMatchObject({ fatigue: 8, soreness: 9, max: 50 });
    expect(M.wellness(app(3, 2))).toMatchObject({ fatigue: 8, soreness: 9, max: 40 });
    expect(M.wellness({ mood: 4, muscle_soreness: 5, stress: 1 })).toMatchObject({ fatigue: null, soreness: 2 });
  });
  it("기기: 회복 34 미만, 심박 +7 초과, 수면 이틀 연속 6시간 미만", () => {
    const w = (o: object) => ({ whoop: { resting_hr_bpm: 50, sleep_hours: 7.5, recovery_score: 60, ...o } });
    const base = hist(20, (i) => ({ ...calm(i), ...w({}) }));
    const today = (o: object) => run([...base, { date: T, wellness: app(3, 3), ...w(o) }]);
    expect(today({}).group).toBe("ok");
    expect(today({ recovery_score: 33 }).check).toEqual(["회복 낮음 33"]);
    expect(today({ recovery_score: 34 }).group).toBe("ok");
    expect(today({ resting_hr_bpm: 58 }).check[0]).toContain("심박 높음 58");
    expect(today({ resting_hr_bpm: 57 }).group).toBe("ok");
    expect(today({ sleep_hours: 5 }).group).toBe("ok");
    base[0] = { date: d(1), ...calm(1), ...w({ sleep_hours: 5.5 }) } as any;
    expect(run([...base, { date: T, wellness: app(3, 3), ...w({ sleep_hours: 5 }) }]).check[0]).toContain("2일째");
    expect(run([...base, { date: T, wellness: app(3, 3), ...w({ sleep_hours: 0.1 }) }]).group).toBe("ok");
  });
  it("HRV: 하루 낮은 것으로는 표시하지 않고, 7일 평균이 3일 연속 낮아야 표시", () => {
    const s = (low: number) => Array.from({ length: 35 }, (_, i) => ({ date: d(i), v: i < low ? 45 : 80 + (i % 5) }));
    expect(M.hrvLow(s(1), T)).toBe(false);
    expect(M.hrvLow(s(6), T)).toBe(true);
    expect(M.hrvLow(s(6).slice(1), T)).toBe(false); // 오늘 값 없음
    expect(M.hrvLow(s(6).slice(0, 10), T)).toBe(false); // 기준 부족
  });
  it("매일 3문항: 스트레스·기분·합계가 없어도 답한 것으로 보고 낮은 점수로 계산하지 않는다", () => {
    const short = (f: number, s: number) => ({ fatigue_1_10: f, soreness_1_10: s, stress_1_10: null, mood_1_10: null, sleep_hours: null, total: null, survey_version: 2 });
    const r = run([...hist(20, calm), { date: T, wellness: short(4, 3), pain: [] }]);
    expect([r.group, r.answered, r.check.length]).toEqual(["ok", true, 0]);
    expect(run([...hist(20, calm), { date: T, wellness: short(6, 3) }]).check[0]).toContain("피로 평소보다 나쁨");
  });
  it("수면: 기기 값이 먼저, 없을 때만 직접 입력을 출처와 함께 표시", () => {
    const w = app(3, 3, { sleep_hours: 7.25 });
    expect(run([{ date: T, wellness: w }]).info).toContain("수면 7시간 15분 (직접 입력)");
    expect(run([{ date: T, wellness: w, whoop: { sleep_hours: 6.4 } }]).info).toContain("수면 6시간 24분");
    expect([M.hm(7), M.hm(6.999), M.hm(0.5)]).toEqual(["7시간", "7시간", "0시간 30분"]);
  });
  it("코치가 대신 넣은 답은 답변으로 세고 따로 표시한다", () => {
    const w = { fatigue_1_10: 4, soreness_1_10: 3, submitted_source: "coach_proxy", pain: false };
    const r = run([{ date: T, wellness: w, pain: [] }]);
    expect([r.answered, r.group, r.proxy.fatigue_1_10]).toEqual([true, "ok", 4]);
    expect(run([{ date: T, wellness: app(3, 3) }]).proxy).toBeNull();
  });
  it("두 기기면 WHOOP 값만 쓴다", () => {
    const r = run([{ date: T, wellness: app(3, 3), whoop: { hrv_rmssd_ms: 98 }, apple_health: { hrv_sdnn_ms: 40 } }]);
    expect(r.device.label).toBe("WHOOP"); expect(r.info.join()).toContain("HRV 98ms"); expect(r.info.join()).not.toContain("40");
  });
});
describe("통증", () => {
  const ok = { date: T, wellness: app(3, 3) };
  it("오늘 신고, 지난 신고 유지, 직접 없음이면 해제, 8일 지나면 사라짐", () => {
    expect(run([{ ...ok, injury: true, pain: ["오른쪽 햄스트링"] }]).pain[0]).toBe("오늘 통증 신고: 오른쪽 햄스트링");
    expect(run([{ date: d(2), injury: true, pain: ["무릎"] }, ok]).pain[0]).toContain("12/21 통증 신고: 무릎 · 이후 확인 안 됨");
    expect(run([{ date: d(2), injury: true, pain: ["무릎"] }, { ...ok, pain: [] }]).group).toBe("ok");
    expect(run([{ date: d(8), injury: true }, ok]).group).toBe("ok");
    expect(run([{ date: d(1), injury: true }]).group).toBe("pain");
  });
  it("증상까지 보여주고, 코치가 복귀 확인하기 전에는 '없음'이라고 답해도 남는다", () => {
    const rows = [{ date: d(2), injury: true, pain: ["햄스트링"], pain_detail: "뛸 때 당김" }, { ...ok, pain: [] }];
    const A = (open: any, rs: object[] = rows) => M.assess(P(), rs, NOW, open);
    expect(A({ since: d(2), areas: ["햄스트링"] }).pain).toEqual(["12/21 통증 신고: 햄스트링 — 뛸 때 당김 · 복귀 확인 전 3일째"]);
    expect(A(null).group).toBe("ok"); // 복귀 확인됨
    const cleared = A(null, [{ ...ok, injury: true, pain: ["발목"], pain_detail: "접질림" }]); // 오늘 신고했지만 복귀 확인을 누른 경우
    expect([cleared.group, cleared.info[0]]).toEqual(["ok", "오늘 통증 신고 · 복귀 확인됨"]);
    expect(A(undefined, [{ ...ok, injury: true, pain: ["발목"] }]).group).toBe("pain"); // 부상 상태를 못 읽었으면 그대로 보여준다
    expect(A({ since: T, areas: ["발목"] }, [{ ...ok, injury: true, pain: ["발목"] }]).pain).toEqual(["오늘 통증 신고: 발목"]);
    expect(A({ since: d(40), areas: ["무릎"] }, [ok]).pain[0]).toContain("무릎 · 복귀 확인 전 41일째");
  });
  it("메모: 통증은 올리고, 없음·일반 메모는 올리지 않는다", () => {
    for (const s of ["왼쪽 종아리 뻐근", "무릎이 아파요", "통증 없는데 발목 불편", "허벅지 당김"]) expect([s, M.painNote(s)]).toEqual([s, true]);
    for (const s of ["통증 없음", "통증없습니다", "아픈 곳 없음", "몸 가벼움", "특이사항 없음", "안 아픔", "불편함은 없습니다", ""]) expect([s, M.painNote(s)]).toEqual([s, false]);
    expect(run([{ date: d(1), sessions: [{ note: "햄스트링 통증" }] }, ok]).pain[0]).toBe("어제 메모: 햄스트링 통증");
    expect(run([{ date: d(2), sessions: [{ note: "햄스트링 통증" }] }, ok]).group).toBe("ok");
  });
});
describe("날짜", () => {
  it("선수가 있는 곳의 오늘로 판단한다", () => {
    const late = new Date("2026-12-22T15:30:00Z"); // 한국 23일 00:30, 말레이시아 22일 23:30
    const rows = [{ date: "2026-12-22", wellness: app(3, 3) }];
    expect(run(rows, P(), late).group).toBe("missing");
    expect(run(rows, P({ timezone: "Asia/Kuala_Lumpur" }), late).group).toBe("ok");
    expect(run(rows, P({ timezone: "bad" }), late).today).toBe("2026-12-23");
  });
  it("집계: 미수신 명단에는 통증 선수도 들어간다", () => {
    const r = M.build([P(), P({ id: "B", name: "나" })], [{ player_id: "A", date: d(1), injury: true }, { player_id: "B", ...ok2 }], NOW);
    expect([r.pain.length, r.missing.length, r.ok.length, r.answered]).toEqual([1, 1, 1, 1]);
  });
});
const ok2 = { date: T, wellness: app(3, 3) };
