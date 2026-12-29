// 선수 1명의 날짜별 ACWR·7일 EWMA·28일 EWMA (PHYSICAL > GPS > ACWR 표).
// 화면이 읽는 frontend/acwr-table.js 는 이 파일을 묶은 것이다. 고치면 다시 묶는다:
//   bun packages/analysis/scripts/build-acwr-table.ts
// 규칙은 자동 분석(pipeline-team-runner)과 같다: 명세 §5.5 B-02, D-07, D-08.

import { computeAcwr } from "@strive/formulas";
import { prepareAcwrSeries, restDaysFromSchedule, type ScheduleEntry } from "./acwr-series.js";
import { windowDates } from "./db/date-util.js";
import { InMemoryPlayerDataStore } from "./db/in-memory.js";
import { normalizeDailyInput, type RawDailyInputRow } from "./db/raw-input-normalizer.js";

export const MIN_DAYS = 14;
const HISTORY_DAYS = 56; // 자동 분석과 같은 길이 (분석 창 28일의 두 배)
const METRICS = { total_distance: "gps_total_distance", hsr_total: "gps_hsr_sprint", srpe: "srpe_au" } as const;
export type TableMetric = keyof typeof METRICS;

export type AcwrCell = {
  date: string;
  acwr: number | null;
  ewma7: number | null;
  ewma28: number | null;
  load: number | null; // 그날 부하. null = 기록 없음
  rest: boolean; // 일정으로 본 휴식일 (부하 0)
  as_of: string; // 계산에 쓴 마지막 날. 오늘 기록 전이면 어제
  missing: number; // 최근 7일 중 기록이 빠진 날
  days: number; // 이 지표를 기록하기 시작한 뒤 지난 날 (최대 28). 0 = 기록 없음
  zero: boolean; // 기록은 있지만 모두 0 (고속 0m). 기록이 없는 선수와 구분한다 (D-07)
};

/** 표에 days 일을 그리려면 이 날부터 읽어야 한다 */
export const historyFrom = (today: string, days: number): string => windowDates(today, HISTORY_DAYS + days - 1)[0]!;

export function acwrTable(
  rows: ReadonlyArray<RawDailyInputRow>,
  schedule: ReadonlyArray<ScheduleEntry>,
  today: string,
  days = 14,
): Record<TableMetric, AcwrCell[]> {
  const mem = new InMemoryPlayerDataStore();
  for (const r of rows) mem.upsertDailyInput("p", r.date, normalizeDailyInput(r, null));
  const out: Record<TableMetric, AcwrCell[]> = { total_distance: [], hsr_total: [], srpe: [] };
  for (const date of windowDates(today, days)) {
    const history = mem.getHistorySeries("p", date, HISTORY_DAYS);
    const dates = windowDates(date, HISTORY_DAYS);
    const rest = restDaysFromSchedule(schedule, dates).map((r, i) => {
      const d = mem.getDailyInput("p", dates[i]!);
      return r && d?.internal_load == null && d?.external_load == null;
    });
    const last = dates.length - 1;
    for (const metric of Object.keys(METRICS) as TableMetric[]) {
      const series = history[METRICS[metric]] ?? [];
      const load = series[last] ?? null;
      // "어제 기준"은 오늘에만 쓴다 (D-08). 지난 날에 기록이 없으면 그날은 결측으로 센다
      const missing = load == null && !rest[last] && date !== today;
      const s = prepareAcwrSeries(series, date, missing ? rest.map((r, i) => r || i === last) : rest, true);
      const values = missing && s.values.length > 0 ? [...s.values.slice(0, -1), null] : s.values;
      const r = computeAcwr(values);
      out[metric].push({ date, acwr: r.acwr_ewma, ewma7: r.ewma_a, ewma28: r.ewma_c, load, rest: rest[last]!, as_of: s.as_of, missing: r.missing_7, days: s.days, zero: s.days === 0 && series.some((v) => v != null) });
    }
  }
  return out;
}
