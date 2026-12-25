// ACWR 입력 시계열 준비 — 휴식일·기록 시작일·기준 날짜 (명세 §5.5 B-02, D-08)

import { shiftDate } from "./db/date-util.js";

const WINDOW_DAYS = 28;

export type AcwrSeries = {
  values: (number | null)[]; // 최대 28일, 마지막 = 기준 날짜
  as_of: string; // 계산에 쓴 마지막 날
  days: number; // B-02 의 d. 이 지표의 기록이 하나도 없으면 0
};

/**
 * @param series   날짜순 부하. 마지막 = date
 * @param restDays series 와 같은 길이. true 면 "훈련이 없던 날" → 기록이 없어도 부하 0
 * @param trimStart true 면 이 지표를 처음 기록한 날부터 센다. 창 밖까지 긴 이력을 넘길 때만 쓴다
 */
export function prepareAcwrSeries(
  series: ReadonlyArray<number | null>,
  date: string,
  restDays?: ReadonlyArray<boolean>,
  trimStart = false,
): AcwrSeries {
  // 지표마다 기록을 시작한 날이 다르다. 시작 전 날을 0 으로 두면 만성 부하가 작아져 거짓 급증이 나온다
  const first = series.findIndex((v) => v != null && v > 0);
  const start = trimStart ? (first === -1 ? series.length : first) : 0;
  const filled = series.map((v, i) => v ?? (restDays?.[i] ? 0 : null)).slice(start);
  // 오늘 기록이 아직 없으면 어제까지로 계산한다. 하루만 당기고, 어제도 없으면 결측으로 센다
  const shifted = filled.length > 0 && filled[filled.length - 1] == null;
  const values = (shifted ? filled.slice(0, -1) : filled).slice(-WINDOW_DAYS);
  return {
    values,
    as_of: shifted ? shiftDate(date, -1) : date,
    days: first === -1 ? 0 : values.length,
  };
}

export type ScheduleEntry = {
  date: string;
  type: string; // training_plan.session_type, 경기 일정은 "match"
  individual: boolean; // 이 선수에게만 지정한 일정
};

const NOT_TRAINING = new Set(["other", "travel"]);

const mondayOf = (d: string): string => {
  const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
  return shiftDate(d, -((dow + 6) % 7));
};

/**
 * 일정으로 본 휴식일 (D-08).
 *  - "휴식" 으로 등록한 날 (그 밖의 일정이 함께 있으면 휴식 아님. 단 개인 일정이 휴식뿐이면 팀 훈련이 있어도 휴식)
 *  - 훈련 일정이 하나라도 등록된 주(월~일)에서 아무 일정도 없는 날
 * "기타"·"이동"은 훈련이 아니므로 없는 일정으로 본다. 길게 넣어도 휴식일이 결측으로 바뀌지 않는다.
 * 경기 일정만 있는 주는 훈련 일정을 등록하지 않은 것으로 보고 휴식을 추정하지 않는다.
 */
export function restDaysFromSchedule(
  entries: ReadonlyArray<ScheduleEntry>,
  dates: ReadonlyArray<string>,
): boolean[] {
  const byDate = new Map<string, ScheduleEntry[]>();
  const plannedWeeks = new Set<string>();
  for (const e of entries) {
    if (NOT_TRAINING.has(e.type)) continue;
    byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
    if (e.type !== "rest" && e.type !== "match") plannedWeeks.add(mondayOf(e.date));
  }
  return dates.map((d) => {
    const all = byDate.get(d);
    if (all == null) return plannedWeeks.has(mondayOf(d));
    const own = all.filter((e) => e.individual);
    return (own.length > 0 ? own : all).every((e) => e.type === "rest");
  });
}
