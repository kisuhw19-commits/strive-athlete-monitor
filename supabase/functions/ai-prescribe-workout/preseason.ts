// 동계훈련 보강 (명세 §6.6). 팀 공통 루틴은 여기 고정하고, AI 는 개인 보완 항목만 고른다.
// 운동을 바꿀 때: 명세 §6.6 → qa/fixtures/preseason-routine.yaml → 여기
// 시험: bun test supabase/functions/tests/preseason.test.ts
// deno-lint-ignore-file no-explicit-any
import { inRehab, type Injury, matchYesterday, STAGE_KR, type Timing } from "./context.ts";

export interface Item { name: string; sets: number; reps: number | null; duration_s: number | null; sides: "both"; load_type: "bodyweight"; intensity: string; notes: string }
const reps = (name: string, sets: number, n: number, notes: string, intensity = "맨몸"): Item => ({ name, sets, reps: n, duration_s: null, sides: "both", load_type: "bodyweight", intensity, notes });
const secs = (name: string, sets: number, s: number, notes: string, intensity = "맨몸"): Item => ({ name, sets, reps: null, duration_s: s, sides: "both", load_type: "bodyweight", intensity, notes });
const once = (i: Item): Item => ({ ...i, sets: 1 });

const MOBILITY = [
  reps("Knee to Wall Ankle Mobilization", 1, 8, "좌우 각 8회"),
  reps("90/90 Hip Switch", 1, 6, "좌우 각 6회"),
  reps("World's Greatest Stretch", 1, 4, "좌우 각 4회, 멈추지 않고"),
  reps("Quadruped Thoracic Rotation", 1, 6, "좌우 각 6회"),
];
export type Course = "A" | "B" | "C";
const ALT = "두 코어 운동을 번갈아";
const CORE: Record<Course, Item[]> = {
  A: [reps("Dead Bug", 2, 6, `좌우 각 6회, ${ALT}`), secs("Front Plank", 2, 20, ALT)],
  B: [secs("Side Plank", 2, 20, `좌우 각 20초, ${ALT}`), reps("Bird Dog", 2, 6, `좌우 각 6회, ${ALT}`)],
  C: [reps("Band Pallof Press", 2, 8, `좌우 각 8회, ${ALT}`, "밴드"), secs("Bear Hold", 2, 20, ALT)],
};
const BAND_WALK = reps("Lateral Band Walk", 2, 10, "좌우 각 10보", "미니밴드");
const LONG_BRIDGE = secs("Long Lever Glute Bridge Hold", 2, 20, "발을 엉덩이에서 멀리 두고 버티기");
const COPENHAGEN = secs("Short Lever Copenhagen Plank", 2, 10, "좌우 각 10초, 무릎을 벤치에 지지");
const SNAP_DOWN = reps("Snap Down", 2, 3, "낮은 높이, 점프 없이 착지 자세만");
const KNEE_WALL = MOBILITY[0];
const squeeze = (sets: number) => secs("Adductor Ball Squeeze", sets, 10, "무릎 사이 공을 절반 정도 힘으로 누르기", "공");
const calf = (sets: number) => reps("Single Leg Calf Raise", sets, 10, "좌우 각 10회");

export const MAIN = {
  extensive: { label: "Extensive", core: ["A"], items: [BAND_WALK, reps("Single Leg Glute Bridge", 2, 6, "좌우 각 6회"), calf(1),
    // 거리 칸이 없어 메모에 적는다. reps 에 넣으면 15회로 보인다
    { ...reps("A March", 2, 0, "15m 걷기, 무릎을 들어 올리며"), reps: null }] },
  intensive: { label: "Intensive", core: ["B"], items: [squeeze(3), LONG_BRIDGE, reps("Single Leg Balance Reach", 1, 5, "좌우 각 5회"), SNAP_DOWN] },
  gym: { label: "웨이트", core: ["C"], items: [reps("Bodyweight Squat", 1, 8, "천천히"), reps("Dowel Hip Hinge", 1, 8, "막대를 등에 붙이고", "막대"), reps("Bodyweight Split Squat", 1, 5, "좌우 각 5회"), reps("Band Pull Apart", 1, 12, "어깨를 내리고", "밴드")] },
  tt: { label: "Football T&T", core: ["A", "C"], items: [COPENHAGEN, reps("Bodyweight Single Leg RDL", 1, 6, "좌우 각 6회"), reps("Lateral Shuffle to Stop", 1, 3, "좌우 각 3회, 70% 속도")] },
  low: { label: "저강도일", core: ["A", "B", "C"], items: [] },
  friendly: { label: "연습경기", core: [], items: [] },
} as { [k: string]: { label: string; core: Course[]; items: Item[] } };
export const toMain = (v: unknown): string | null => (typeof v === "string" && Object.hasOwn(MAIN, v) ? v : null);

