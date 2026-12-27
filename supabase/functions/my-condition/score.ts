// 선수 앱 "오늘" 카드의 컨디션 점수 — 명세 §6.2.2. 기준을 바꿀 때는 그 문서와 qa/fixtures/condition-score.yaml 을 먼저 고친다.
// 80점 = 그 선수의 평소. 답은 최근 답 28개 평균, 기기는 본인 평균과 흔들림(코치 화면의 usual). 다른 선수와 비교하지 않고, 처방·훈련 참가·선발에 쓰지 않는다.
// 웰니스 형식 변환, 기기 선택, 확인 등급은 코치 화면(frontend/morning-check.js)과 같은 코드를 쓴다.
import "../../../frontend/morning-check.js";

// deno-lint-ignore no-explicit-any
const M = (globalThis as any).StriveMorning;

// deno-lint-ignore no-explicit-any
export type Row = Record<string, any> & { date: string };
export type Key = "fatigue" | "soreness" | "sleep" | "hrv" | "rhr";
export type Item = { key: Key; value: number; usual: number | null; score: number; days?: number };
export type Result =
  | { state: "no_answer" }
  | { state: "pain"; answered: boolean }
  | { state: "collecting"; have: number; need: number; remaining: number }
  | { state: "score"; score: number; answers_only: boolean; items: Item[]; device: string | null };

export const NEED = 14, WINDOW = 28, USUAL = 80, CAP = 69, STEP = 15;
export const WEIGHT: Record<Key, number> = { fatigue: 25, soreness: 25, sleep: 25, hrv: 15, rhr: 10 };

const clamp = (v: number, max = 100) => Math.max(0, Math.min(max, v));
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a: number[]) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const r1 = (v: number) => Math.round(v * 10) / 10;

/** HRV 가 낮은 상태로 이어진 날 수(최대 3). 기준은 코치 화면 hrvLow 와 같다(명세 D-03). 기준이 부족하면 null */
export function hrvLowDays(series: { date: string; v: number }[], today: string): number | null {
  const ln = (from: string, to: string) => series.filter((p) => p.date >= from && p.date <= to && p.v > 0).map((p) => Math.log(p.v));
  for (let k = 0; k < 3; k++) {
    const d = M.addDays(today, -k), base = ln(M.addDays(d, -WINDOW), M.addDays(d, -1)), week = ln(M.addDays(d, -6), d);
    if (base.length < NEED || week.length < 3) return k === 0 ? null : k;
    if (!(mean(week) < mean(base) - 0.5 * sd(base))) return k;
  }
  return 3;
}

export function conditionScore(rows: Row[], now: Date, timezone?: string, med?: unknown, weight = WEIGHT, cap = CAP): Result {
  const a = M.assess({ id: "me", name: "", team: "", timezone }, rows, now, med);
  const today: string = a.today;
  const list = rows.filter((r) => r.date <= today && daysBetween(r.date, today) <= M.FAR_DAYS).sort((x, y) => (x.date < y.date ? -1 : 1))
    .map((r) => ({ ...r, w: M.wellness(r.wellness) })) as Row[];
  const cur = list.find((r) => r.date === today);
  // 통증 확인이 먼저다. 다른 항목이 좋다고 높은 점수를 보이지 않는다
  const both = (r?: Row) => r?.w?.fatigue != null && r?.w?.soreness != null;
  if (a.pain.length || a.rehab) return { state: "pain", answered: both(cur) };
  if (!both(cur)) return { state: "no_answer" };
  const past = list.filter((r) => r.date < today && daysBetween(r.date, today) <= WINDOW);
  // 답의 평소는 최근 56일 안의 가장 최근 답 28개. 띄엄띄엄 답하거나 쉬고 온 선수도 점수를 볼 수 있게 한다
  const answered = list.filter((r) => r.date < today).filter(both).slice(-WINDOW);
  if (answered.length < NEED) return { state: "collecting", have: answered.length + 1, need: NEED, remaining: NEED - answered.length - 1 };

  const items: Item[] = [];
  // 답: 저장은 높을수록 좋음. 선수에게는 답한 숫자 그대로(11 - 값) 보여준다
  for (const k of ["fatigue", "soreness"] as const) {
    const v = cur!.w[k] as number, m = mean(answered.map((r) => r.w[k]));
    items.push({ key: k, value: r1(11 - v), usual: r1(11 - m), score: clamp(USUAL + (v - m) * 10, v <= 3 ? 40 : 100) });
  }
  const dev = M.pickDevice(list, today) as { key: string; label: string } | null;
  const val = (r: Row) => (dev ? M.deviceValues(r[dev.key]) : null);
  const at = val(cur!);
  // 기기: 본인 평소에서 본인 흔들림(표준편차) 1배 벗어날 때마다 15점. 정해진 시간이나 심박 숫자를 쓰지 않는다
  if (M.okSleep(at?.sleep) != null) {
    const u = M.usual(list, today, (r: Row) => M.okSleep(val(r)?.sleep), M.FLOOR.sleep);
    if (u) items.push({ key: "sleep", value: at.sleep, usual: r1(u.m), score: clamp(USUAL + ((at.sleep - u.m) / u.s) * STEP) });
  }
  if (at?.hrv > 0) {
    const n = hrvLowDays(list.map((r) => ({ date: r.date, v: val(r)?.hrv ?? 0 })), today);
    if (n != null) items.push({ key: "hrv", value: Math.round(at.hrv), usual: Math.round(mean(past.map((r) => val(r)?.hrv).filter((x) => x > 0))), score: [USUAL, 75, 70, 60][n], days: n });
  }
  if (at?.rhr != null) {
    const u = M.usual(list, today, (r: Row) => val(r)?.rhr, M.FLOOR.rhr);
    if (u) items.push({ key: "rhr", value: Math.round(at.rhr), usual: Math.round(u.m), score: clamp(USUAL - (Math.max(0, at.rhr - u.m) / u.s) * STEP) });
  }
  const sum = items.reduce((t, i) => t + weight[i.key], 0);
  const total = Math.round(items.reduce((t, i) => t + i.score * weight[i.key], 0) / sum);
  return {
    state: "score",
    // 코치 화면에서 확인이 필요한 날에 선수에게 평소 수준으로 보이지 않게 한다
    score: a.level === "first" || a.level === "check" ? Math.min(total, cap) : total,
    answers_only: items.length === 2,
    items: items.map((i) => ({ ...i, score: Math.round(i.score) })),
    device: items.length > 2 ? dev!.label : null,
  };
}

/** 오늘 저장한 운동 후 기록. 앱이 "운동 후" 카드에 완료를 표시하는 데 쓴다 */
export function todaySessions(rows: Row[], now: Date, timezone?: string): { period: string | null; rpe: number }[] {
  const list = rows.find((r) => r.date === M.dateIn(timezone, now))?.sessions;
  return (Array.isArray(list) ? list : []).filter((x) => x?.rpe != null && Number.isFinite(Number(x.rpe))).map((x) => ({ period: x.period || null, rpe: Number(x.rpe) }));
}
