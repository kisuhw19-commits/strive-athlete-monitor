import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { conditionScore, hrvLowDays, type Row, todaySessions } from "../my-condition/score.ts";

// deno-lint-ignore no-explicit-any
const M = (globalThis as any).StriveMorning;
const T = "2030-02-20", now = new Date("2030-02-20T00:00:00Z");
type Day = { fatigue?: number; soreness?: number; sleep?: number; rhr?: number; hrv?: number };
const day = (k: number, d: Day, more: object = {}): Row => ({
  date: M.addDays(T, -k), pain: [], injury: false,
  wellness: d.fatigue == null ? null : { fatigue_1_10: d.fatigue, soreness_1_10: d.soreness },
  whoop: d.sleep == null ? null : { sleep_hours: d.sleep, resting_hr_bpm: d.rhr, hrv_rmssd_ms: d.hrv }, ...more,
});
const base = (n: number, device = true, d: Day = {}) =>
  // HRV 는 하루씩 번갈아 조금 다르게 둔다. 완전히 같은 값이면 HRV 낮음 기준(SD)이 0 이 된다
  Array.from({ length: n }, (_, i) => day(i + 1, { fatigue: 3, soreness: 3, ...(device ? { sleep: i % 2 ? 6 : 8, rhr: i % 2 ? 51 : 59, hrv: i % 2 ? 57 : 63 } : {}), ...d }));
// HRV 가 오늘까지 딱 n일 낮은 기록을 만든다
function withHrv(rows: Row[], n: number): Row[] {
  if (!n) return rows;
  for (let drop = 59; drop > 20; drop -= 1) for (let from = n - 1; from < 8; from++) {
    const out = rows.map((r) => (r.whoop && r.date >= M.addDays(T, -from) ? { ...r, whoop: { ...r.whoop, hrv_rmssd_ms: drop } } : r));
    if (hrvLowDays(out.map((r) => ({ date: r.date, v: r.whoop?.hrv_rmssd_ms ?? 0 })), T) === n) return out;
  }
  throw new Error("HRV 기록을 만들지 못함");
}
// deno-lint-ignore no-explicit-any
const score = (rows: Row[], med: unknown = null) => conditionScore(rows, now, undefined, med) as any;