export const PERSONAL = {
  hamstring: { label: "햄스트링", items: [LONG_BRIDGE, reps("Hamstring Walkout", 2, 4, "발을 조금씩 멀리 옮겼다가 돌아오기")] },
  adductor: { label: "내전근", items: [squeeze(4), COPENHAGEN] },
  hip_outer: { label: "고관절 바깥", items: [BAND_WALK, reps("Clamshell", 2, 10, "좌우 각 10회", "미니밴드")] },
  ankle_calf: { label: "발목·종아리", items: [KNEE_WALL, calf(2), secs("Single Leg Balance", 2, 20, "좌우 각 20초")] },
  landing: { label: "착지", items: [SNAP_DOWN, reps("Low Single Leg Landing", 1, 3, "좌우 각 3회, 낮은 높이")] },
  none: { label: "가동성", items: [reps("Half Kneeling Hip Flexor Rock", 1, 8, "좌우 각 8회, 멈추지 않고"), reps("Adductor Rockback", 1, 8, "좌우 각 8회")] },
} as { [k: string]: { label: string; items: Item[] } };

const RECOVERY = [
  secs("Foam Roll Quads", 1, 60, "좌우 각 60초, 천천히", "폼롤러"),
  secs("Foam Roll Glutes", 1, 60, "좌우 각 60초, 천천히", "폼롤러"),
  secs("Foam Roll Calves", 1, 60, "좌우 각 60초, 천천히", "폼롤러"),
  reps("90/90 Hip Switch", 1, 6, "좌우 각 6회, 가볍게"),
  reps("Quadruped Thoracic Rotation", 1, 6, "좌우 각 6회, 가볍게"),
  secs("Diaphragmatic Breathing", 1, 180, "누워서 길게 내쉬기"),
];

/** 처방 제목에 코스를 적어 두고 다음 T&T 날에 읽는다 */
const TT_TITLE = /Football T&T.*코어 ([AC])/;
export const isTtTitle = (t: unknown) => TT_TITLE.test(String(t ?? ""));
/** 지난 T&T 날과 다른 코스. 같은 날에 만든 처방이 있으면 그 코스를 써서 팀 전체가 같아지게 한다 */
export function ttCourse(day: string, past: { title: string; from_date: string }[]): Course {
  const last = past.filter((p) => isTtTitle(p.title) && p.from_date <= day).sort((a, b) => b.from_date.localeCompare(a.from_date))[0];
  if (!last) return "A";
  const c = last.title.match(TT_TITLE)![1] as Course;
  return last.from_date === day ? c : c === "A" ? "C" : "A";
}

/** 공통 루틴에 이미 있는 운동은 개인 쪽에서 뺀다 */
export function personalItems(focus: string[], common: Item[]): Item[] {
  const used = new Set(common.map((i) => i.name)), out: Item[] = [];
  for (const it of focus.flatMap((f) => PERSONAL[f]?.items ?? [])) if (!used.has(it.name)) { used.add(it.name); out.push(it); }
  return out;
}

export interface Plan {
  kind: "routine" | "recovery" | "skip"; title: string; note: string; items: Item[]; basis: string[];
  hold: string | null; // 값이 있으면 자동 저장하지 않는다
}
export interface PlanInput {
  day: string; ahead?: boolean; main: string; timing: Timing; doubleDay: boolean; past: { title: string; from_date: string }[];
  gpsRows: any[]; rows: any[]; matches: { match_date: string }[];
  injury: Injury | null; // null = 읽지 못함
}

