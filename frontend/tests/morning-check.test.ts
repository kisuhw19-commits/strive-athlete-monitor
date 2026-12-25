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
    expect(today({ sleep_hours: 6.1 }).group).toBe("ok"); // 평소보다 1시간 24분 짧음
    expect(today({ sleep_hours: 6 }).check[0]).toBe("수면 6시간, 평소보다 1시간 30분 짧음");
    base[0] = { date: d(1), ...calm(1), ...w({ sleep_hours: 5.5 }) } as any;
    expect(run([...base, { date: T, wellness: app(3, 3), ...w({ sleep_hours: 5 }) }]).check[0]).toContain("이틀 연속");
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
describe("등급 (명세 §6.2.1)", () => {
  // 평소: 피로 7~8점, 근육통 8점, 수면 7시간 30분, 심박 50, HRV 80대
  const dev = (o: object = {}) => ({ whoop: { resting_hr_bpm: 50, sleep_hours: 7.5, recovery_score: 60, hrv_rmssd_ms: 82, ...o } });
  const past = (over: (i: number) => object | null = () => ({})) => Array.from({ length: 34 }, (_, k) => k + 1).flatMap((i) => {
    const o = over(i);
    return o == null ? [] : [{ date: d(i), ...calm(i), ...dev({ hrv_rmssd_ms: 80 + (i % 5) }), ...o }];
  });
  const lowHrv = (i: number) => (i <= 6 ? dev({ hrv_rmssd_ms: 45 }) : {});
  const at = (today: object | null, over?: (i: number) => object | null) => run([...past(over), ...(today ? [{ date: T, wellness: app(3, 3), ...dev(), ...today }] : [])]);
  const g = (r: any) => [r.level, r.why];

  it("응답 + 기기 → 먼저 확인", () => {
    const r = at({ wellness: app(6, 3), ...dev({ sleep_hours: 5.3 }) });
    expect(g(r)).toEqual(["first", "피로 높음 + 수면 부족"]);
    expect(r.ask).toContain("회복이 됐는지");
    expect(r.check).toEqual(["피로 평소보다 나쁨 5/10 (평소 7.5)", "수면 5시간 18분, 평소보다 2시간 12분 짧음"]);
  });
  it("심박 높음 + HRV 낮음, 응답 좋음 → 먼저 확인", () => {
    const r = at(dev({ resting_hr_bpm: 60, hrv_rmssd_ms: 45 }), lowHrv);
    expect(g(r)).toEqual(["first", "HRV 낮음 + 심박 높음"]);
    expect(r.ask).toContain("몸살");
  });
  it("응답 좋음 + 수면 부족 + HRV 낮음 → 확인. 응답이 없으면 '응답은 괜찮음' 이라고 쓰지 않는다", () => {
    const bad = dev({ sleep_hours: 5, hrv_rmssd_ms: 45 });
    expect(g(at(bad, lowHrv))).toEqual(["check", "응답은 괜찮음, 기기 값 2개 나쁨"]);
    const none = at({ ...bad, wellness: null }, lowHrv);
    expect([...g(none), none.answered]).toEqual(["check", "기기 값 2개 나쁨", false]);
  });
  it("피로 + 근육통 → 확인 (기기가 정상이거나 없어도)", () => {
    expect(g(at({ wellness: app(6, 6) }))).toEqual(["check", "피로 높음 + 근육통 심함"]);
    expect(g(run([...hist(20, calm), { date: T, wellness: app(6, 6) }]))).toEqual(["check", "피로 높음 + 근육통 심함"]);
  });
  it("3점 이하는 신호가 하나여도 확인, 기록 8일이면 절대 기준만", () => {
    expect(g(at({ wellness: app(8, 3) }))).toEqual(["check", "피로 높음"]);
    expect(run([...hist(8, calm), { date: T, wellness: app(8, 3) }])).toMatchObject({ level: "check", baseline: 8 });
    expect(run([...hist(8, calm), { date: T, wellness: app(6, 3) }]).group).toBe("ok");
    expect(at({ wellness: app(6, 3) }).level).toBe("note"); // 평소보다 나쁘지만 3점 초과, 하나뿐
  });
  it("수면만 부족 → 참고, 3일 이어지면 확인, 중간에 기록이 없으면 끊긴다", () => {
    const short = dev({ sleep_hours: 5 });
    expect(g(at(short))).toEqual(["note", "수면 부족"]);
    expect(at(short, (i) => (i === 1 ? short : {})).level).toBe("note");
    expect(g(at(short, (i) => (i <= 2 ? short : {})))).toEqual(["check", "수면 부족 3일째"]);
    expect(at(short, (i) => (i === 1 ? null : i <= 3 ? short : {})).level).toBe("note");
  });
  it("WHOOP 회복은 다른 기기 신호가 없을 때만 센다", () => {
    expect(g(at(dev({ recovery_score: 20 })))).toEqual(["note", "WHOOP 회복 낮음"]);
    const r = at(dev({ recovery_score: 20, hrv_rmssd_ms: 45 }), (i) => (i <= 4 ? dev({ hrv_rmssd_ms: 45 }) : {}));
    expect(r.check.length).toBe(1);
    expect(r.why).toStartWith("HRV 낮음");
    expect(r.info).toContain("회복 낮음 20"); // 값은 항상 보인다
    expect(g(at({ ...dev({ recovery_score: 20 }), wellness: app(6, 3) }))[0]).toBe("first");
  });
  it("수면 평균은 같은 출처끼리만 비교한다", () => {
    // 기기 평소 7시간 30분, 오늘은 기기 기록 없이 직접 5시간 30분 입력 → 직접 입력 기록이 없어 비교하지 않음
    const r = at({ wellness: app(3, 3, { sleep_hours: 5.5 }), whoop: { resting_hr_bpm: 50 } });
    expect([r.group, r.info.some((x: string) => x.includes("직접 입력"))]).toEqual(["ok", true]);
    const own = hist(20, (i) => ({ wellness: app(3 + (i % 2), 3, { sleep_hours: 8 }) }));
    expect(run([...own, { date: T, wellness: app(3, 3, { sleep_hours: 6 }) }]).check).toEqual(["수면 6시간, 평소보다 2시간 짧음 (직접 입력)"]);
  });
  it("웰니스 합계는 표시만, 통증은 항상 먼저 확인", () => {
    const r = at({ wellness: { ...app(4, 3), total: 15 } });
    expect([r.group, r.info.some((x: string) => x.startsWith("웰니스 합계 낮음"))]).toEqual(["ok", true]);
    expect(g(at({ injury: true, pain: ["무릎"] }))).toEqual(["first", "통증"]);
    const cleared = M.assess(P(), [...past(), { date: T, wellness: app(3, 3), ...dev(), injury: true }], NOW, null);
    expect([cleared.level, cleared.group]).toEqual([null, "ok"]);
  });
  it("모든 선수가 어느 한 곳에는 나오고, 통증 → 신호 수 → 이름순", () => {
    const mk = (id: string, name: string, today: object | null, over?: any) => ({ p: P({ id, name }), rows: [...past(over), ...(today ? [{ date: T, wellness: app(3, 3), ...dev(), ...today }] : [])].map((r) => ({ ...r, player_id: id })) });
    const all = [
      mk("1", "하", { injury: true }), mk("2", "나", { wellness: app(6, 6), ...dev({ sleep_hours: 5 }) }), mk("3", "가", { wellness: app(6, 3), ...dev({ sleep_hours: 5 }) }),
      mk("4", "다", { wellness: app(9, 3) }), mk("5", "라", dev({ sleep_hours: 5 })), mk("6", "마", {}), mk("7", "바", null), mk("8", "사", { wellness: null, ...dev({ sleep_hours: 5 }) }),
    ];
    const r = M.build(all.map((x) => x.p), all.flatMap((x) => x.rows), NOW, new Map([["1", { pending: { since: T, areas: [] }, injuries: [] }]]));
    const n = (k: string) => r[k].map((x: any) => x.name);
    expect([n("first"), n("check"), n("note"), n("ok"), n("missing")]).toEqual([["하", "나", "가"], ["다"], ["라", "사"], ["마"], ["바", "사"]]);
    expect(new Set([...r.first, ...r.check, ...r.note, ...r.ok, ...r.missing]).size).toBe(all.length);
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
  it("증상까지 보여주고, 분류하기 전에는 '없음'이라고 답해도 남는다", () => {
    const rows = [{ date: d(2), injury: true, pain: ["햄스트링"], pain_detail: "뛸 때 당김" }, { ...ok, pain: [] }];
    const A = (open: any, rs: object[] = rows) => M.assess(P(), rs, NOW, open && { pending: open, injuries: [] });
    expect(A({ since: d(2), areas: ["햄스트링"] }).pain).toEqual(["12/21 통증 신고: 햄스트링 — 뛸 때 당김 · 분류 전 3일째"]);
    expect(A(null).group).toBe("ok"); // 분류함
    const cleared = A(null, [{ ...ok, injury: true, pain: ["발목"], pain_detail: "접질림" }]); // 오늘 신고했지만 분류한 경우
    expect([cleared.group, cleared.info[0]]).toEqual(["ok", "오늘 통증 신고 · 분류함"]);
    expect(A(undefined, [{ ...ok, injury: true, pain: ["발목"] }]).group).toBe("pain"); // 부상 상태를 못 읽었으면 그대로 보여준다
    expect(A({ since: T, areas: ["발목"] }, [{ ...ok, injury: true, pain: ["발목"] }]).pain).toEqual(["오늘 통증 신고: 발목"]);
    expect(A({ since: d(40), areas: ["무릎"] }, [ok]).pain[0]).toContain("무릎 · 분류 전 41일째");
  });
  it("재활 중이면 따로 모으고, 다른 부위 통증이나 몸 상태 신호가 있을 때만 위로 올린다", () => {
    const inj = (stage: string) => [{ area: "햄스트링", stage, occurred_on: d(9), expected_return: "2027-01-10" }];
    const A = (med: object, rs: object[] = [ok]) => M.assess(P(), rs, NOW, { pending: null, watch: null, ...med });
    const r = A({ injuries: inj("field_rehab") });
    expect([r.group, r.level, r.rehab]).toEqual(["rehab", null, { area: "햄스트링", stage: "필드 재활", days: 10, expected: "2027-01-10" }]);
    const same = [{ ...ok, injury: true, pain: ["햄스트링"] }];
    expect(A({ injuries: inj("treatment"), same_area: { date: T } }, same)).toMatchObject({ level: null, info: ["오늘 통증 신고: 햄스트링 · 재활 중인 부위", "햄스트링 치료", "피로 8/10", "근육통 8/10"] });
    expect(A({ injuries: inj("partial"), pending: { since: T, areas: ["발목"] } }, [{ ...ok, injury: true, pain: ["발목"] }]).level).toBe("first");
    expect(A({ injuries: inj("partial") }, [{ date: T, wellness: app(9, 9) }]).level).toBe("check");
    const full = A({ injuries: inj("full") });
    expect([full.group, full.rehab, full.info[0]]).toEqual(["ok", null, "햄스트링 전부 참가 · 복귀 확인 중"]);
    expect(A({ injuries: [], watch: { areas: ["종아리"] } }).info[0]).toBe("통증 지켜보는 중: 종아리");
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

describe("오늘 요약", () => {
  const inj = (o: object) => ({ area: "햄스트링", side: "left", stage: "field_rehab", occurred_on: d(9), expected_return: "2027-01-07", ...o });
  const names = ["가", "나", "다", "라", "마", "바"];
  const ps = names.map((n) => P({ id: n, name: n }));
  const rows = [
    { player_id: "가", date: T, wellness: app(9, 9) },                                   // 피로 + 근육통 → 조절 검토
    { player_id: "나", date: T, wellness: app(9, 9), injury: true, pain: ["종아리"] },    // 통증 → 부상 쪽에만
    { player_id: "다", date: T, wellness: app(3, 3) },
    { player_id: "라", date: T, wellness: app(3, 3) },
    { player_id: "마", date: T, wellness: app(3, 3) },
  ];
  const med = new Map(Object.entries({
    나: { pending: { since: T, areas: ["종아리"] }, injuries: [] },
    다: { pending: null, injuries: [inj({}), inj({ area: "발목", side: "none", stage: "full" })] },
    라: { pending: null, injuries: [], watch: { areas: ["무릎"] } },
    마: { pending: null, injuries: [inj({ stage: "full" })] },
  }));
  it("통증은 부상 쪽, 신호는 조절 검토 쪽에 한 번씩만 나온다", () => {
    const s = M.summary(M.build(ps, rows, NOW, med));
    expect(s.adjust.map((p: any) => p.name)).toEqual(["가"]);
    expect(s.hurt.map((h: any) => h.p.name)).toEqual(["나", "다", "라", "마"]);
    expect(s.missing).toBe(1);
  });
  it("부상마다 단계와 예상 복귀일, 전부 참가는 날짜 없이", () => {
    const s = M.summary(M.build(ps, rows, NOW, med)), of = (n: string) => s.hurt.find((h: any) => h.p.name === n).lines;
    expect(of("나")[0].tag).toBe("확인 전");
    expect(of("다")).toEqual([{ text: "왼쪽 햄스트링", tag: "필드 재활", expected: "2027-01-07" }, { text: "발목", tag: "전부 참가 · 복귀 확인 중", expected: null }]);
    expect(of("라")).toEqual([{ text: "무릎", tag: "지켜보기" }]);
  });
  it("부상 기록을 못 읽으면 통증 신고만", () => {
    const s = M.summary(M.build(ps, rows, NOW, null));
    expect(s.hurt.map((h: any) => h.p.name)).toEqual(["나"]);
  });
});
