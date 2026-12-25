import { describe, expect, it } from "vitest";
import { computeAcwr } from "@strive/formulas";
import { prepareAcwrSeries, restDaysFromSchedule, type ScheduleEntry } from "../src/acwr-series.js";
import { shiftDate, SupabasePlayerDataStore, TeamPipelineRunner } from "../src/index.js";
import type { FetchLike, RawDailyInputRow } from "../src/index.js";

// 2026-12-23 = 수요일
const WED = "2026-12-23";
const WEEK = [0, 450, 600, 350, 200, 700, 150]; // 월(휴식) · 화 · 수 · 목 · 금 · 토(경기) · 일
const loadOn = (date: string) => WEEK[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]!;
const range = (end: string, n: number) => Array.from({ length: n }, (_, i) => shiftDate(end, i - n + 1));

describe("prepareAcwrSeries — 기준 날짜 (D-08)", () => {
  const past = range(shiftDate(WED, -1), 40).map(loadOn);
  it("수요일 아침, 오늘 기록 전 → 어제 기준 0.92", () => {
    const s = prepareAcwrSeries([...past, null], WED);
    expect([s.as_of, s.values.length, s.days]).toEqual(["2026-12-22", 28, 28]);
    expect(computeAcwr(s.values).acwr_ewma!).toBeCloseTo(0.92, 2);
    // 오늘을 결측으로 두어도 건너뛰므로 거의 같은 값이다 (0 을 넣던 때는 0.7대)
    expect(computeAcwr([...past, null].slice(-28)).acwr_ewma!).toBeCloseTo(0.92, 1);
  });
  it("오늘 기록이 들어오면 오늘 기준", () => {
    expect(prepareAcwrSeries([...past, 600], WED).as_of).toBe(WED);
  });
  it("하루만 당긴다 — 어제도 없으면 결측으로 센다", () => {
    const s = prepareAcwrSeries([...past.slice(0, -1), null, null], WED);
    expect([s.as_of, s.values[s.values.length - 1]]).toEqual(["2026-12-22", null]);
  });
  it("오늘이 휴식일이면 0 으로 오늘 기준", () => {
    const rest = [...past.map(() => false), true];
    const s = prepareAcwrSeries([...past, null], WED, rest);
    expect([s.as_of, s.values[27]]).toEqual([WED, 0]);
  });
  it("지표를 늦게 쓰기 시작한 선수 — 시작 전 날은 빼서 거짓 급증이 없다", () => {
    const late = [...Array(35).fill(null), 500, 500, 500, 500, 500];
    expect(computeAcwr(late.slice(-28)).acwr_ewma).toBeNull(); // 시작 전을 결측으로 두면 누락이 많아 나오지 않는다
    const s = prepareAcwrSeries(late, WED, undefined, true);
    expect([s.days, computeAcwr(s.values).acwr_ewma]).toEqual([5, null]);
    // 시작 전 휴식일도 시작일로 치지 않고, 0 뿐인 기록도 시작으로 보지 않는다
    expect(prepareAcwrSeries(late, WED, late.map(() => true), true).days).toBe(5);
    expect(prepareAcwrSeries([0, null, null], WED, undefined, true).days).toBe(0);
  });
});

describe("restDaysFromSchedule (D-08)", () => {
  const e = (date: string, type: string, individual = false): ScheduleEntry => ({ date, type, individual });
  const week = range("2026-12-27", 7); // 월 21 ~ 일 27
  const rest = (entries: ScheduleEntry[]) => week.filter((_, i) => restDaysFromSchedule(entries, week)[i]).map((d) => d.slice(8));

  it("훈련 일정이 있는 주의 빈 날만 휴식", () => {
    expect(rest([e("2026-12-22", "training"), e("2026-12-24", "gym"), e("2026-12-26", "match")])).toEqual(["21", "23", "25", "27"]);
    expect(rest([])).toEqual([]);
  });
  it("경기만 있는 주, 다른 주의 훈련으로는 추정하지 않는다", () => {
    expect(rest([e("2026-12-27", "match")])).toEqual([]);
    expect(rest([e("2026-12-20", "training"), e("2026-12-28", "training")])).toEqual([]);
  });
  it("기타·이동은 없는 일정으로 본다 (전지훈련·소집을 길게 넣어도 휴식일이 그대로)", () => {
    const plan = [22, 23, 24, 25, 26].map((d) => e(`2026-12-${d}`, "training"));
    for (const [type, own] of [["other", false], ["other", true], ["travel", false]] as const)
      expect(rest([...plan, ...week.map((d) => e(d, type, own))])).toEqual(rest(plan));
    expect(rest(plan)).toEqual(["21", "27"]);
    expect(rest(week.map((d) => e(d, "other")))).toEqual([]);
    expect(rest([...plan, ...week.map((d) => e(d, "rest", true))]).length).toBe(7);
  });
  it("휴식으로 등록한 날은 훈련 일정이 없는 주에도 휴식", () => {
    expect(rest([e("2026-12-23", "rest")])).toEqual(["23"]);
  });
  it("개인 일정이 우선 — 팀 휴식일의 보강은 훈련, 팀 훈련일의 개인 휴식은 휴식", () => {
    expect(rest([e("2026-12-23", "rest"), e("2026-12-23", "boost", true)])).not.toContain("23");
    expect(rest([e("2026-12-23", "training"), e("2026-12-23", "rest", true)])).toContain("23");
    expect(rest([e("2026-12-23", "training"), e("2026-12-23", "rest")])).not.toContain("23");
  });
});

