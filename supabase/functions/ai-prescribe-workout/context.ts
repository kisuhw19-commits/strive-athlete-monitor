// AI 처방에 넘길 선수 상태를 글로 만든다. 값만 전하고 등급이나 훈련 여부는 정하지 않는다.
// 시험: bun test supabase/functions/tests/ai-rx-context.test.ts
// deno-lint-ignore-file no-explicit-any

export type Timing = "before" | "after" | "separate" | null;
export const toTiming = (v: unknown): Timing => (v === "before" || v === "after" || v === "separate" ? v : null);

const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const gap = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 864e5);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** 한국 날짜. 서버는 UTC 라 그대로 쓰면 오전 9시 전에는 어제가 된다 */
export const todayKr = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(now);

/** 가장 가까운 경기 기준 MD. 화면과 같은 규칙: MD+3 부터는 다가오는 경기를 먼저 본다 */
export function mdOf(day: string, matches: { match_date: string }[]): string | null {
  const rank = (o: number) => (o >= 3 ? o + 1.5 : o > 0 ? o + 0.1 : -o);
  let best: number | null = null;
  for (const m of matches) {
    const o = gap(day, m.match_date);
    if (Math.abs(o) <= 7 && (best == null || rank(o) < rank(best))) best = o;
  }
  return best == null ? null : best === 0 ? "MD(경기 당일)" : best < 0 ? `MD${best}` : `MD+${best}`;
}

const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

export interface Status {
  today: string;
  rows: any[]; // daily_inputs: {date, injury_reported, pain, pain_detail, wellness, sessions}
  series: any[]; // get_personal_trend 의 series
  injury: { open?: boolean; since?: string; areas?: string[] } | null; // null = 읽지 못함
}

export function statusLines({ today, rows, series, injury }: Status): string[] {
  const out: string[] = [];
  const cur = rows.find((r) => r.date === today);
  const w = cur?.wellness;
  const fatigue = num(w?.fatigue_1_10), soreness = num(w?.soreness_1_10);
  // 1) 선수 답 (앱 형식: 높을수록 나쁨)
  if (fatigue == null && soreness == null) out.push("- 오늘 선수 응답: **없음** (피로·근육통·통증 여부를 모름. 이상 없음이 아님)");
  else out.push(`- 오늘 선수 응답: 피로도 ${fatigue ?? "?"}/10, 근육통 ${soreness ?? "?"}/10 (1=전혀 없음, 10=매우 심함)`);
  // 2) 통증
  const areas = Array.isArray(cur?.pain) ? cur.pain.filter((x: unknown) => typeof x === "string" && x !== "없음") : [];
  if (injury?.open) out.push(`- ⚠ 통증·부상 신고 중: ${(injury.areas ?? []).join(", ") || "부위 미입력"} (${injury.since ?? "날짜 모름"} 신고, 코치 복귀 확인 전)`);
  else if (cur?.injury_reported === true && !injury) out.push(`- ⚠ 오늘 통증 신고: ${areas.join(", ") || "부위 미입력"}`);
  else if (!injury) out.push("- 부상 상태: 읽지 못함 (없다고 판단하지 말 것)");
  else out.push(cur?.pain && fatigue != null ? "- 통증 신고 없음 (오늘 응답 기준)" : "- 복귀 확인을 기다리는 부상 신고는 없음");
  // 3) 기기 값: 오늘, 어제, 직전 평균. 기기가 바뀐 날은 평균에서 뺀다 (HRV 계산 방식이 다름)
  const on = (d: string) => series.find((s) => s.date === d);
  const t = on(today), y = on(addDays(today, -1));
  const one = (label: string, key: string, unit: string, src?: string) => {
    const v = num(t?.[key]);
    if (v == null) return `${label} 오늘 기록 없음`;
    const same = (s: any) => !src || s?.[src] === t[src];
    const prev = series.filter((s) => s.date < today && gap(today, s.date) <= 14 && same(s)).map((s) => num(s[key])).filter((x): x is number => x != null);
    const yv = same(y) ? num(y?.[key]) : null;
    const f = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
    return `${label} ${f(v)}${unit}` + (yv != null ? ` (어제 ${f(yv)})` : "") + (prev.length >= 3 ? ` (직전 ${prev.length}일 평균 ${f(avg(prev))})` : "");
  };
  out.push(`- ${one("수면", "sleep_hours", "시간", "sleep_source")}`);
  if (num(t?.recovery_score) != null || num(y?.recovery_score) != null) out.push(`- ${one("WHOOP 회복 점수", "recovery_score", "%")} — 34 미만 낮음, 34~66 중간, 67 이상 좋음`);
  out.push(`- ${one("HRV", "hrv_ms", "ms", "hrv_source")}`);
  out.push(`- ${one("안정시 심박", "rhr_bpm", "bpm")}`);
  // 4) 최근 3일 훈련. 하루 여러 번 훈련한 날은 모두 적는다
  for (let k = 0; k <= 2; k++) {
    const d = addDays(today, -k), row = rows.find((r) => r.date === d), strain = num(row?.day_strain), ss = (rows.find((r) => r.date === d)?.sessions ?? []) as any[];
    const list = Array.isArray(ss) ? ss.filter((s) => num(s?.rpe) != null).map((s) => `${String(s.note || s.session_type || "훈련").trim()} RPE ${s.rpe}`) : [];
    if (list.length) out.push(`- ${d === today ? "오늘" : d} 훈련: ${list.join(" / ")}${strain != null && d !== today ? ` (WHOOP 하루 부하 ${strain.toFixed(1)}/21)` : ""}`);
  }
  return out;
}

