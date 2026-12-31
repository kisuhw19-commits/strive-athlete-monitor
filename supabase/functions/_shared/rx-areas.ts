// 운동마다 부담이 가는 부위와, 그날 할 수 있는 운동을 고르는 규칙 (명세 §6.8).
// AI 가 고른 운동을 코치에게 보내기 전에 여기서 다시 확인한다. 표를 고칠 때: 명세 §6.8 → qa/fixtures/rx-areas.yaml → 여기
// 시험: bun test supabase/functions/tests/rx-areas.test.ts
// deno-lint-ignore-file no-explicit-any

export const AREA = { ham: "햄스트링", quad: "허벅지 앞", groin: "사타구니", glute: "엉덩이", knee: "무릎", calf: "종아리", ankle: "발목", foot: "발", back: "허리", shoulder: "어깨", arm: "팔·손" } as const;
export type Area = keyof typeof AREA;
type Load = "heavy" | "jump" | "eccentric" | null; // 고중량 / 점프·전력질주 / 강한 이심성
export type Kind = "strength" | "boost" | "act" | "rest"; // 근력 / 보강 / 액티베이션(경기 전날·당일) / 회복
export interface Exercise { en: string; ko: string; areas: Area[]; load: Load; kinds: Kind[]; group: string; sets: number; reps: number | null; secs: number | null; also: string[] }