describe("컨디션 점수 (명세 §6.2.2)", () => {
  const cases = readFileSync(new URL("../../../qa/fixtures/condition-score.yaml", import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("- {"))
    .map((l) => Object.fromEntries(l.slice(3, l.lastIndexOf("}")).split(/, (?=\w+:)/).map((p) => { const i = p.indexOf(":"), v = p.slice(i + 1).trim(); return [p.slice(0, i).trim(), Number.isFinite(Number(v)) ? Number(v) : v]; }))) as Record<string, never>[];
  it("기준표를 읽는다", () => expect(cases.length).toBeGreaterThanOrEqual(9));
  for (const c of cases) it(`${c.name}`, () => {
    const device = c.sleep != null;
    const rows = [...base(35, device), day(0, { fatigue: c.fatigue, soreness: c.soreness, ...(device ? { sleep: c.sleep, rhr: c.rhr, hrv: 60 } : {}) })];
    const r = score(withHrv(rows, c.hrv_low_days ?? 0));
    expect(r.state).toBe("score");
    expect(r.score).toBe(c.score);
    expect(r.answers_only).toBe(!device);
  });

  it("답이 14일 쌓이기 전에는 점수 대신 남은 날 수", () => {
    const today = day(0, { fatigue: 3, soreness: 3 });
    expect(score([today])).toEqual({ state: "collecting", have: 1, need: 14, remaining: 13 });
    expect(score([...base(12), today]).remaining).toBe(1);
    expect(score([...base(13), today]).remaining).toBe(0); // 내일부터
    expect(score([...base(14), today]).state).toBe("score");
  });
  it("피로도와 근육통을 모두 답한 날만 센다", () => {
    expect(score([...base(14).map((r, i) => (i < 3 ? { ...r, wellness: { fatigue_1_10: 3 } } : r)), day(0, { fatigue: 3, soreness: 3 })]).remaining).toBe(2);
  });
  it("오늘 답이 없거나 하나만 있으면 점수를 내지 않는다", () => {
    expect(score(base(28)).state).toBe("no_answer");
    expect(score([...base(28), day(0, { sleep: 7, rhr: 55, hrv: 60 })]).state).toBe("no_answer");
    expect(score([...base(28), { ...day(0, {}), wellness: { fatigue_1_10: 3 } }]).state).toBe("no_answer");
  });
  it("통증 신고, 분류 전 신고, 재활 중에는 점수를 숨긴다. 통증 내용은 돌려주지 않는다", () => {
    const today = day(0, { fatigue: 1, soreness: 1 }), rows = [...base(28), today];
    expect(score([...base(28), { ...today, injury: true, pain: ["무릎"] }], { pending: { since: T, areas: ["무릎"] }, injuries: [] })).toEqual({ state: "pain", answered: true });
    expect(score(rows, { pending: { since: M.addDays(T, -2), areas: ["무릎"] }, injuries: [] })).toEqual({ state: "pain", answered: true });
    const inj = (stage: string) => ({ pending: null, injuries: [{ area: "무릎", stage, occurred_on: "2030-02-01" }] });
    expect(score(rows, inj("partial"))).toEqual({ state: "pain", answered: true });
    expect(score(rows, inj("full")).state).toBe("score");
    // 기록이 모자란 선수도 통증이 먼저
    expect(score([{ ...today, injury: true, pain: ["무릎"] }], { pending: { since: T, areas: ["무릎"] }, injuries: [] }).state).toBe("pain");
  });
  it("재활 중이어도 오늘 답을 했는지 알려준다. 오늘 넣은 RPE 만 돌려준다", () => {
    expect(score(base(28), { pending: null, injuries: [{ area: "무릎", stage: "partial", occurred_on: "2030-02-01" }] })).toEqual({ state: "pain", answered: false });
    const rows = [day(1, {}, { sessions: [{ period: "morning", rpe: 9 }] }), day(0, {}, { sessions: [{ period: "afternoon", rpe: "7", note: "메모" }, { period: "morning", rpe: null }] })];
    expect(todaySessions(rows, now)).toEqual([{ period: "afternoon", rpe: 7 }]);
    expect(todaySessions([], now)).toEqual([]);
  });
  it("기기 항목은 기록이 14일 쌓였고 오늘 값이 있을 때만 넣는다. 비중은 남은 항목으로 나눈다", () => {
    const few = [...base(28, false).map((r, i) => (i < 13 ? { ...r, whoop: { sleep_hours: 7 } } : r)), day(0, { fatigue: 3, soreness: 3, sleep: 4 })];
    expect(score(few)).toMatchObject({ score: 80, answers_only: true, device: null });
    const noDevice = score([...base(28), day(0, { fatigue: 3, soreness: 3 })]);
    expect(noDevice.items.map((i: { key: string }) => i.key)).toEqual(["fatigue", "soreness"]);
    expect(score([...base(28), day(0, { fatigue: 3, soreness: 3, sleep: 1, rhr: 55, hrv: 60 })]).items.some((i: { key: string }) => i.key === "sleep")).toBe(false); // 잘못 잰 수면
  });
  it("띄엄띄엄 답하거나 쉬고 온 선수: 최근 56일의 답을 쓴다", () => {
    const today = day(0, { fatigue: 3, soreness: 3 });
    const mwf = base(56, false).filter((_, i) => [1, 3, 6].includes(i % 7)); // 주 3회
    expect(score([...mwf, today]).state).toBe("score");
    expect(score([...base(50, false).filter((_, i) => i >= 16), today]).state).toBe("score"); // 16일 쉬고 복귀
    expect(score([...base(100, false).filter((_, i) => i >= 56), today])).toMatchObject({ state: "collecting", have: 1 }); // 56일 넘은 답은 쓰지 않는다
  });
  it("기기는 본인 평소와 흔들림으로 본다. 정해진 6시간 기준이 없다", () => {
    const short = Array.from({ length: 35 }, (_, i) => day(i + 1, { fatigue: 3, soreness: 3, sleep: i % 2 ? 5.2 : 5.8, rhr: 55, hrv: i % 2 ? 57 : 63 }));
    expect(score([...short, day(0, { fatigue: 3, soreness: 3, sleep: 5.5, rhr: 55, hrv: 60 })]).score).toBe(80);
    const long = short.map((r, i) => ({ ...r, whoop: { ...r.whoop, sleep_hours: i % 2 ? 8.5 : 9.5 } }));
    expect(score([...long, day(0, { fatigue: 3, soreness: 3, sleep: 7, rhr: 55, hrv: 60 })]).items[2]).toMatchObject({ key: "sleep", usual: 9, score: 20 });
    expect(score([...base(28), day(0, { fatigue: 3, soreness: 3, sleep: 7, rhr: 140, hrv: 60 })]).items.map((i: { key: string }) => i.key)).not.toContain("rhr"); // 잘못 잰 심박
  });
  it("기록 14일 전 임시 수면 표시는 점수를 바꾸지 않는다", () => {
    const rows = [...base(20, false), day(1, { fatigue: 3, soreness: 3, sleep: 5 }), day(0, { fatigue: 3, soreness: 3, sleep: 4 })].filter((r, i) => i !== 0);
    expect(score(rows)).toMatchObject({ state: "score", score: 80 });
  });
  it("항목은 선수가 답한 숫자 그대로 돌려준다", () => {
    const r = score([...base(28), day(0, { fatigue: 5, soreness: 2, sleep: 6.5, rhr: 58, hrv: 60 })]);
    expect(r.items[0]).toMatchObject({ key: "fatigue", value: 5, usual: 3, score: 60 });
    expect(r.items[1]).toMatchObject({ key: "soreness", value: 2, usual: 3, score: 90 });
    expect(r.device).toBe("WHOOP");
  });
  it("심박이 낮거나 HRV 가 높아도 80점을 넘지 않는다", () => {
    const r = score([...base(28), day(0, { fatigue: 3, soreness: 3, sleep: 7, rhr: 40, hrv: 120 })]);
    expect(r.score).toBe(80);
  });
  it("코치 화면이 확인 이상이면 70점 이상이 나오지 않는다. HRV 3일 기준도 코치 화면과 같다", () => {
    let seen = 0;
    for (let f = 1; f <= 10; f++) for (let s = 1; s <= 10; s++) for (const sl of [4, 5.4, 6.5, 7, 9]) for (const h of [50, 58, 63, 70]) for (const n of [0, 3]) {
      const rows = withHrv([...base(28), day(0, { fatigue: f, soreness: s, sleep: sl, rhr: h, hrv: 60 })], n);
      const a = M.assess({ id: "a", name: "", team: "" }, rows, now, null), r = score(rows);
      expect(r.score).toBeGreaterThanOrEqual(0); expect(r.score).toBeLessThanOrEqual(100);
      if (["first", "check"].includes(a.level)) { seen++; if (r.score > 69) throw new Error(`${f} ${s} ${sl} ${h} ${n}: ${r.score}`); }
      else if (!a.level && r.score < 70) throw new Error(`이상 없음인데 ${r.score}: ${f} ${s} ${sl} ${h} ${n}`);
    }
    expect(seen).toBeGreaterThan(500);
  });
  it("선수 현지 날짜로 오늘을 정한다", () => {
    const late = new Date("2030-02-19T16:30:00Z"); // 서울 20일 01:30, 쿠알라룸푸르 20일 00:30, 런던 19일
    const rows = [...base(28), day(0, { fatigue: 3, soreness: 3 })];
    expect(conditionScore(rows, late, "Asia/Kuala_Lumpur", null).state).toBe("score");
    expect((conditionScore(rows.slice(0, -1).filter((r) => r.date !== "2030-02-19"), late, "Europe/London", null)).state).toBe("no_answer");
  });
});
