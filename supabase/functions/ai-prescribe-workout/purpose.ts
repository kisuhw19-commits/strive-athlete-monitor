// 처방을 목적 / 오늘의 양 / 연구 근거 / 확실하지 않은 점으로 나눈다 (명세 §6.7).
// 목적은 코치 요청으로 정하고, 그날 상태는 양만 바꾼다. 미룬 목적은 다음 처방 때 알린다.
// 시험: bun test supabase/functions/tests/ai-rx-purpose.test.ts
// deno-lint-ignore-file no-explicit-any
import { inRehab, type Injury, type LoadResult, type Timing } from "./context.ts";
import { evidenceOf } from "./evidence.ts";
import type { Sign } from "./history.ts";

export const PURPOSE: Record<string, string> = {
  hamstring: "햄스트링 강화", adductor: "내전근 강화", hip: "고관절·둔근", calf_ankle: "종아리·발목", strength: "최대 근력", power: "파워·점프",
  speed: "가속·스피드", landing: "착지·한 발 안정", core: "코어", upper: "상체", mobility: "가동성", recovery: "회복·이완", general: "전신 보강",
};
const LEG = new Set(["hamstring", "strength", "power", "speed", "landing"]); // 하체 고강도를 빼면 제대로 할 수 없는 목적
export const purposeKey = (v: unknown) => (typeof v === "string" && Object.hasOwn(PURPOSE, v) ? v : "general");

/** 오늘 하지 못해 미룬 목적인가 */
export const deferred = (key: string, mode: LoadResult["mode"]) => (mode === "recovery" ? !["recovery", "mobility"].includes(key) : mode === "lower" && LEG.has(key));

// 코치 메모에 남기는 표시. 다음 처방이 다시 읽으므로 형식을 바꾸면 lastDeferred 도 고친다
const TAG = /^\[목적\] (.+?)( · 미룸)?$/m;
/** 지난 처방에서 미룬 뒤 아직 하지 않은 목적 */
export function lastDeferred(rows: any[], day: string): { date: string; label: string }[] {
  const open = new Map<string, string>();
  for (const r of rows.filter((r) => r.status !== "cancelled" && r.from_date < day).sort((a, b) => a.from_date.localeCompare(b.from_date))) {
    const m = String(r.description ?? "").match(TAG);
    if (!m) continue;
    if (m[2]) { if (!open.has(m[1])) open.set(m[1], r.from_date); } else open.delete(m[1]);
  }
  return [...open].map(([label, date]) => ({ label, date }));
}

// 테스트는 자주 하지 않는다(2026-12-26 소유자). 한 번의 결과로도 판단하되, 오래된 값으로 한쪽만 계속 더 시키지 않는다
const ASYM = 10, ASYM_ONCE = 15; // %. 15 이상이면 한 번으로, 10~15 는 지난 측정도 같은 쪽일 때 ★
export const TEST_OLD = 56; // 일. 넘으면 지금과 다를 수 있다고 알린다 ★
export const ageOf = (date: unknown, today: string) => { const n = Math.round((Date.parse(today) - Date.parse(String(date ?? ""))) / 864e5); return Number.isFinite(n) ? n : null; };
/** 좌우 힘 차이를 처방에 써도 되는지. history 는 최근 것부터 */
export function asymNote(history: any[], today: string): string {
  const of = (h: any) => {
    const l = Number(h?.raw_data?.left_n), r = Number(h?.raw_data?.right_n);
    return l > 0 && r > 0 ? { pct: (Math.abs(l - r) / Math.max(l, r)) * 100, weak: l < r ? "왼쪽" : "오른쪽" } : null;
  };
  const now = of(history?.[0]), before = of(history?.[1]), age = ageOf(history?.[0]?.date, today);
  if (!now) return "";
  const p = `${now.pct.toFixed(0)}%`;
  if (now.pct < ASYM) return `좌우 차이 ${p}, 작음 → 좌우를 같게`;
  if (age == null || age > TEST_OLD) return `${now.weak}이 ${p} 약했지만 오래된 측정 → 참고만, 좌우를 같게`;
  if (now.pct >= ASYM_ONCE) return `${now.weak}이 ${p} 약함 → 약한 쪽 반영 가능`;
  return before && before.pct >= ASYM && before.weak === now.weak ? `${now.weak}이 지난 측정에 이어 ${p} 약함 → 약한 쪽 반영 가능` : `${now.weak}이 ${p} 약하지만 차이가 크지 않음 → 참고만, 좌우를 같게`;
}

const HARD_ECC = /nordic|jump|\bhops?\b|bound|landing|drop|snap ?down|decel|shuffle|cutting/i;
export const EASE_SETS = 2; // 피로가 조금 생겼을 수 있는 날의 이심성·착지·급감속 종목당 최대 세트 ★
export const overSets = (items: any[]) => (items ?? []).filter((i) => HARD_ECC.test(String(i?.name ?? "")) && Number(i.sets) > EASE_SETS).map((i) => `${i.name}(${i.sets}세트)`);