const list: Exercise[] = [];
const add = (group: string, en: string, ko: string, areas: string, kinds: string, dose: string, load: Load = null, also: string[] = []) => {
  const [, sets, n, unit] = dose.match(/^(\d+)x(\d+)(s?)$/)!;
  list.push({ en, ko, areas: areas.split(" ").filter(Boolean) as Area[], load, kinds: kinds.split(" ") as Kind[], group, sets: +sets, reps: unit ? null : +n, secs: unit ? +n : null, also });
};
// 하체 근력
add("하체", "Trap Bar Deadlift", "트랩바 데드리프트", "ham glute back knee quad ankle foot arm", "strength", "3x5", "heavy");
add("하체", "Romanian Deadlift", "루마니안 데드리프트", "ham glute back foot arm", "strength", "3x8", "heavy", ["Dumbbell RDL", "Barbell RDL", "RDL"]);
add("하체", "Hip Thrust", "힙 쓰러스트", "ham glute back", "strength", "3x8", "heavy", ["Barbell Hip Thrust"]);
add("하체", "Goblet Squat", "고블릿 스쿼트", "ham quad groin glute knee ankle back foot arm", "strength", "3x8", "heavy");
add("하체", "Back Squat", "백 스쿼트", "ham quad groin glute knee ankle back foot shoulder arm", "strength", "3x5", "heavy", ["Front Squat", "Barbell Squat"]);
add("하체", "Bulgarian Split Squat", "불가리안 스플릿 스쿼트", "ham quad groin glute knee ankle foot back arm", "strength", "3x8", "heavy", ["Rear Foot Elevated Split Squat", "RFESS"]);
add("하체", "Single Leg RDL", "한 발 루마니안 데드리프트", "ham glute back ankle foot arm", "strength", "3x8", "heavy", ["Single Leg Romanian Deadlift"]);
add("하체", "Step Up", "스텝업", "ham quad glute knee ankle foot arm", "strength", "3x8", "heavy");
add("하체", "Bodyweight Squat", "맨몸 스쿼트", "ham quad groin glute knee ankle back foot", "strength", "2x10", null, ["Air Squat"]);
add("하체", "Bodyweight Split Squat", "맨몸 스플릿 스쿼트", "ham quad groin glute knee ankle foot", "strength", "2x8");
// 점프·스피드
add("점프", "Box Jump", "박스 점프", "knee calf ankle foot ham quad glute groin back", "strength", "3x3", "jump");
add("점프", "Lateral Bound", "옆으로 점프", "knee groin ankle foot ham quad glute calf back", "strength", "3x3", "jump", ["Skater Jump"]);
add("점프", "Snap Down", "스냅다운 착지", "ham quad groin glute knee calf ankle foot back", "boost", "2x3", "jump");
add("스피드", "20m Sprint", "20m 스프린트", "ham calf foot quad groin glute knee ankle back", "strength", "3x1", "jump");
// 상체
add("상체", "Bench Press", "벤치프레스", "shoulder arm", "strength", "3x8", "heavy", ["Dumbbell Bench Press"]);
add("상체", "Push Up", "푸시업", "shoulder arm foot ankle back", "strength boost", "2x10");
add("상체", "Knee Push Up", "무릎 대고 푸시업", "shoulder arm knee back", "boost", "2x10");
add("상체", "Pull Up", "풀업", "shoulder arm", "strength boost", "3x5", null, ["Chin Up"]);
add("상체", "Lat Pulldown", "랫 풀다운", "shoulder arm", "strength boost", "3x10");
add("상체", "Seated Band Row", "앉아서 밴드 로우", "shoulder arm", "boost", "2x12", null, ["Band Row"]);
add("상체", "Band Pull Apart", "밴드 풀어파트", "shoulder arm", "boost", "2x12");
add("상체", "Seated Scapular Squeeze", "앉아서 어깨 뒤로 모으기", "shoulder", "boost act", "2x10");
// 코어
add("코어", "Dead Bug", "데드버그", "groin", "boost act", "2x8");
add("코어", "Heel Taps", "누워서 뒤꿈치 번갈아 대기", "", "boost act", "2x8", null, ["Supine Heel Taps", "Toe Taps"]);
add("코어", "Bird Dog", "버드독", "knee shoulder arm back", "boost act", "2x6");
add("코어", "Band Pallof Press", "밴드 팔로프 프레스", "shoulder arm", "boost", "2x10", null, ["Pallof Press"]);
add("코어", "Front Plank", "플랭크", "shoulder foot ankle back arm", "boost", "2x30s", null, ["Plank", "Forearm Plank"]);
add("코어", "Side Plank", "사이드 플랭크", "shoulder foot ankle back arm", "boost", "2x20s");
add("코어", "Bear Hold", "베어 홀드", "shoulder arm knee foot back quad", "boost", "2x20s", null, ["Bear Plank"]);
// 부상 예방
add("부상 예방", "Nordic Hamstring Curl", "Nordic", "ham knee calf", "boost", "2x4", "eccentric", ["Nordic Curl", "Nordic"]);
add("부상 예방", "Hamstring Walkout", "햄스트링 워크아웃", "ham glute back", "boost", "2x4");
add("부상 예방", "Long Lever Glute Bridge Hold", "다리를 멀리 둔 브리지 버티기", "ham glute back", "boost act", "2x20s");
add("부상 예방", "Short Lever Copenhagen Plank", "코펜하겐 짧게", "groin knee shoulder arm", "boost", "2x15s", null, ["Copenhagen Plank", "Copenhagen Adduction"]);
add("부상 예방", "Adductor Ball Squeeze", "무릎 사이 공 누르기", "groin", "boost act", "2x10s");
add("부상 예방", "Calf Raise", "카프 레이즈", "calf ankle foot", "boost", "2x10", null, ["Single Leg Calf Raise", "Standing Calf Raise"]);
add("부상 예방", "Glute Bridge", "두 발 글루트 브리지", "ham glute back", "boost act", "2x10");
add("부상 예방", "Single Leg Glute Bridge", "한 발 글루트 브리지", "ham glute back", "boost act", "2x6");
add("부상 예방", "Clamshell", "클램셸", "glute", "boost act", "2x10", null, ["Clam Shell"]);
add("부상 예방", "Side Lying Hip Abduction", "옆으로 누워 다리 들기", "glute", "boost act", "2x10");
add("부상 예방", "Lateral Band Walk", "밴드 옆으로 걷기", "glute knee groin ankle foot", "boost act", "2x10", null, ["Monster Walk", "Band Monster Walk"]);
add("부상 예방", "Seated Band Knee Extension", "앉아서 무릎 펴기(밴드)", "quad knee", "boost", "2x10");
add("부상 예방", "Single Leg Balance", "한 발 서기", "ankle foot calf knee", "boost act", "2x20s");
add("부상 예방", "A March", "A 마치", "quad calf foot groin ankle glute knee", "act", "2x10");
// 가동성
add("가동성", "Knee to Wall Ankle Mobilization", "벽 앞 무릎 밀기", "calf ankle foot knee", "act", "1x8");
add("가동성", "90/90 Hip Switch", "90/90 고관절 전환", "groin glute knee back", "act rest", "1x6", null, ["90/90 Hip"]);
add("가동성", "World's Greatest Stretch", "런지 자세 몸통 돌리기", "quad groin knee back ankle foot glute ham", "act", "1x4", null, ["Lunge with Thoracic Rotation"]);
add("가동성", "Quadruped Thoracic Rotation", "네발 자세 흉추 회전", "shoulder knee arm back", "act rest", "1x6");
add("가동성", "Seated Trunk Rotation", "앉아서 몸통 돌리기", "back", "act rest", "1x8", null, ["Seated Thoracic Rotation"]);
// 회복
add("유산소", "Easy Stationary Bike", "가벼운 자전거", "ham quad knee calf ankle foot glute groin", "rest act", "1x600s", null, ["Stationary Bike", "Easy Cycling", "Light Cycling"]);
add("폼롤러", "Foam Roll Quads", "폼롤러 허벅지 앞", "quad shoulder arm knee", "rest", "1x60s");
add("폼롤러", "Foam Roll Calves", "폼롤러 종아리", "calf ankle arm", "rest", "1x60s");
add("폼롤러", "Foam Roll Glutes", "폼롤러 엉덩이", "glute back arm", "rest", "1x60s");
add("스트레칭", "Half Kneeling Hip Flexor Stretch", "고관절 앞 스트레칭", "quad knee groin back", "rest", "2x30s", null, ["Hip Flexor Stretch", "Kneeling Hip Flexor Stretch"]);
add("스트레칭", "Hamstring Stretch", "햄스트링 스트레칭", "ham back", "rest", "2x30s", null, ["Hamstring Static Stretch", "Supine Hamstring Stretch"]);
add("스트레칭", "Calf Stretch", "종아리 스트레칭", "calf ankle foot", "rest", "2x30s", null, ["Standing Calf Stretch"]);
add("요가", "Cat Cow", "고양이-소 자세", "back knee arm", "rest", "1x8");
add("요가", "Child's Pose", "아기 자세", "knee ankle back glute quad", "rest", "1x60s");
add("요가", "Downward Dog", "다운독 자세", "ham calf shoulder foot ankle arm back", "rest", "1x30s");
add("호흡", "Diaphragmatic Breathing", "누워서 복식 호흡", "", "rest act", "1x180s", null, ["Supine Diaphragmatic Breathing", "90/90 Breathing"]);
export const EXERCISES: readonly Exercise[] = list;