// ───── 훈련량 (명세 §6.5). 기준을 바꿀 때는 명세 → qa/fixtures/extra-workout-load.yaml → 여기 순서 ─────
export const MD_TARGET: Record<string, { td: number; hsr: number }> = {
  "MD-4": { td: 60, hsr: 25 }, "MD-3": { td: 75, hsr: 70 }, "MD-2": { td: 45, hsr: 20 }, "MD-1": { td: 30, hsr: 15 },
};
const HIGH = MD_TARGET["MD-3"];
const MATCH_MIN = 60;

const gpsOf = (r: any): any[] => (Array.isArray(r?.gps_sessions) && r.gps_sessions.length ? r.gps_sessions : r?.gps ? [r.gps] : []);
const sum = (ss: any[], k: string) => {
  const v = ss.map((s) => num(s?.[k])).filter((x): x is number => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
};

/** 60분 이상 뛴 경기 평균. player-detail.html matchReference 와 같은 규칙 */
export function matchRef(rows: any[]) {
  const ms = rows.flatMap(gpsOf).filter((s) => s?.session_type === "match" && (num(s.duration_min) ?? MATCH_MIN) >= MATCH_MIN);
  const mean = (k: string) => { const v = ms.map((s) => num(s[k])).filter((x): x is number => x != null); return v.length ? avg(v) : null; };
  return { td: mean("total_distance_m"), hsr: mean("hsr_distance_m"), count: ms.length };
}

export interface DayLoad { td: number | null; hsr: number | null; tdPct: number | null; hsrPct: number | null }
export function dayLoad(row: any, ref: { td: number | null; hsr: number | null }): DayLoad | null {
  const ss = gpsOf(row), td = sum(ss, "total_distance_m"), hsr = sum(ss, "hsr_distance_m");
  if (td == null && hsr == null) return null;
  const pct = (v: number | null, r: number | null) => (v == null || !r ? null : Math.round((v / r) * 100));
  return { td, hsr, tdPct: pct(td, ref.td), hsrPct: pct(hsr, ref.hsr) };
}

/** 회복·이완 세션으로 바꿀 이유. 없으면 빈 배열 */
export function highReasons(l: DayLoad | null, md: string | null): string[] {
  if (!l) return [];
  const out: string[] = [], t = md ? MD_TARGET[md] : undefined;
  const check = (label: string, v: number | null, high: number, target?: number) => {
    if (v == null) return;
    if (v >= high) out.push(`${label} ${v}% (많은 날 기준 ${high}% 이상)`);
    else if (target != null && v > target) out.push(`${label} ${v}% (${md} 기준 ${target}% 초과)`);
  };
  check("총거리", l.tdPct, HIGH.td, t?.td);
  check("고속 주행", l.hsrPct, HIGH.hsr, t?.hsr);
  return out;
}

export interface LoadInput {
  day: string; today: string; timing: Timing; multi: boolean;
  gpsRows: any[]; matches: { match_date: string }[]; plans: any[];
}
export interface LoadResult { mode: "recovery" | "limit" | "normal"; lines: string[]; rules: string[]; basis: string[] }

const PLAN: Record<string, string> = { training: "훈련", technical: "기술", gym: "웨이트", recovery: "회복", rest: "휴식", match_prep: "경기 준비", boost: "보강", travel: "이동", other: "기타" };

/** lines = AI 에게 줄 훈련량, rules = 지킬 조건, basis = 코치 화면에 보일 근거 */
export function loadContext(x: LoadInput): LoadResult {
  const lines: string[] = [], rules: string[] = [], basis: string[] = [];
  const ref = matchRef(x.gpsRows), md = mdOf(x.day, x.matches), target = md ? MD_TARGET[md] : undefined;
  const say = (d: string) => {
    const l = dayLoad(x.gpsRows.find((r) => r.date === d), ref);
    if (!l) return null;
    const one = (label: string, v: number | null, p: number | null) => (v == null ? "" : `${label} ${Math.round(v)}m${p == null ? "" : `(경기의 ${p}%)`}`);
    return { l, text: [one("총거리", l.td, l.tdPct), one("고속 주행", l.hsr, l.hsrPct)].filter(Boolean).join(", ") };
  };
  // 최근에 한 양
  for (let k = 3; k >= 1; k--) {
    const d = addDays(x.today, -k), g = say(d);
    if (!g) continue;
    lines.push(`- ${k === 1 ? "어제" : `${k}일 전`}: ${g.text}`);
    if (k === 1) basis.push(`어제: ${g.text}`);
  }
  const last = x.gpsRows.filter((r) => dayLoad(r, ref)).map((r) => r.date).sort().pop();
  if (!last) { lines.push("- GPS 기록 없음 (최근 90일). 아래 RPE 를 참고한다"); basis.push("GPS 기록이 없어 RPE·회복 상태만 참고했습니다."); }
  else if (!lines.length) lines.push(`- 최근 3일 GPS 없음 (마지막 기록 ${last})`);
  if (last) {
    if (!ref.count) { lines.push("- 60분 이상 뛴 경기 GPS 가 없어 경기 대비 % 를 계산하지 못함"); basis.push("60분 이상 뛴 경기 GPS가 없어 경기 대비 %를 계산하지 못했습니다."); }
    else if (ref.count < 3) { lines.push(`- 경기 기준값은 ${ref.count}경기 평균이라 참고용`); basis.push(`경기 기준값은 ${ref.count}경기 평균이라 참고만 해주세요.`); }
  }
  if (x.multi) return { mode: "normal", lines, rules, basis };

  // 오늘 할 양
  const plan = x.plans.filter((p) => p.plan_date === x.day).map((p) =>
    [PLAN[p.session_type] ?? "훈련", p.title, p.session_time ? String(p.session_time).slice(0, 5) : "", p.duration_min ? `${p.duration_min}분` : "", p.planned_rpe != null ? `계획 RPE ${p.planned_rpe}` : ""].filter(Boolean).join(" "));
  const planText = `${plan.length ? `등록된 일정 ${plan.join(" / ")}` : "등록된 일정 없음"}${target ? `, ${md} 기준 총거리 ${target.td}%·고속 주행 ${target.hsr}% (경기 대비)` : md ? `, ${md} (정해 둔 기준 없음)` : ""}`;
  lines.push(`- 오늘 할 양: ${planText}`);
  // 오늘 한 양
  const now = x.day === x.today ? say(x.today) : null;
  if (now) lines.push(`- 오늘 한 양 (GPS): ${now.text}`);

  let mode: LoadResult["mode"] = "normal";
  if (x.timing === "before") {
    basis.push(`오늘 할 양: ${planText}`);
    if (now) basis.push(`오늘 이미 한 양: ${now.text}`);
    const y = highReasons(say(addDays(x.today, -1))?.l ?? null, mdOf(addDays(x.today, -1), x.matches));
    const already = highReasons(now?.l ?? null, md);
    if (md === "MD-3") rules.push("- 오늘은 MD-3 으로 고속 주행이 가장 많은 날이다. 보강에서 점프, 전력질주, 고중량 하체, 강한 이심성(Nordic 등) 운동을 뺀다.");
    if (y.length) rules.push(`- 어제 훈련량이 많았다: ${y.join(", ")}. 세트 수를 줄이고 하체 고강도 운동을 뺀다.`);
    if (already.length) rules.push(`- 오늘 이미 많이 뛰었다: ${already.join(", ")}. 가벼운 활성화만 한다.`);
    if (rules.length) { mode = "limit"; basis.push(`→ 고강도 운동을 빼도록 했습니다: ${[md === "MD-3" ? "MD-3은 고속 주행이 많은 날" : "", y.length ? "어제 훈련량이 많음" : "", already.length ? "오늘 이미 많이 뜀" : ""].filter(Boolean).join(", ")}`); }
    rules.push("- 오늘 할 양을 방해하지 않게, 최근 훈련량과 오늘 할 양을 함께 보고 보강의 양을 정한다.");
  } else if (now) {
    basis.push(`오늘 한 양: ${now.text}`);
    const why = highReasons(now.l, md);
    if (why.length) {
      mode = "recovery";
      rules.push(`- 오늘 훈련량이 많았다: ${why.join(", ")}. **회복·이완 세션으로만 처방한다.** 폼롤링, 정적 스트레칭, 가벼운 가동성, 호흡, 아주 가벼운 순환 운동만 쓴다. 근력·점프·이심성·고강도 코어 운동은 넣지 않는다. 코치가 다른 주제를 요청했어도 이 조건이 우선이며, title 에 "회복·이완" 을 넣고 바꾼 이유를 description 에 적는다.`);
      basis.push(`→ 회복·이완 세션으로 바꾸도록 했습니다: ${why.join(", ")}`);
    } else if (now.l.tdPct != null || now.l.hsrPct != null) basis.push("→ 기준을 넘지 않아 요청한 주제대로 처방했습니다.");
  } else if (x.timing === "after") {
    rules.push("- 오늘 GPS 가 아직 없다. RPE 를 참고하되 훈련량을 추측해서 쓰지 말고, description 에 \"GPS 업로드 전 처방\" 이라고 적는다.");
    basis.push("오늘 GPS가 아직 없습니다. 올린 뒤 다시 받으면 훈련량까지 반영됩니다.");
  }
  return { mode, lines, rules, basis };
}

const HARD = /jump|hop\b|bound|plyo|sprint|nordic|squat|deadlift|\brdl\b|lunge|clean|snatch|swing|slam|throw|press\b|pull-?up|copenhagen|burpee|step-?up|thrust/i;
const LIMIT = /jump|hop\b|bound|plyo|sprint|nordic|clean\b|snatch/i;
/** AI 가 조건을 어긴 것으로 보이는 운동. 자동으로 지우지 않고 코치에게 알린다 */
export function conflicts(items: any[], mode: LoadResult["mode"]): string[] {
  if (mode === "normal") return [];
  const safe = /stretch|mobility|foam|roll/i;
  return (items ?? []).filter((i) => !safe.test(i.name) && ((mode === "recovery" ? HARD : LIMIT).test(i.name) || i.load_type === "weight")).map((i) => i.name);
}

/** 처방이 지켜야 할 조건 */
export function ruleLines(timing: Timing, multi: boolean): string[] {
  const out = [
    "- HRV 하나만 보고 \"회복 양호\"라고 쓰지 않는다. WHOOP 회복 점수, 수면, 선수 응답을 함께 보고, 서로 다르면 다르다고 쓴다.",
    "- 회복 점수가 낮거나 수면이 평소보다 크게 짧으면 세트 수를 줄이고 점프·고중량·강한 이심성 운동을 뺀다.",
    "- 선수 응답이 없으면 이상 없음으로 보지 말고, description 에 \"시작 전 통증·피로 확인\" 을 적는다.",
    "- 통증·부상 신고 중이면 그 부위에 부하나 점프를 주지 않는다. 재활 처방을 하지 말고, description 첫머리에 \"통증 부위 확인 먼저\" 라고 적는다.",
    "- 경기 2일 전부터 당일까지는 고중량, 강한 이심성(Nordic 등), 익숙하지 않은 새 운동을 넣지 않는다.",
    "- 좌우를 번갈아 하는 운동은 reps 가 한쪽 기준이며, notes 에 \"좌우 각 N회\" 라고 적는다.",
    "- 위 조건은 코치 요청과 부딪히면 우선한다. 그때는 무엇을 왜 바꿨는지 description 에 적는다.",
  ];
  if (timing === "before") out.push("- 하는 때: **팀 훈련 전**. 10~15분 안의 준비 운동으로 구성하고 근육을 지치게 하지 않는다. 30초 이상 정적 스트레칭과 쿨다운은 넣지 않는다.");
  else if (timing === "after") out.push("- 하는 때: **팀 훈련 후**. 이미 지친 상태다. 플라이오·파워·최대 노력 운동을 넣지 않는다. 정적 스트레칭은 넣어도 된다.");
  else if (timing === "separate") out.push("- 하는 때: **팀 훈련과 따로**. 준비 운동부터 쿨다운까지 갖춘 한 세션으로 구성한다.");
  else if (!multi) out.push("- 하는 때: 정해지지 않음. 훈련 전후 어느 쪽에 해도 되는 운동만 고르고(점프와 30초 이상 정적 스트레칭 제외), description 에 \"훈련 전·후를 정해 주세요\" 라고 적는다.");
  return out;
}
