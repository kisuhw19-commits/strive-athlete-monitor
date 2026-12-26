// 직전 날 GPS, 피로 신호, 가감속 누적, 이전 처방을 글로 만든다 (명세 §6.5).
// 회복 전환은 하지 않는다. 전환은 context.ts 의 loadContext 만 한다.
// 시험: bun test supabase/functions/tests/ai-rx-history.test.ts
// deno-lint-ignore-file no-explicit-any
import { gpsOf, LOWER_RULE, matchRef, severity } from "./context.ts";

const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const gap = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 864e5);
const md = (d: string) => d.slice(5).replace("-", "/");
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

const AVG_DAYS = 28; // 경기 기준이 없을 때의 평소 = 직전 28일의 같은 종류(훈련 또는 경기) 날 평균
const MIN_DAYS = 4;  // 그 평균에 필요한 최소 일수
const PREV_MAX = 7;  // 직전 GPS 로 보는 최대 간격(일)
const DEC_PCT = 80;  // 고강도 감속이 본인 경기 평균의 이만큼이면 "많음" ★
const DEC_MIN = 10;  // 경기 평균이 작은 선수가 몇 번만 감속해도 많음이 되지 않게 한다 ★
const PILE = 1.3;    // 가감속 7일 평균 ÷ 28일 평균. 넘으면 확인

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
export interface Note { lines: string[]; rules: string[]; basis: string[]; act: string[] }
const daysOf = (gpsRows: any[], today: string) => gpsRows.map(gpsDay).filter((d): d is Day => d != null && d.date <= today).sort((a, b) => a.date.localeCompare(b.date));
const naming = (today: string) => (date: string) => `${md(date)}${date === today ? "(오늘)" : gap(today, date) === 1 ? "(어제)" : ""}`;

/** 직전 날 GPS 전체와 고강도 감속의 흐름. day = 처방일 */
export function prevGps(x: { day: string; today: string; gpsRows: any[] }): Pick<Note, "lines" | "basis"> {
  const ref = matchRef(x.gpsRows), days = daysOf(x.gpsRows, x.today), name = naming(x.today);
  const prev = days.filter((d) => d.date < x.day).pop();
  if (!prev || gap(x.day, prev.date) > PREV_MAX) return { lines: [`- 직전 GPS: 최근 ${PREV_MAX}일 안에 기록 없음`], basis: [] };
  const usual = (k: keyof Day) => days.filter((p) => p.date < prev.date && gap(prev.date, p.date) <= AVG_DAYS && p.match === prev.match).map((p) => p[k]).filter((v): v is number => typeof v === "number");
  const one = (label: string, k: keyof Day, unit: string, m?: number | null) => {
    const v = prev[k] as number | null;
    if (v == null) return "";
    const u = usual(k), pct = m ? `경기의 ${Math.round((v / m) * 100)}%` : !ref.count && u.length >= MIN_DAYS && mean(u) ? `평소의 ${Math.round((v / mean(u)) * 100)}%` : "";
    return `${label} ${Math.round(v)}${unit}${pct ? `(${pct})` : ""}`;
  };
  const best = Math.max(...days.map((d) => d.top ?? 0));
  const text = [one("시간", "min", "분"), one("총거리", "td", "m", ref.td), one("고속 합계", "fast", "m", ref.hsr), one("스프린트", "sprint", "m", ref.sprint), one("고강도 가속", "acc", "회", ref.acc), one("고강도 감속", "dec", "회", ref.dec), one("Player Load", "load", ""),
    !prev.top ? "" : `최고속도 ${prev.top.toFixed(1)}km/h(90일 최고의 ${Math.round((prev.top / best) * 100)}%)`].filter(Boolean).join(", ");
  const far = gap(x.day, prev.date), head = `직전 GPS ${name(prev.date)} ${prev.match ? "경기" : "훈련"}: ${text}`;
  const lines = [`- ${head}${far > 1 ? `. 처방일 ${far}일 전 기록이며 그 사이는 GPS 없음(쉬었다고 단정하지 말 것)` : ""}`], basis = [head];
  const run = days.filter((d) => d.date <= prev.date && gap(prev.date, d.date) <= 14 && d.dec != null).slice(-5);
  if (run.length > 1) {
    const flow = `고강도 감속 흐름: ${run.map((d) => `${md(d.date)}${d.match ? " 경기" : ""} ${d.dec}회`).join(" → ")}`;
    lines.push(`- ${flow}`); basis.push(flow);
  }
  return { lines, basis };
}