// 띄어쓰기·대소문자·기호·복수형이 달라도 같은 운동으로 본다 ("박스점프", "box jumps")
const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/\([^)]*\)/g, "").replace(/[^a-z0-9가-힣/]/g, "").replace(/(?<=[a-z]{3})s$/, "");
const BY = new Map(list.flatMap((e) => [e.en, e.ko, ...e.also].map((n) => [norm(n), e] as const)));
export const findExercise = (name: unknown): Exercise | null => BY.get(norm(name)) ?? null;

const CODE: Record<string, Area> = { ...Object.fromEntries(Object.entries(AREA).map(([k, v]) => [v, k as Area])), "허벅지 뒤": "ham", 팔: "arm", 손: "arm" };
const UPPER: Area[] = ["shoulder", "arm"];

export interface Pain { areas: Area[]; names: string[]; hold: string | null; rehab: boolean }
/**
 * 빼야 할 부위. hold 가 있으면 자동으로 처방하지 않는다 (부위를 모르거나, 아프다고 볼 수 있는지 읽지 못한 경우).
 * status: get_injury_status 결과(null = 읽지 못함), today: 오늘 선수 기록. "괜찮다"고 확인한 뒤에도 신고한 당일은 뺀다
 */
export function painOf(status: any, today: any): Pain {
  if (!status) return { areas: [], names: [], hold: "통증·부상 상태를 읽지 못했습니다", rehab: false };
  const rehab = status.kind === "injury" && !!status.stage && status.stage !== "full", watch = !status.open && status.kind === "watch";
  const str = (v: unknown) => (Array.isArray(v) ? v.filter((a): a is string => typeof a === "string" && !!a.trim() && a !== "없음").map((a) => a.trim()) : []);
  const now = status.open || watch ? str(status.areas) : [], own = today?.injury_reported === true ? str(today.pain) : [];
  const names = [...new Set([...now, ...own])], known = names.filter((n) => CODE[n]), odd = names.filter((n) => !CODE[n]);
  // 지켜보기로 정한 부위와 오늘 이미 확인을 마친 신고는 코치가 본 것이므로 모르는 부위여도 막지 않는다
  const hold = !status.open ? null : !now.length ? "부위 미입력" : now.some((n) => !CODE[n]) ? `${now.filter((n) => !CODE[n]).join("·")} 통증` : null;
  return { areas: [...new Set(known.map((n) => CODE[n]))], names: [...known, ...odd], hold, rehab };
}

