// 실행: bun test ./frontend/tests/acwr-table.test.ts   (값은 모두 지어낸 것이다)
import { describe, expect, it } from "bun:test";
import { bundle } from "../../packages/analysis/scripts/build-acwr-table.ts";
import { acwrTable } from "../../packages/analysis/src/acwr-table.ts";
import { TeamPipelineRunner } from "../../packages/analysis/src/db/pipeline-team-runner.ts";

const T = "2030-03-14"; // 목
const back = (n: number) => new Date(Date.parse(`${T}T00:00:00Z`) - n * 864e5).toISOString().slice(0, 10);
const gps = (td: number, hsr = td / 12) => ({ gps_sessions: [{ total_distance_m: td, hsr_distance_m: hsr, sprint_distance_m: 50, duration_min: 80 }], internal_load: { rpe: 6, duration_min: 80 } });
const row = (n: number, payload: object) => ({ date: back(n), payload }) as any;
const week = [5000, 6500, 7000, 4500, 3000, 9800, 0];
const full = (from: number, to = 0) => Array.from({ length: from - to + 1 }, (_, i) => row(from - i, gps(week[i % 7]!)));

it("묶은 파일이 최신 코드와 같다", async () => {
  expect(await Bun.file(new URL("../acwr-table.js", import.meta.url)).text() === await bundle()).toBe(true);
});

describe("ACWR 표", () => {
  it("14일, 오래된 날부터 오늘까지", () => {
    const c = acwrTable(full(60), [], T).total_distance;
    expect(c.length).toBe(14);
    expect([c[0]!.date, c[13]!.date]).toEqual([back(13), T]);
    for (const x of c) expect(x.acwr!).toBeCloseTo(x.ewma7! / x.ewma28!, 10);
  });
  it("자동 분석이 그날 저장하는 값과 같다 (지표 3개, 휴식일 일정 포함)", async () => {
    const schedule = Array.from({ length: 10 }, (_, k) => [0, 1, 2, 3].map((d) => ({ date: back(k * 7 + d), type: "training", individual: false }))).flat();
    const rows = full(68).filter((_, i) => i % 7 !== 6 && i % 11 !== 3);
    const table = acwrTable(rows, schedule, T);
    let compared = 0;
    for (let k = 0; k < 14; k++) {
      const date = back(k), have = rows.filter((r) => r.date <= date);
      if (!have.some((r) => r.date === date)) continue; // 자동 분석은 기록이 있는 날만 돈다
      let saved: any = null;
      const store: any = {
        listPlayersInTeam: async () => ["p"], getPlayerConfig: async () => ({}), listStoredReports: async () => [], hasRecentTestWithin30d: async () => false, getDaysAccumulated: async () => 60,
        listRawDailyInputs: async (_: string, a: string, b: string) => rows.filter((r) => r.date >= a && r.date <= b), listSchedule: async () => schedule,
        upsertDailyReport: async (_p: string, _d: string, r: any) => { saved = r; },
      };
      await new TeamPipelineRunner(store).runForDate(null, date);
      for (const m of ["total_distance", "hsr_total", "srpe"] as const) {
        const mine = table[m].find((x) => x.date === date)!.acwr, theirs = saved.computed.acwr_by_metric[m];
        if (theirs == null) expect(mine).toBeNull(); else { expect(mine!).toBeCloseTo(theirs, 10); compared++; }
      }
    }
    expect(compared).toBeGreaterThan(15);
  });
  it("오늘 기록 전에는 어제 기준, 지난 날의 빈 기록은 결측으로 센다", () => {
    const c = acwrTable(full(60, 1).filter((r) => r.date !== back(3)), [], T).total_distance;
    expect(c[13]).toMatchObject({ load: null, as_of: back(1), acwr: c[12]!.acwr });
    expect(c[10]!.load).toBeNull();
    expect(c[10]!.as_of).toBe(back(3));
    expect(c[10]!.ewma7! / c[9]!.ewma7!).toBeCloseTo(1, 2); // 건너뛰어 전날 값을 유지한다
    expect([c[9]!.missing, c[10]!.missing]).toEqual([0, 1]);
  });
  it("기록 14일 미만이면 값이 없고 며칠째인지 알려준다", () => {
    const c = acwrTable(full(9), [], T).total_distance;
    expect(c[13]).toMatchObject({ acwr: null, ewma7: null, ewma28: null, days: 10 });
    expect(c[0]!.days).toBe(0);
  });
  it("최근 7일 중 3일 이상 빠지면 값이 없다", () => {
    const c = acwrTable(full(60).filter((r) => ![back(2), back(3), back(4)].includes(r.date)), [], T).total_distance;
    expect(c[13]!.acwr).toBeNull();
    expect(c[13]!.days).toBe(28);
  });
});