/** 아침 근육통. 기준은 morning-check.js 의 근육통 신호와 같다 (명세 §6.2.1). bad=null 은 응답 없음 */
export function sorenessOf(rows: any[], today: string): { bad: boolean | null; text: string } {
  const on = (r: any) => severity(r?.wellness).soreness, v = on(rows.find((r) => r.date === today));
  if (v == null) return { bad: null, text: "오늘 근육통 응답 없음" };
  const past = rows.filter((r) => r.date < today && gap(today, r.date) <= 28).map(on).filter((n): n is number => n != null);
  const m = past.length >= 14 ? mean(past) : null, sd = m == null ? 0 : Math.sqrt(mean(past.map((n) => (n - m) ** 2)));
  const bad = v >= 8 || (m != null && v - m >= 2 && v - m >= 1.5 * sd);
  const usual = m == null ? `평소와 비교하려면 응답 14일 필요, 지금 ${past.length}일` : `평소 ${m.toFixed(1)}`;
  return { bad, text: `오늘 근육통 ${v}/10 (높을수록 심함, ${usual}) → ${bad ? "심함" : "심하지 않음"}` };
}

export type Sign = "worn" | "maybe" | "ask" | "usual" | null;
/** 피로 신호: 받은 자극(고강도 감속)과 몸의 반응(아침 근육통)을 함께 본다 (명세 §6.5) */
export function fatigueSign(x: { day: string; today: string; after: boolean; gpsRows: any[]; rows: any[] }): Note & { sign: Sign } {
  const ref = matchRef(x.gpsRows), days = daysOf(x.gpsRows, x.today), name = naming(x.today), ahead = x.day > x.today;
  const eve = new Date(Date.parse(`${x.day}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
  const found = [eve, ...(x.after ? [x.day] : [])].map((d) => days.find((r) => r.date === d)).filter((d): d is Day => d?.dec != null).map((d) => {
    const pct = ref.dec ? Math.round((d.dec! / ref.dec) * 100) : null, high = pct != null && pct >= DEC_PCT && d.dec! >= DEC_MIN;
    return { high, pct, text: `${name(d.date)} 고강도 감속 ${d.dec}회${pct == null ? "" : `, 본인 경기 평균 ${Math.round(ref.dec!)}회의 ${pct}% → ${high ? "많음" : "보통"}`}` };
  });
  const high = found.some((f) => f.high), known = found.some((f) => f.pct != null);
  const sore = ahead ? { bad: null, text: "" } : sorenessOf(x.rows, x.today);
  const seen = [...(found.length ? found.map((f) => f.text) : [`${ahead ? "처방일 전날" : "어제"} 고강도 감속 기록 없음`]), ...(found.length && !known ? ["60분 이상 뛴 경기 GPS가 없어 감속이 많은지 판단하지 못했습니다"] : []), ...(sore.text ? [sore.text] : [])];
  const sign: Sign = high ? (sore.bad ? "worn" : "maybe") : sore.bad ? "ask" : known && sore.bad === false ? "usual" : null;
  const say = sign === "worn" ? "피로가 생긴 것으로 보입니다"
    : sign === "maybe" ? `피로가 조금 생겼을 수 있습니다${ahead ? ". 당일 아침 근육통을 확인해 주세요" : sore.bad == null ? ". 근육통 응답이 없어 몸 상태는 확인하지 못했습니다" : ""}`
    : sign === "ask" ? `감속${known ? "은 보통인데" : " 기록으로는 이유를 알 수 없지만"} 근육통이 심합니다. 웨이트, 수면, 통증 부위를 확인해 주세요`
    : sign === "usual" ? "평소 수준입니다" : "";
  const lines = seen.map((t) => `- ${t}`), basis = [...seen], rules: string[] = [], act: string[] = [];
  if (say) { lines.push(`- 피로 신호: ${say}`); basis.push(`피로 신호: ${say}.`); }
  if (sign === "worn") {
    rules.push(`- 고강도 감속이 많았고 아침 근육통도 심하다. ${LOWER_RULE}을 뺀다. 상체와 코어는 요청한 주제대로 처방해도 된다. 이유를 description 에 적는다.`);
    act.push("→ 피로 신호로 하체 고강도 운동을 빼도록 했습니다. 상체·코어는 가능합니다.");
  } else if (sign === "maybe") {
    rules.push("- 고강도 감속이 많아 근육에 이심성 부담이 쌓였을 수 있다. 강한 이심성 운동(Nordic 등), 점프 착지, 급감속·방향 전환 운동의 양을 줄이거나 뺀다. 넣더라도 종목마다 2세트를 넘기지 않는다. 무엇을 줄였는지 description 에 적는다. 피로가 있다고 단정하지 않는다.");
    act.push("→ 피로 신호로 이심성·점프 착지·급감속 운동을 종목당 2세트까지로 줄이도록 했습니다.");
  } else if (sign === "ask") rules.push("- 근육통이 심한 이유를 감속 기록으로 설명할 수 없다. description 에 \"시작 전 근육통 부위와 원인 확인\" 을 적고, 아픈 부위를 추측해서 쓰지 않는다.");
  return { sign, lines, rules, basis, act };
}

const mondayOf = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
export interface PileInput { day: string; today: string; after: boolean; gpsRows: any[]; rows: any[]; plans: any[]; matches: any[] }
/** 고강도 가속+감속의 7일 평균 ÷ 28일 평균. 결측·휴식일·최소 일수는 자동 분석과 같다 (명세 §5.5 B-02, D-08) */
export function pileRatio(x: PileInput): { value: number | null; asOf: string; why: string } {
  const at = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const byDay = new Map(daysOf(x.gpsRows, x.today).map((d) => [d.date, d]));
  // 훈련 전이면 전날까지, 훈련 후면 그날까지. 오늘 GPS 가 아직 없으면 어제까지
  let asOf = [x.after ? x.day : at(x.day, -1), x.today].sort()[0];
  if (asOf === x.today && byDay.get(asOf)?.ad == null) asOf = at(asOf, -1);
  const plan = [...x.plans.map((p) => ({ date: p.plan_date, type: p.session_type, own: p.player_id != null })), ...x.matches.map((m) => ({ date: m.match_date, type: "match", own: m.owner_player_id != null }))].filter((e) => e.type !== "other" && e.type !== "travel");
  const weeks = new Set(plan.filter((e) => e.type !== "rest" && e.type !== "match").map((e) => mondayOf(e.date)));
  const rest = (d: string) => {
    if (byDay.has(d) || (x.rows.find((r) => r.date === d)?.sessions ?? []).length) return false;
    const all = plan.filter((e) => e.date === d), own = all.filter((e) => e.own);
    return all.length ? (own.length ? own : all).every((e) => e.type === "rest") : weeks.has(mondayOf(d));
  };
  const first = [...byDay.values()].find((d) => (d.ad ?? 0) > 0)?.date;
  const v: (number | null)[] = [];
  for (let k = 27; k >= 0; k--) { const d = at(asOf, -k); if (first && d >= first) v.push(byDay.get(d)?.ad ?? (rest(d) ? 0 : null)); }
  const none = (why: string) => ({ value: null, asOf, why });
  if (v.length < 14) return none(`기록 시작 후 ${v.length}일째, 14일부터 계산`);
  const ok = (a: (number | null)[]) => a.filter((n): n is number => n != null), week = v.slice(-7);
  if (7 - ok(week).length >= 3) return none("최근 7일 중 3일 이상 기록 없음");
  if (v.length - ok(v).length > v.length / 4) return none("최근 28일 중 기록 없는 날이 많음");
  const base = mean(ok(v));
  return base ? { value: mean(ok(week)) / base, asOf, why: "" } : none("28일 평균이 0");
}
export function pile(x: PileInput): Note {
  const r = pileRatio(x), over = r.value != null && r.value > PILE;
  const text = `고강도 가감속 누적(7일 평균 ÷ 28일 평균, ${md(r.asOf)}까지): ${r.value == null ? `계산하지 못함 (${r.why})` : `${r.value.toFixed(2)}${over ? ` → ${PILE} 초과, 확인해 주세요` : ""}`}`;
  return {
    lines: [`- ${text}`], basis: [text],
    rules: over ? ["- 최근 7일 고강도 가감속이 28일 평균보다 많이 쌓였다. 이전 처방보다 세트·횟수·강도를 올리지 않는다. 이 값만으로 회복 세션으로 바꾸지 않는다."] : [],
    act: over ? ["→ 가감속이 쌓여 이전 처방보다 세트·횟수·강도를 올리지 않도록 했습니다."] : [],
  };
}

const TIMING: Record<string, string> = { before: "훈련 전", after: "훈련 후", separate: "따로" };
/** 처방일(여러 주면 end 까지의 기간)과 겹치는가 */
const covers = (p: any, day: string, end: string) => {
  if (p.from_date > end || (p.to_date && p.to_date < day)) return false;
  const wd = new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
  return day !== end || !Array.isArray(p.weekdays) || !p.weekdays.length || p.weekdays.map(Number).includes(wd);
};
/** 최근 처방. 선수가 실제로 했는지는 기록이 없다. 코치의 완료 표시만 있다 */
export function pastRx(rows: any[], day: string, end = day): Omit<Note, "act"> {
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
