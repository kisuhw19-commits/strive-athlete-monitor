// AI 처방에 넘길 선수 상태를 글로 만든다. 값만 전하고 등급이나 훈련 여부는 정하지 않는다.
// 시험: bun test supabase/functions/tests/ai-rx-context.test.ts
// deno-lint-ignore-file no-explicit-any

import { countedGps } from "../../../packages/analysis/src/gps-sessions.ts";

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

/** 웰니스 저장 형식 3종 → 1~10, 높을수록 심함. 형식을 나누는 규칙은 frontend/morning-check.js 의 wellness() 와 같다 */
export function severity(w: any): { fatigue: number | null; soreness: number | null } {
  if (!w || typeof w !== "object") return { fatigue: null, soreness: null };
  const n = (k: string) => num(w[k]), flip = (v: number | null) => (v == null ? null : 11 - v);
  const app = "fatigue_1_10" in w || "soreness_1_10" in w || "mood_1_10" in w;
  if (w.source === "google_sheets_webapp" || (!app && n("total") != null)) return { fatigue: flip(n("fatigue")), soreness: flip(n("muscle_soreness")) };
  if (app) return { fatigue: n("fatigue_1_10"), soreness: n("soreness_1_10") };
  const web = n("muscle_soreness"); // 1~5, 높을수록 심함
  return { fatigue: null, soreness: web == null ? null : web * 2 - 1 };
}

const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

export interface Status {
  today: string;
  rows: any[]; // daily_inputs: {date, injury_reported, pain, pain_detail, wellness, sessions}
  series: any[]; // get_personal_trend 의 series
  injury: Injury | null; // null = 읽지 못함
}
// get_injury_status 가 주는 요약. 진단명과 의무 메모는 들어 있지 않고, 넣지도 않는다
export interface Injury { open?: boolean; since?: string; areas?: string[]; kind?: string | null; stage?: string | null; pending?: boolean }
export const STAGE_KR: Record<string, string> = { treatment: "치료", indoor_rehab: "실내 재활", field_rehab: "필드 재활", partial: "일부 참가", full: "전부 참가" };
export const inRehab = (i: Injury | null) => i?.kind === "injury" && !!i.stage && i.stage !== "full";