export function preseasonPlan(x: PlanInput): Plan {
  const m = MAIN[x.main], basis: string[] = [], eve = x.ahead ? "전날" : "어제";
  if (x.main === "friendly") return { kind: "skip", title: "", note: "", items: [], basis: ["연습경기 날입니다. 보강 없이 평소 워밍업만 하세요."], hold: null };
  const reported = x.rows.find((r) => r.date === x.day)?.injury_reported === true;
  const hold = inRehab(x.injury) ? `부상 재활 중(${(x.injury!.areas ?? []).join(", ")}, ${STAGE_KR[x.injury!.stage!]} 단계). 의무팀 계획이 우선`
    : x.injury?.open ? `통증·부상 신고 중(${(x.injury.areas ?? []).join(", ") || "부위 미입력"})`
    : !x.injury ? (reported ? "오늘 통증 신고" : "부상 상태를 읽지 못함") : null;
  if (hold) basis.push(`⚠ 통증 부위 확인 먼저: ${hold}. 그 부위 운동을 빼고 저장해 주세요.`);

  if (x.ahead) basis.push("미리 만든 처방입니다. 당일 컨디션과 통증을 확인해 주세요.");
  const ym = matchYesterday({ today: x.day, gpsRows: x.gpsRows, rows: x.rows, matches: x.matches });
  const why = x.timing === "after" ? "동계훈련의 훈련 후 보강은 회복만 합니다."
    : ym.played && ym.min != null && ym.min >= 60 ? `${eve} 경기에 ${Math.round(ym.min)}분 뛰어 회복으로 바꿨습니다.` : null;
  if (why) return { kind: "recovery", title: "동계 회복 · 이완", note: "10~15분. 힘을 빼고 천천히 하세요.", items: RECOVERY, basis: [...basis, `→ ${why}`], hold };
  if (ym.played && ym.min == null) basis.push(`⚠ ${eve} 출전 시간을 확인해 주세요. 60분 이상 뛰었다면 회복으로 바꿔 주세요.`);

  const course = x.main === "tt" ? [ttCourse(x.day, x.past)] : m.core;
  const core = course.flatMap((c) => CORE[c]);
  const items = [...MOBILITY, ...(x.main === "low" ? core.map((i) => ({ ...once(i), notes: i.notes.replace(new RegExp(`(, )?${ALT}`), "") })) : core), ...m.items];
  basis.push(`공통 루틴(${m.label}): 가동성 → 코어 ${course.join("·")}${m.items.length ? " → 활성화" : ""}. 모든 선수가 같습니다.`);
  if (x.doubleDay) basis.push("하루 두 번 훈련: 첫 훈련 전에만 하세요. 두 번째 훈련 전에는 활성화 2개, 5분만 합니다.");
  return {
    kind: "routine", title: `동계 훈련 전 루틴 · ${m.label} (코어 ${course.join("·")})`,
    note: `약 18분. 끝났을 때 힘든 정도가 10점 중 3~4 이하여야 합니다.${x.doubleDay ? " 첫 훈련 전에만 하세요. 두 번째 훈련 전에는 활성화 2개, 5분만 합니다." : ""}`,
    items, basis, hold,
  };
}

// ───── 개인 보완: AI 는 항목 이름만 고른다. 운동과 양은 위 표에서 가져온다 ─────
export const PICK_SYSTEM = `너는 축구 피지컬 코치를 돕는다. 동계훈련의 훈련 전 루틴에 더할 개인 보완 항목을 고른다.
고를 수 있는 항목: hamstring(햄스트링), adductor(내전근), hip_outer(고관절 바깥), ankle_calf(발목·종아리), landing(착지), none(뚜렷한 약점 없음 → 가동성).
규칙:
- 코치 요청이 항목을 가리키면 그것을 우선한다.
- 없으면 최근 테스트에서 약점이 가장 뚜렷한 항목을 고른다. 좌우 차이는 "약한 쪽 반영 가능" 이라고 적힌 것만 근거로 쓴다. 근거가 뚜렷하지 않으면 none.
- 통증이나 재활 부위는 고르지 않는다. 운동 이름이나 양은 쓰지 않는다.
- reason 은 근거로 쓴 값을 넣어 한국어 존댓말 한두 문장. 자료에 없는 값을 만들지 않고, 연구나 논문을 언급하지 않는다.
JSON 하나만 응답: {"focus":["hamstring"],"reason":"..."}`;

export const maxFocus = (main: string) => (main === "low" ? 2 : 1);
/** 형식이 틀리거나 표에 없는 항목이면 null */
export function parsePick(text: string, max: number): { focus: string[]; reason: string } | null {
  try {
    const o = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? "");
    let focus = [...new Set((Array.isArray(o.focus) ? o.focus : []).filter((f: unknown) => typeof f === "string" && Object.hasOwn(PERSONAL, f)))] as string[];
    if (focus.length > 1) focus = focus.filter((f) => f !== "none");
    return focus.length ? { focus: focus.slice(0, max), reason: String(o.reason ?? "").slice(0, 400) } : null;
  } catch { return null; }
}
