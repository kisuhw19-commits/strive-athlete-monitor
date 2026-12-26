// 직전 날 GPS, 고강도 가감속 추세, 이전 처방을 글로 만든다 (명세 §6.5).
// 값과 비교만 전하고 회복 전환은 하지 않는다. 전환은 context.ts 의 loadContext 만 한다.
// 시험: bun test supabase/functions/tests/ai-rx-history.test.ts
// deno-lint-ignore-file no-explicit-any
import { gpsOf, matchRef } from "./context.ts";

const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const gap = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 864e5);
const md = (d: string) => d.slice(5).replace("-", "/");
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

const AVG_DAYS = 28; // 평소 = 직전 28일의 같은 종류(훈련 또는 경기) 날 평균
const MIN_DAYS = 4;  // 비교에 필요한 최소 일수
const UP_PCT = 20;   // 평소보다 이만큼 많으면 "늘었음" ★
const UP_COUNT = 5;  // 횟수가 적은 날의 작은 차이를 늘었다고 하지 않는다 ★
const PREV_MAX = 7;  // 직전 GPS 로 보는 최대 간격(일)

interface Day {
  date: string; match: boolean; min: number | null; td: number | null; fast: number | null; sprint: number | null;
  acc: number | null; dec: number | null; ad: number | null; load: number | null; top: number | null;
}
/** 하루 합계. 한 세션이라도 값이 없으면 그 지표의 합계는 모르는 것으로 둔다 */
export function gpsDay(row: any): Day | null {
  // 사진만 올린 기록은 값이 없다
  const ss = gpsOf(row).filter((s) => num(s?.total_distance_m) != null || num(s?.accel_b3_efforts) != null || num(s?.decel_b3_efforts) != null);
  if (!ss.length) return null;
  const sum = (f: (s: any) => number | null) => { const v = ss.map(f); return v.some((x) => x == null) ? null : (v as number[]).reduce((a, b) => a + b, 0); };
  const plus = (a: number | null, b: number | null) => (a == null || b == null ? null : a + b);
  const acc = sum((s) => num(s.accel_b3_efforts)), dec = sum((s) => num(s.decel_b3_efforts));
  const tops = ss.map((s) => num(s.max_velocity_kmh)).filter((x): x is number => x != null);
  return {
    date: row.date, match: ss.some((s) => s.session_type === "match"), min: sum((s) => num(s.duration_min)), td: sum((s) => num(s.total_distance_m)),
    fast: sum((s) => plus(num(s.hsr_distance_m), num(s.sprint_distance_m))), sprint: sum((s) => num(s.sprint_distance_m)),
    acc, dec, ad: plus(acc, dec), load: sum((s) => num(s.player_load)), top: tops.length ? Math.max(...tops) : null,
  };
}

/** lines = AI 에게 줄 값, rules = 지킬 조건, basis = 코치 화면에 보일 근거, act = 처방에 준 영향 */
export interface History { lines: string[]; rules: string[]; basis: string[]; act: string[] }