describe("TeamPipelineRunner — 어제 기준과 휴식일", () => {
  // 월·금 휴식(기록 없음). 오늘 아침은 웰니스만 있다
  const OFF = [0, 4];
  const dow = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
  const rows = (today: string, over: (d: string) => object | null = () => null): RawDailyInputRow[] =>
    range(today, 56).flatMap((date): RawDailyInputRow[] => {
      const o = over(date);
      if (o != null) return [{ date, payload: o as Record<string, unknown> }];
      if (date === today) return [{ date, payload: { apple_health: { resting_hr_bpm: 50 }, wellness_self_report: { fatigue_1_10: 3, soreness_1_10: 3, stress_1_10: 3, mood_1_10: 8, sleep_hours: 8 } } }];
      return OFF.includes(dow(date)) ? [] : [{ date, payload: { internal_load: { rpe: loadOn(date) / 100, duration_min: 100 } } }];
    });
  const run = async (inputs: RawDailyInputRow[], today: string, planned: boolean) => {
    const reads: string[] = [];
    let report: any = null;
    const fetchImpl: FetchLike = async (url, init = {}) => {
      const u = new URL(url as string);
      let body: unknown = [];
      if (u.pathname.includes("/rpc/")) body = u.pathname.includes("days_accumulated") ? 60 : null;
      else if ((init as any).method === "POST") { report = JSON.parse((init as any).body).report; return new Response(null, { status: 204 }); }
      else if (u.pathname.endsWith("/players")) body = [{ id: "P1", team_id: "t" }];
      else if (u.pathname.endsWith("/daily_inputs")) body = inputs;
      else if (u.pathname.endsWith("/training_plan")) {
        reads.push(decodeURIComponent(u.search));
        body = planned ? range(shiftDate(today, 6), 70).filter((d) => !OFF.includes(dow(d))).map((d) => ({ plan_date: d, session_type: "training", player_id: null })) : [];
      }
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const store = new SupabasePlayerDataStore({ url: "https://x.test", anonKey: "a", serviceKey: "s", fetchImpl });
    const s = await new TeamPipelineRunner(store).runForDate(null, today);
    expect(s.failed).toBe(0);
    return { c: report.computed, rx: report.prescription, reads };
  };

  it("주 2일 쉬는 선수도 매일 아침 값이 나오고, 어제 날짜가 남는다", async () => {
    for (let k = 0; k < 7; k++) {
      const today = shiftDate("2026-12-21", k);
      const { c, rx } = await run(rows(today), today, true);
      expect(c.acwr).not.toBeNull();
      expect(c.acwr_as_of).toBe(OFF.includes(k) ? today : shiftDate(today, -1)); // 휴식일은 오늘 기준
      expect([c.load_days, rx.load_check]).toEqual([28, null]);
    }
  });
  it("일정이 있는데 RPE 를 잊은 날은 휴식이 아니라 결측", async () => {
    const forgot = ["2026-12-19", "2026-12-20", "2026-12-22"]; // 토(경기일)·일·화
    const { c } = await run(rows(WED).filter((r) => !forgot.includes(r.date)), WED, true);
    expect([c.acwr, c.load_days]).toEqual([null, 28]); // 어제(화)까지 7일 중 3일 결측
  });
  it("다른 선수의 개인 일정은 읽지 않는다", async () => {
    const { reads } = await run(rows(WED), WED, false);
    expect(reads[0]).toContain('or=(player_id.is.null,player_id.eq."P1")');
  });
  it("WHOOP 을 먼저 쓰다 RPE 를 새로 시작 — RPE 5일째에 거짓 급증이 나오지 않는다", async () => {
    const start = shiftDate(WED, -5);
    const { c, rx } = await run(
      range(WED, 40).map((date) => ({
        date,
        payload: {
          whoop: { day_strain: 12, hrv_rmssd_ms: 80, resting_hr_bpm: 45 },
          ...(date >= start && date < WED ? { internal_load: { rpe: 7, duration_min: 90 } } : {}),
        },
      })),
      WED, false,
    );
    expect(c.acwr_by_metric.srpe).toBeNull();
    expect([c.acwr_metric, rx.load_check]).toEqual(["whoop_day_strain", null]);
    expect(c.acwr).toBeLessThan(1.3); // 새로 넣은 훈련 시간이 스트레인 환산에 조금 반영된다
  });
});