/** 아픈 부위에 부담이 가는 운동인가. 하체나 허리가 아프면 어깨·팔만 쓰는 운동을 뺀 고강도도 뺀다 */
export function hurts(e: Exercise, areas: Area[]): boolean {
  if (e.areas.some((a) => areas.includes(a))) return true;
  return !!e.load && !e.areas.every((a) => UPPER.includes(a)) && areas.some((a) => !UPPER.includes(a));
}

export interface Day { pain: Pain; mode: "recovery" | "lower" | "normal"; md: string | null; multi: boolean; before: boolean }
/** 그날 정해진 종류만 받는 날: 회복하는 날, 경기 전날·당일(액티베이션까지만) */
export const dayKind = (d: Day): Kind | null => (d.multi ? null : d.mode === "recovery" ? "rest" : d.md === "MD-1" || d.md === "MD(경기 당일)" ? "act" : null);
/** 목록에 있는 운동만 받는가 */
export const strict = (d: Day) => d.pain.areas.length > 0 || dayKind(d) != null;
/** 이 운동을 넣을 수 없는 이유. 넣을 수 있으면 null */
export function whyNot(e: Exercise | null, d: Day): string | null {
  const kind = dayKind(d);
  if (!e) return strict(d) ? "부위 정보가 없는 운동" : null;
  if (hurts(e, d.pain.areas)) return `아픈 부위(${d.pain.names.join("·")})에 부담`;
  if (kind === "rest" && !e.kinds.includes("rest")) return "회복하는 날";
  if (kind === "act" && !e.kinds.includes("act")) return "경기 전날·당일은 액티베이션까지만";
  if (d.multi || !strict(d)) return null; // 평소 상태의 고강도 확인은 conflicts() 가 알림으로 한다
  if (e.load && !e.areas.every((a) => UPPER.includes(a)) && (d.mode === "lower" || d.md === "MD-2" || d.before)) return "오늘은 하체 고강도 제외";
  return null;
}
export const allowed = (d: Day) => EXERCISES.filter((e) => !whyNot(e, d));

/** 아픈 부위가 있을 때 선수 앱에 함께 가는 말. 저장 전에 코치가 고칠 수 있다 (2026-12-31 소유자) */
export const playerNote = (d: Day) => d.pain.areas.length ? "해 보다가 아프면 바로 멈추고 코치에게 알려 주세요. 다른 운동으로 바꿔 드릴게요." : null;