/** day = 처방일. 훈련 후 처방은 그날 GPS 가 있으면 그날의 가감속을 본다 */
export function gpsHistory(x: { day: string; today: string; after: boolean; gpsRows: any[] }): History {
  const lines: string[] = [], rules: string[] = [], basis: string[] = [], act: string[] = [], ref = matchRef(x.gpsRows);
  const days = x.gpsRows.map(gpsDay).filter((d): d is Day => d != null && d.date <= x.today).sort((a, b) => a.date.localeCompare(b.date));
  const name = (d: Day) => `${md(d.date)}${d.date === x.today ? "(오늘)" : gap(x.today, d.date) === 1 ? "(어제)" : ""}`;
  const usual = (d: Day, k: keyof Day) => days.filter((p) => p.date < d.date && gap(d.date, p.date) <= AVG_DAYS && p.match === d.match).map((p) => p[k]).filter((v): v is number => typeof v === "number");
  const cmp = (d: Day, k: keyof Day) => { const u = usual(d, k), v = d[k] as number | null; return v == null || u.length < MIN_DAYS || !mean(u) ? null : { avg: mean(u), pct: Math.round((v / mean(u)) * 100) }; };

  // 1) 직전 날 GPS 전체
  const prev = days.filter((d) => d.date < x.day).pop();
  if (!prev || gap(x.day, prev.date) > PREV_MAX) lines.push(`- 직전 GPS: 최근 ${PREV_MAX}일 안에 기록 없음`);
  else {
    const best = Math.max(...days.map((d) => d.top ?? 0));
    const one = (label: string, k: keyof Day, unit: string) => { const v = prev[k] as number | null; if (v == null) return ""; const c = cmp(prev, k), r = prev.match ? null : k === "td" ? ref.td : k === "fast" ? ref.hsr : null;
      const p = [r ? `경기의 ${Math.round((v / r) * 100)}%` : "", c ? `평소의 ${c.pct}%` : ""].filter(Boolean).join(", "); return `${label} ${Math.round(v)}${unit}${p ? `(${p})` : ""}`; };
    const text = [one("시간", "min", "분"), one("총거리", "td", "m"), one("고속 합계", "fast", "m"), one("스프린트", "sprint", "m"), one("고강도 가속", "acc", "회"), one("고강도 감속", "dec", "회"), one("Player Load", "load", ""),
      !prev.top ? "" : `최고속도 ${prev.top.toFixed(1)}km/h(90일 최고의 ${Math.round((prev.top / best) * 100)}%)`].filter(Boolean).join(", ");
    const far = gap(x.day, prev.date);
    lines.push(`- 직전 GPS ${name(prev)} ${prev.match ? "경기" : "훈련"}: ${text}${far > 1 ? `. 처방일 ${far}일 전 기록이며 그 사이는 GPS 없음(쉬었다고 단정하지 말 것)` : ""}`);
    basis.push(`직전 GPS ${name(prev)} ${prev.match ? "경기" : "훈련"}: ${text}`);
  }

  // 2) 고강도 가감속: 평소 대비, 최근 흐름
  const now = days.find((d) => d.date === x.day), at = x.after && now?.ad != null ? now : prev && gap(x.day, prev.date) <= PREV_MAX ? prev : undefined;
  if (at?.ad != null) {
    const c = cmp(at, "ad"), run = days.filter((d) => d.date <= at.date && gap(at.date, d.date) <= 14 && d.ad != null).slice(-5);
    const flow = run.map((d) => `${md(d.date)}${d.match ? " 경기" : ""} ${d.ad}회`).join(" → ");
    const tr = run.filter((d) => !d.match).slice(-3), rising = !at.match && tr.length === 3 && tr[0].ad! < tr[1].ad! && tr[1].ad! < tr[2].ad!;
    const up = !!c && c.pct >= 100 + UP_PCT && at.ad - c.avg >= UP_COUNT;
    const kind = at.match ? "경기" : "훈련";
    const verdict = !c ? `평소와 비교할 ${kind} 기록이 부족함(${usual(at, "ad").length}일, ${MIN_DAYS}일 필요)` : `평소 ${kind}일 평균 ${c.avg.toFixed(0)}회의 ${c.pct}%${up ? " → 늘었음" : ""}`;
    lines.push(`- 고강도 가감속(가속+감속) ${name(at)} ${at.ad}회: ${verdict}`);
    if (run.length > 1) lines.push(`- 고강도 가감속 흐름: ${flow}${rising ? " (훈련 3일 연속 증가)" : ""}`);
    basis.push(`고강도 가감속 ${name(at)} ${at.ad}회: ${verdict}`);
    if (run.length > 1) basis.push(`고강도 가감속 흐름: ${flow}${rising ? " (훈련 3일 연속 증가)" : ""}`);
    if (up && gap(x.day, at.date) <= 1) {
      rules.push(`- ${name(at)} 고강도 가감속이 평소보다 많았다(${c!.pct}%). 감속은 근육에 이심성 부담이 크므로 강한 이심성 운동(Nordic 등), 점프 착지, 급감속·방향 전환 운동의 양을 줄이거나 뺀다. 무엇을 줄였는지 description 에 적는다.`);
      act.push("→ 고강도 가감속이 늘어 이심성·점프 착지·감속 운동의 양을 줄이도록 했습니다.");
    }
  }
  return { lines, rules, basis, act };
}