export function statusLines({ today, rows, series, injury }: Status): string[] {
  const out: string[] = [];
  const cur = rows.find((r) => r.date === today);
  const { fatigue, soreness } = severity(cur?.wellness);
  // 1) 선수 답
  if (fatigue == null && soreness == null) out.push("- 오늘 선수 응답: **없음** (피로·근육통·통증 여부를 모름. 이상 없음이 아님)");
  else out.push(`- 오늘 선수 응답: 피로도 ${fatigue ?? "?"}/10, 근육통 ${soreness ?? "?"}/10 (1=전혀 없음, 10=매우 심함)`);
  // 2) 통증
  const areas = Array.isArray(cur?.pain) ? cur.pain.filter((x: unknown) => typeof x === "string" && x !== "없음") : [];
  const where = (injury?.areas ?? []).join(", ") || "부위 미입력";
  if (inRehab(injury)) out.push(`- ⚠ 부상 재활 중: ${where}, ${STAGE_KR[injury!.stage!]} 단계. 의무팀 계획이 우선이며, 이 부위에 부담을 주는 운동을 넣지 말 것${injury!.pending ? " (분류 전인 다른 통증 신고도 있음)" : ""}`);
  else if (injury?.open) out.push(`- ⚠ 통증·부상 신고 중: ${(injury.areas ?? []).join(", ") || "부위 미입력"} (${injury.since ?? "날짜 모름"} 신고, 분류 전)`);
  else if (injury?.kind === "injury") out.push(`- 부상 복귀 확인 중: ${where}, 전부 참가 단계. 그 부위는 무리하지 말 것`);
  else if (injury?.kind === "watch") out.push(`- 통증 지켜보는 중: ${where}. 훈련은 가능하지만 그 부위는 무리하지 말 것`);
  else if (cur?.injury_reported === true && !injury) out.push(`- ⚠ 오늘 통증 신고: ${areas.join(", ") || "부위 미입력"}`);
  else if (!injury) out.push("- 부상 상태: 읽지 못함 (없다고 판단하지 말 것)");
  else out.push(cur?.pain && fatigue != null ? "- 통증 신고 없음 (오늘 응답 기준)" : "- 분류를 기다리는 통증 신고는 없음");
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
export type Group = "adult" | "u18" | "none";
const TARGET: Record<"adult" | "u18", Record<string, { td: number; hsr: number }>> = {
  adult: { "MD-4": { td: 60, hsr: 30 }, "MD-3": { td: 65, hsr: 55 }, "MD-2": { td: 45, hsr: 15 }, "MD-1": { td: 30, hsr: 10 } },
  u18: { "MD-4": { td: 60, hsr: 25 }, "MD-3": { td: 75, hsr: 70 }, "MD-2": { td: 45, hsr: 20 }, "MD-1": { td: 30, hsr: 15 } },
};
const MARGIN = 5; // 목표보다 이만큼(%p) 넘을 때부터 회복 세션
const MATCH_MIN = 60;
const GROUP_KR: Record<Group, string> = { adult: "성인", u18: "U18", none: "기준 없음" };

/** 앱 가입 화면의 생년월일 초기값. 그대로 둔 선수가 있어 생년월일로 믿지 않는다 */
const DEFAULT_BIRTH = "2010-01-01";
/** 생년월일이 없거나 초기값인지. 코치가 기준을 고른 선수는 확인할 필요가 없다 */
export const birthUnsure = (birthdate: string | null | undefined, picked?: unknown) =>
  picked !== "adult" && picked !== "u18" && (!birthdate || birthdate === DEFAULT_BIRTH);
/** 코치가 고른 값이 우선. 없으면 연도 차이로 판정하고, 생년월일을 모르면 전환선이 더 낮은 성인으로 본다 */
export function loadGroup(day: string, birthdate: string | null | undefined, picked?: unknown): Group {
  if (picked === "adult" || picked === "u18") return picked;
  const y = Number(String(birthdate ?? "").slice(0, 4));
  if (!y || birthdate === DEFAULT_BIRTH) return "adult";
  const age = Number(day.slice(0, 4)) - y;
  return age >= 19 ? "adult" : age >= 16 ? "u18" : "none";
}

/** 코치 기록과 겹친 선수 기록은 뺀다 (명세 §5.5 D-10) */
export const gpsOf = (r: any): any[] => countedGps(Array.isArray(r?.gps_sessions) && r.gps_sessions.length ? r.gps_sessions : r?.gps ? [r.gps] : []);
const sum = (ss: any[], f: (s: any) => number | null) => {
  const v = ss.map(f).filter((x): x is number => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
};
const tdOf = (s: any) => num(s?.total_distance_m);
/** 고속 합계 = HSR + 스프린트. 하나라도 없으면 합계를 모르는 것으로 본다 (명세 §6.5) */
const fastOf = (s: any) => {
  const h = num(s?.hsr_distance_m), p = num(s?.sprint_distance_m);
  return h == null || p == null ? null : h + p;
};
const isLongMatch = (s: any) => s?.session_type === "match" && (num(s.duration_min) ?? MATCH_MIN) >= MATCH_MIN;

/** 60분 이상 뛴 경기 평균 */
export function matchRef(rows: any[]) {
  const ms = rows.flatMap(gpsOf).filter(isLongMatch);
  const mean = (f: (s: any) => number | null) => { const v = ms.map(f).filter((x): x is number => x != null); return v.length ? avg(v) : null; };
  const of = (k: string) => mean((s) => num(s[k]));
  return { td: mean(tdOf), hsr: mean(fastOf), sprint: of("sprint_distance_m"), acc: of("accel_b3_efforts"), dec: of("decel_b3_efforts"), count: ms.length };
}

export interface DayLoad { td: number | null; hsr: number | null; tdPct: number | null; hsrPct: number | null }
export function dayLoad(row: any, ref: { td: number | null; hsr: number | null }): DayLoad | null {
  const ss = gpsOf(row), td = sum(ss, tdOf), hsr = sum(ss, fastOf);
  if (td == null && hsr == null) return null;
  const pct = (v: number | null, r: number | null) => (v == null || !r ? null : Math.round((v / r) * 100));
  return { td, hsr, tdPct: pct(td, ref.td), hsrPct: pct(hsr, ref.hsr) };
}

/** 회복·이완 세션으로 바꿀 이유. 없으면 빈 배열 */
export function highReasons(l: DayLoad | null, md: string | null, group: Group): string[] {
  if (!l || group === "none") return [];
  const own = md ? TARGET[group][md] : undefined, t = own ?? TARGET[group]["MD-3"];
  const out: string[] = [];
  const check = (label: string, v: number | null, target: number) => {
    if (v != null && v > target + MARGIN) out.push(`${label} ${v}% (${GROUP_KR[group]} ${own ? md : "MD-3"} 기준선 ${target + MARGIN}% 초과)`);
  };
  check("총거리", l.tdPct, t.td);
  check("고속 합계", l.hsrPct, t.hsr);
  return out;
}

export interface LoadInput {
  day: string; today: string; timing: Timing; multi: boolean; group: Group; birthUnsure?: boolean;
  gpsRows: any[]; rows?: any[]; matches: { match_date: string }[]; plans: any[];
}
/** recovery 회복·이완만 / lower 하체 고강도 제외 / normal 요청대로 */
export interface LoadResult { mode: "recovery" | "lower" | "normal"; lines: string[]; rules: string[]; basis: string[] }

const PLAN: Record<string, string> = { training: "훈련", technical: "기술", gym: "웨이트", recovery: "회복", rest: "휴식", match_prep: "경기 준비", boost: "보강", travel: "이동", other: "기타" };
export const LOWER_RULE = "하체 고강도 운동(점프, 전력질주, 고중량 하체, Nordic 같은 강한 이심성)";
const RECOVERY_RULE = "**회복·이완 세션으로만 처방한다.** 폼롤링, 정적 스트레칭, 가벼운 가동성, 호흡, 아주 가벼운 순환 운동만 쓴다. 근력·점프·이심성·고강도 코어 운동은 넣지 않는다. 코치가 다른 주제를 요청했어도 이 조건이 우선이며, title 에 \"회복·이완\" 을 넣고 바꾼 이유를 description 에 적는다.";

/** 처방일 전날(today 의 하루 전) 경기에 몇 분 뛰었는지. played=false 는 전날 경기가 없음, min=null 은 모름 */
export function matchYesterday(x: Pick<LoadInput, "today" | "gpsRows" | "rows" | "matches">): { played: boolean; min: number | null } {
  const y = addDays(x.today, -1);
  const gps = gpsOf(x.gpsRows.find((r) => r.date === y)).filter((s) => s?.session_type === "match");
  if (gps.length) return { played: true, min: sum(gps, (s) => num(s.duration_min)) };
  if (!x.matches.some((m) => m.match_date === y)) return { played: false, min: null };
  const own = (x.rows ?? []).find((r) => r.date === y)?.sessions;
  const mins = (Array.isArray(own) ? own : []).map((s: any) => num(s?.duration_min)).filter((v: any): v is number => v != null);
  return { played: true, min: mins.length ? Math.max(...mins) : null };
}

/** lines = AI 에게 줄 훈련량, rules = 지킬 조건, basis = 코치 화면에 보일 근거 */
export function loadContext(x: LoadInput): LoadResult {
  const lines: string[] = [], rules: string[] = [], basis: string[] = [];
  // 앞날 처방이면 "어제"가 아니라 처방일 전날을 본다. 그날 기록이 아직 없으면 규칙을 적용하지 않는다 (명세 §6.5)
  const ahead = x.day > x.today, eve = ahead ? "전날" : "어제", that = ahead ? "처방일" : "오늘";
  const ref = matchRef(x.gpsRows), md = mdOf(x.day, x.matches), target = md && x.group !== "none" ? TARGET[x.group][md] : undefined;
  const say = (d: string) => {
    const l = dayLoad(x.gpsRows.find((r) => r.date === d), ref);
    if (!l) return null;
    const one = (label: string, v: number | null, p: number | null) => (v == null ? "" : `${label} ${Math.round(v)}m${p == null ? "" : `(경기의 ${p}%)`}`);
    return { l, text: [one("총거리", l.td, l.tdPct), one("고속 합계(스프린트 포함)", l.hsr, l.hsrPct)].filter(Boolean).join(", ") };
  };
  // 최근에 한 양
  for (let k = 3; k >= 1; k--) {
    const d = addDays(x.today, -k), g = say(d);
    if (!g) continue;
    lines.push(`- ${k === 1 ? "어제" : `${k}일 전`}: ${g.text}`);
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
  const planText = `${plan.length ? `등록된 일정 ${plan.join(" / ")}` : "등록된 일정 없음"}${target ? `, ${GROUP_KR[x.group]} ${md} 목표 총거리 ${target.td}%·고속 합계 ${target.hsr}% (경기 대비)` : md ? `, ${md} (정해 둔 목표 없음)` : ""}`;
  lines.push(`- ${that} 할 양: ${planText}`);
  if (ahead) {
    rules.push(`- 처방일은 오늘부터 ${gap(x.day, x.today)}일 뒤다. 선수 상태와 훈련량은 오늘까지의 값이므로 그날의 상태로 단정하지 않는다. description 에 "당일 컨디션 확인 후 진행" 이라고 적는다.`);
    basis.push("미리 만든 처방입니다. 당일 컨디션과 훈련량을 확인해 주세요.");
  }
  // 오늘 한 양
  const now = x.day === x.today ? say(x.today) : null;
  if (now) lines.push(`- 오늘 한 양 (GPS): ${now.text}`);
  if (x.group === "none" && ref.count) basis.push("15세 이하는 정해 둔 기준이 없어 훈련량으로 자동 전환하지 않습니다. 선수 상세의 \"훈련량 기준\"에서 지정해 주세요.");

  if (x.birthUnsure) basis.push("⚠ 생년월일을 확인해 주세요. 확인 전에는 성인 기준을 씁니다.");

  let mode: LoadResult["mode"] = "normal";
  // 전날 경기에 60분 이상 뛰었으면 훈련 전·후와 관계없이 회복
  const ym = matchYesterday({ ...x, today: x.day });
  const played60 = ym.played && ym.min != null && ym.min >= MATCH_MIN ? [`${eve} 경기에 ${Math.round(ym.min)}분 출전`] : [];
  const recover = (why: string[]): LoadResult => {
    rules.push(`- 회복이 먼저인 날이다: ${why.join(", ")}. ${RECOVERY_RULE}`);
    basis.push(`→ 회복·이완 세션으로 바꾸도록 했습니다: ${why.join(", ")}`);
    return { mode: "recovery", lines, rules, basis };
  };
  if (ym.played && ym.min == null) {
    rules.push(`- ${eve} 경기가 ${ahead ? "있어" : "있었지만"} 출전 시간을 ${ahead ? "아직 " : ""}모른다. description 에 "${eve} 60분 이상 뛰었으면 회복 세션으로" 라고 적는다.`);
    basis.push(`⚠ ${eve} 출전 시간을 확인해 주세요. 60분 이상 뛰었다면 회복 세션으로 바꿔 주세요.`);
  }
  if (x.timing === "before") {
    basis.push(`${that} 할 양: ${planText}`);
    if (now) basis.push(`오늘 이미 한 양: ${now.text}`);
    if (played60.length) return recover(played60);
    const yd = addDays(x.day, -1);
    const known = rules.length;
    const y = highReasons(say(yd)?.l ?? null, mdOf(yd, x.matches), x.group);
    const already = highReasons(now?.l ?? null, md, x.group);
    if (md === "MD-3") rules.push(`- ${that}은 MD-3 으로 고속 주행이 가장 많은 날이다. 보강에서 ${LOWER_RULE}을 뺀다.`);
    if (y.length) rules.push(`- ${eve} 훈련량이 많았다: ${y.join(", ")}. 세트 수를 줄이고 하체 고강도 운동을 뺀다.`);
    if (already.length) rules.push(`- 오늘 이미 많이 뛰었다: ${already.join(", ")}. 가벼운 활성화만 한다.`);
    if (rules.length > known) { mode = "lower"; basis.push(`→ 하체 고강도 운동을 빼도록 했습니다: ${[md === "MD-3" ? "MD-3은 고속 주행이 많은 날" : "", y.length ? `${eve} 훈련량이 많음` : "", already.length ? "오늘 이미 많이 뜀" : ""].filter(Boolean).join(", ")}`); }
    rules.push(`- ${that} 할 양을 방해하지 않게, 최근 훈련량과 ${that} 할 양을 함께 보고 보강의 양을 정한다.`);
    return { mode, lines, rules, basis };
  }

  // 훈련 후. 시점을 정하지 않았어도 오늘 GPS 가 있으면 이미 훈련한 것으로 본다
  if (now) basis.push(`오늘 한 양: ${now.text}`);
  const why = [...played60, ...highReasons(now?.l ?? null, md, x.group)];
  if (why.length) return recover(why);
  const judged = now != null && (now.l.tdPct != null || now.l.hsrPct != null) && x.group !== "none";
  if (!now && !ahead && x.timing === "after") {
    rules.push("- 오늘 GPS 가 아직 없다. RPE 를 참고하되 훈련량을 추측해서 쓰지 말고, description 에 \"GPS 업로드 전 처방\" 이라고 적는다.");
    basis.push("오늘 GPS가 아직 없습니다. 올린 뒤 다시 받으면 훈련량까지 반영됩니다.");
  }
  if (md === "MD-3" && (judged || x.timing === "after")) {
    mode = "lower";
    rules.push(`- ${that} MD-3 훈련을 ${judged ? "기준 안에서 " : ""}${ahead ? "마친 뒤에 한다" : "마쳤다"}. ${LOWER_RULE}만 빼고, 상체와 코어는 요청한 주제대로 처방해도 된다.`);
    basis.push(`→ ${judged ? "기준선 안에서 마쳐" : "MD-3 훈련을 한 날이라"} 하체 고강도만 빼도록 했습니다. 상체·코어는 가능합니다.`);
  } else if (judged) basis.push("→ 총거리와 고속 합계는 기준선을 넘지 않았습니다.");
  return { mode, lines, rules, basis };
}

// 하체 고강도: 폭발적·이심성 운동은 맨몸이어도, 하체 근력 운동은 중량을 쓸 때 해당한다
const EXPLOSIVE = /jump|hop\b|hops\b|bound|plyo|sprint|nordic|clean\b|snatch/i;
const LEG = /squat|deadlift|\brdl\b|lunge|leg press|leg curl|leg extension|hip thrust|step-?up|swing|\brfess\b/i;
const STRENGTH = /slam|throw|press\b|pull-?up|push-?up|\brow\b|copenhagen|burpee/i;
/** AI 가 조건을 어긴 것으로 보이는 운동. 자동으로 지우지 않고 코치에게 알린다 */
export function conflicts(items: any[], mode: LoadResult["mode"]): string[] {
  if (mode === "normal") return [];
  return (items ?? []).filter((i) => {
    if (/stretch|mobility|foam|roll/i.test(i.name)) return false;
    const weight = i.load_type === "weight";
    if (mode === "lower") return EXPLOSIVE.test(i.name) || (weight && LEG.test(i.name));
    return weight || EXPLOSIVE.test(i.name) || LEG.test(i.name) || STRENGTH.test(i.name);
  }).map((i) => i.name);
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