/** AI 에게 줄 조건. 고를 수 있는 운동 이름을 그대로 준다 */
export function areaRules(d: Day): string[] {
  if (!strict(d)) return [];
  const kind = dayKind(d), names = allowed(d).map((e) => e.en);
  return [
    ...(d.pain.areas.length ? [`- 아픈 부위: ${d.pain.names.join(", ")}. 이 부위에 부담이 가는 운동은 이미 뺐다.${d.pain.rehab ? " 재활 운동은 처방하지 않는다. 의무팀 계획이 먼저다." : ""}`] : []),
    ...(kind === "act" ? ["- 경기 전날·당일이라 몸을 깨우는 액티베이션까지만 한다. 끝났을 때 힘든 정도가 10점 중 3~4를 넘지 않게 한다."] : []),
    `- **오늘은 아래 목록의 운동만 쓴다.** name 에 목록의 영어 이름을 그대로 적는다. 목록에 없는 운동은 서버가 지운다: ${names.join(", ")}`,
  ];
}

const NEED: Record<string, Area[]> = { hamstring: ["ham"], adductor: ["groin"], hip: ["glute"], calf_ankle: ["calf", "ankle", "foot"], upper: ["shoulder", "arm"], strength: ["ham", "quad", "groin", "glute", "knee", "calf", "ankle", "foot", "back"] };
for (const k of ["power", "speed", "landing"]) NEED[k] = NEED.strength;
/** 요청한 목적을 오늘 할 수 없어 다음으로 미루는 이유. 없으면 null. purpose 는 purpose.ts 의 PURPOSE */
export function postponed(purpose: string, d: Day): string | null {
  if (!d.multi && NEED[purpose]?.some((a) => d.pain.areas.includes(a))) return `${d.pain.names.join("·")} 통증이 있어`;
  return dayKind(d) === "act" && !["core", "mobility", "recovery", "general", "hip"].includes(purpose) ? "경기 전날·당일은 액티베이션까지만 해서" : null;
}

const FILL: Record<string, string[]> = { rest: ["유산소", "폼롤러", "스트레칭", "요가", "호흡", "가동성"], act: ["가동성", "부상 예방", "코어", "가동성", "호흡"], boost: ["코어", "상체", "부상 예방", "코어", "상체"] };
/** 남은 운동이 적을 때 규칙으로 채운다 */
export function fill(d: Day, have: string[], upTo = 4): any[] {
  const kind = dayKind(d) ?? "boost", pool = allowed(d).filter((e) => e.kinds.includes(kind) && (!e.load || kind !== "boost")), used = new Set(have.map(norm)), out: any[] = [];
  for (const g of FILL[kind]) {
    if (have.length + out.length >= upTo) break;
    const e = pool.find((x) => x.group === g && !used.has(norm(x.en)));
    if (!e) continue;
    used.add(norm(e.en));
    out.push({ name: e.en, sets: e.sets, reps: e.reps, duration_s: e.secs, sides: "both", load_type: "bodyweight", intensity: "가볍게", notes: `${e.ko} (규칙으로 채운 운동)` });
  }
  return out;
}

/** AI 가 고른 운동을 확인한다. 넣을 수 없는 것은 빼고 이유를 남긴다. 이름이 없거나 형식이 깨진 항목도 버린다 */
export function screen(items: unknown, d: Day): { items: any[]; cut: string[]; filled: number } {
  const cut: string[] = [], keep: any[] = [];
  for (const i of Array.isArray(items) ? items : []) {
    const name = typeof (i as any)?.name === "string" ? (i as any).name.trim() : "";
    if (!name) continue;
    const e = findExercise(name), why = whyNot(e, d);
    if (why) { cut.push(`${e ? e.ko : name}: ${why}`); continue; }
    // 제한이 있는 날에는 세트도 상한을 둔다
    keep.push(strict(d) && Number((i as any).sets) > 4 ? { ...(i as any), sets: 4 } : i);
  }
  const more = strict(d) && keep.length < 2 ? fill(d, keep.map((i) => i.name)) : [];
  return { items: [...keep, ...more], cut, filled: more.length };
}