const TIMING: Record<string, string> = { before: "훈련 전", after: "훈련 후", separate: "따로" };
/** 처방일(여러 주면 end 까지의 기간)과 겹치는가 */
const covers = (p: any, day: string, end: string) => {
  if (p.from_date > end || (p.to_date && p.to_date < day)) return false;
  const wd = new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
  return day !== end || !Array.isArray(p.weekdays) || !p.weekdays.length || p.weekdays.map(Number).includes(wd);
};
/** 최근 처방. 선수가 실제로 했는지는 기록이 없다. 코치의 완료 표시만 있다 */
export function pastRx(rows: any[], day: string, end = day): Omit<History, "act"> {
  const list = rows.filter((p) => p.status !== "cancelled").sort((a, b) => b.from_date.localeCompare(a.from_date));
  const same = list.filter((p) => p.status !== "completed" && covers(p, day, end)), before = list.filter((p) => p.from_date < day).slice(0, 5);
  const when = day === end ? "처방일" : "이 기간";
  const item = (i: any) => [i.name, i.sets ? `${i.sets}세트` : "", i.reps ? `${i.reps}회` : i.duration_s ? `${i.duration_s}초` : "", i.intensity ?? ""].filter(Boolean).join(" ");
  const one = (p: any) => `${md(p.from_date)}${p.to_date === p.from_date ? "" : `~${p.to_date ? md(p.to_date) : ""}`} ${p.title}${TIMING[p.timing] ? ` (${TIMING[p.timing]})` : ""}${p.status === "completed" ? " [코치가 완료로 표시]" : ""}`;
  const full = (p: any) => `${one(p)}: ${(Array.isArray(p.items) ? p.items : []).slice(0, 10).map(item).join(" / ") || "운동 없음"}`;
  const lines = before.length ? before.map((p) => `- ${full(p)}`) : ["- 최근 4주 처방 없음"], rules: string[] = [], basis: string[] = [];
  lines.push(...same.filter((p) => !before.includes(p)).slice(0, 5).map((p) => `- [${when}에 이미 있음] ${full(p)}`));
  if (before.length) {
    rules.push(
      "- 이전 처방은 완료 표시가 있는 것 말고는 했는지 알 수 없다. 했다고 단정하지 않는다.",
      "- 이전 처방과 똑같은 구성을 그대로 반복하지 않는다. 같은 목적을 이어 가면 핵심 운동 1~2개는 유지하고, 회복 상태가 괜찮을 때만 세트·횟수·강도 중 하나를 조금 올린다. 회복이 먼저인 날이거나 통증이 있으면 올리지 않는다.",
      "- 하루 전에 처방한 고강도 부위는 연속으로 자극하지 않는다. 이전 처방에서 무엇을 유지하고 바꿨는지 reasoning 에 한 문장으로 적는다.",
    );
    basis.push(`이전 처방 ${before.length}개 참고: ${before.map(one).join(", ")}`);
  } else basis.push("최근 4주 안에 이전 처방이 없습니다.");
  if (same.length) {
    const names = [...new Set(same.map((p) => p.title))].slice(0, 5).join(", ");
    rules.push(`- ${when}에 이미 다른 처방이 있다(${names}). 겹치는 운동을 피하고 합친 양이 과하지 않게 한다.`);
    basis.push(`⚠ ${when}에 이미 처방이 있습니다: ${names}`);
  }
  return { lines, rules, basis };
}