export interface Section { label: string; text: string; links?: { text: string; doi: string }[] }
export interface PlanInput {
  purpose: string; ask: string; mode: LoadResult["mode"]; sign: Sign; multi: boolean; md: string | null; timing: Timing; injury: Injury | null;
  acts: string[]; testAge: number | null; items: any[]; waiting: { date: string; label: string }[];
  late?: string | null; // 통증이나 경기 전날이라 목적을 미룬 이유 (_shared/rx-areas.ts)
}
export function sections(x: PlanInput): Section[] {
  const put = !x.multi && (deferred(x.purpose, x.mode) || !!x.late), name = PURPOSE[x.purpose];
  const near = ["MD-2", "MD-1", "MD(경기 당일)"].includes(x.md ?? ""); // ruleLines 의 경기 2일 전 제한과 같은 날
  const ev = evidenceOf(x.items, [...(["maybe", "worn"].includes(x.sign ?? "") && !x.multi && x.mode !== "recovery" ? ["decel" as const] : []), ...(!x.multi && x.mode !== "recovery" && (near || (x.md === "MD-3" && x.mode === "lower")) ? ["beforeMatch" as const] : [])]);
  const why = [
    x.injury?.open || inRehab(x.injury) ? `통증·부상 부위(${(x.injury!.areas ?? []).join(", ") || "부위 미입력"})에는 부담을 주지 않도록 했습니다. 부위 확인이 먼저입니다.` : "",
    ...x.acts.filter((a) => a.startsWith("→") && !a.includes("넘지 않았습니다")).map((a) => a.slice(1).trim()),
    near && x.mode !== "recovery" ? "경기가 가까워 고중량, 강한 이심성, 새 운동을 빼도록 했습니다." : "",
    x.mode === "recovery" ? "" : x.timing === "before" ? "훈련 전이라 10~15분, 지치지 않는 양으로 하도록 했습니다." : x.timing === "after" ? "훈련 뒤라 점프와 최대 노력 운동을 빼도록 했습니다." : "",
  ].filter(Boolean);
  const waiting = x.waiting.filter((w) => w.label !== name).map((w) => `${w.label}(${w.date.slice(5).replace("-", "/")})`);
  return [
    { label: "목적", text: [`${name}${x.ask ? ` — 코치 요청 "${x.ask.length > 40 ? `${x.ask.slice(0, 40)}…` : x.ask}"` : ""}`,
      put ? (x.late && x.mode !== "recovery" ? `${x.late} 다음으로 미뤘습니다. 할 수 있는 부분만 넣었습니다.` : x.mode === "recovery" ? "오늘은 회복이 먼저라 다음으로 미뤘습니다." : "오늘은 하체 고강도를 빼서 다음으로 미뤘습니다. 할 수 있는 부분만 넣었습니다.") : "",
      waiting.length ? `지난번에 미룬 목적이 남아 있습니다: ${waiting.join(", ")}` : ""].filter(Boolean).join("\n") },
    { label: "오늘의 양", text: x.multi ? "기간 처방이라 날마다의 상태는 반영하지 못했습니다. 그날 상태를 보고 조절해 주세요." : why.length ? why.join("\n") : "조절할 이유가 없어 요청한 대로 처방했습니다." },
    evidenceSection(ev),
    { label: "확실하지 않은 점", text: ["이 선수에게 맞는 세트와 횟수는 연구로 정해진 값이 아닙니다.",
      x.testAge == null ? "테스트 기록이 없어 코치 요청만으로 목적을 정했습니다." : x.testAge > TEST_OLD ? `가장 최근 테스트가 ${x.testAge}일 전이라 지금 상태와 다를 수 있습니다.` : "",
      ["maybe", "worn"].includes(x.sign ?? "") && !x.multi ? "감속 80% 기준은 연구로 확인된 값이 아닙니다." : "",
      why.some((w) => w.includes("회복·이완") || w.includes("훈련량")) ? "훈련량 기준선은 우리 팀 기준입니다." : ""].filter(Boolean).join("\n") },
  ];
}
export function evidenceSection(ev: ReturnType<typeof evidenceOf>): Section {
  return {
    label: "연구 근거", text: ev.none.length ? `연결된 연구 없음, 코치 판단: ${ev.none.join(", ")}` : "",
    links: ev.cards.map((c) => ({ text: `${c.names.join(", ")} — ${c.grade}. ${c.text}`, doi: c.doi })),
  };
}

/** 코치 메모로 남길 글. 선수 앱에는 나가지 않는다 */
export function memoOf(list: Section[], put: boolean): string {
  const one = (s: Section) => {
    if (s.label === "목적") return `[목적] ${s.text.split("\n")[0].split(" — ")[0]}${put ? " · 미룸" : ""}`;
    if (s.label === "연구 근거") {
      const l = (s.links ?? []).map((k) => `${k.text} doi.org/${k.doi}`);
      return [l.length || s.text ? "[연구 근거]" : "", ...l.map((t) => `- ${t}`), s.text ? `- ${s.text}` : ""].filter(Boolean).join("\n");
    }
    return `[${s.label}] ${s.text.replace(/\n/g, " ")}`;
  };
  return list.map(one).filter(Boolean).join("\n");
}
