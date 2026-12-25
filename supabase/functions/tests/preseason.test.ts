import { describe, expect, it } from "bun:test";
import { isTtTitle, MAIN, parsePick, PERSONAL, personalItems, preseasonPlan, ttCourse } from "../ai-prescribe-workout/preseason.ts";

const fx: any = Bun.YAML.parse(await Bun.file(new URL("../../../qa/fixtures/preseason-routine.yaml", import.meta.url)).text());
const T = "2030-01-15", Y = "2030-01-14";
const show = (i: any) => `${i.name} ${i.sets}${i.reps ? `x${i.reps}` : i.duration_s ? `x${i.duration_s}s` : ""}`;
const plan = (o: object = {}) => preseasonPlan({ day: T, main: "extensive", timing: "before", doubleDay: false, past: [], gpsRows: [], rows: [], matches: [], injury: { open: false }, ...o } as any);
const match = (min: number) => [{ date: Y, gps_sessions: [{ session_type: "match", duration_min: min, total_distance_m: 9000 }] }];

describe("동계훈련 루틴 (명세 §6.6)", () => {
  for (const [k, want] of Object.entries(fx.routines)) it(`${k} 공통 루틴`, () => expect(plan({ main: k }).items.map(show)).toEqual([...fx.mobility, ...(want as string[])]));
  it("개인 보완 표", () => { for (const [k, want] of Object.entries(fx.personal)) expect(PERSONAL[k].items.map(show)).toEqual(want as string[]); });
  it("거리로 하는 운동은 횟수로 보이지 않고 메모에 적힌다", () => {
    const m = plan().items.find((i) => i.name === "A March")!;
    expect(m).toMatchObject({ reps: null, duration_s: null });
    expect(m.notes).toContain("15m");
  });
  it("3일 뒤 연습경기가 있어도 MD 기준이 나오지 않는다", () => {
    const p = plan({ matches: [{ match_date: "2030-01-18" }] });
    expect(p.kind).toBe("routine");
    expect(JSON.stringify(p)).not.toContain("MD");
  });
  it("훈련 후는 타입·GPS 와 관계없이 회복", () => {
    for (const main of ["extensive", "intensive", "gym", "tt", "low"]) expect(plan({ main, timing: "after", gpsRows: [{ date: T, gps_sessions: [{ total_distance_m: 500 }] }] }).kind).toBe("recovery");
  });
  it("연습경기 당일은 만들지 않고, 어제 60분 이상 뛰었으면 회복", () => {
    expect(plan({ main: "friendly" })).toMatchObject({ kind: "skip", items: [] });
    expect(plan({ gpsRows: match(60) }).kind).toBe("recovery");
    expect(plan({ gpsRows: match(59) }).kind).toBe("routine");
    expect(plan({ matches: [{ match_date: Y }] }).basis.join()).toContain("어제 출전 시간을 확인");
  });
  it("통증 신고 중이거나 부상 상태를 모르면 자동 저장하지 않게 한다. 훈련 후에도 같다", () => {
    expect(plan().hold).toBeNull();
    expect(plan({ injury: { open: true, areas: ["왼쪽 햄스트링"] } }).hold).toContain("왼쪽 햄스트링");
    expect(plan({ injury: null }).hold).not.toBeNull();
    expect(plan({ injury: { open: true, kind: "injury", stage: "indoor_rehab", areas: ["무릎"] } }).hold).toBe("부상 재활 중(무릎, 실내 재활 단계). 의무팀 계획이 우선");
    expect(plan({ injury: { open: false, kind: "watch", areas: ["무릎"] } }).hold).toBeNull();
    expect(plan({ timing: "after", injury: { open: true } }).hold).not.toBeNull();
  });
  it("Football T&T 는 A 와 C 를 번갈아, 같은 날에는 팀이 같은 코스", () => {
    const t = (c: string, d: string) => ({ title: plan({ main: "tt" }).title.replace("코어 A", `코어 ${c}`), from_date: d });
    expect(isTtTitle(plan({ main: "tt" }).title)).toBe(true);
    expect(ttCourse(T, [])).toBe("A");
    expect(ttCourse(T, [t("A", "2030-01-10"), t("C", "2030-01-03")])).toBe("C");
    expect(ttCourse(T, [t("C", "2030-01-10")])).toBe("A");
    expect(ttCourse(T, [t("C", T), t("A", "2030-01-10")])).toBe("C");
    expect(ttCourse(T, [t("C", "2030-01-20")])).toBe("A");
    expect(plan({ main: "tt", past: [t("A", "2030-01-10")] }).items.map((i) => i.name)).toContain("Bear Hold");
  });
  it("공통과 겹치는 운동은 개인 쪽에서 빼고, 어느 조합이든 하나 이상 남는다", () => {
    expect(personalItems(["hip_outer"], plan().items).map((i) => i.name)).toEqual(["Clamshell"]);
    for (const main of Object.keys(MAIN).filter((m) => m !== "friendly")) for (const f of Object.keys(PERSONAL)) expect(personalItems([f], plan({ main }).items).length).toBeGreaterThan(0);
  });
  it("넣지 않기로 한 운동이 없다: 30초 이상 버티기, 중량, 점프, Nordic", () => {
    const all = [...Object.keys(MAIN).flatMap((main) => plan({ main }).items), ...Object.values(PERSONAL).flatMap((p) => p.items)];
    expect(all.filter((i) => (i.duration_s ?? 0) >= 30 || i.load_type !== "bodyweight" || /jump|nordic/i.test(i.name))).toEqual([]);
  });
  it("AI 답은 표에 있는 항목만 받는다", () => {
    expect(parsePick('```json\n{"focus":["adductor"],"reason":"r"}\n```', 1)).toEqual({ focus: ["adductor"], reason: "r" });
    expect(parsePick('{"focus":["landing","adductor","none"]}', 2)!.focus).toEqual(["landing", "adductor"]);
    expect(parsePick('{"focus":["Back Squat"]}', 1)).toBeNull();
    expect(parsePick('{"focus":["toString"]}', 1)).toBeNull();
    expect(parsePick("죄송합니다", 1)).toBeNull();
  });
  it("두 번 훈련하는 날은 첫 훈련 전에만 하라고 선수에게도 알린다", () => expect(plan({ doubleDay: true }).note).toContain("첫 훈련 전에만"));
});
