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
    const d = addDays(today, -k), ss = (rows.find((r) => r.date === d)?.sessions ?? []) as any[];
    const list = Array.isArray(ss) ? ss.filter((s) => num(s?.rpe) != null).map((s) => `${String(s.note || s.session_type || "훈련").trim()} RPE ${s.rpe}`) : [];
    if (list.length) out.push(`- ${d === today ? "오늘" : d} 훈련: ${list.join(" / ")}`);
  }
  return out;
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
