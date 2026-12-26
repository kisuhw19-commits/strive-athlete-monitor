// 실행: bun test supabase/functions/tests/ai-rx-purpose.test.ts  (값은 모두 지어낸 것이다)
import { describe, expect, it } from "bun:test";
import { CARDS, cardOf, citesResearch, evidenceOf } from "../ai-prescribe-workout/evidence.ts";
import { asymNote, deferred, lastDeferred, memoOf, overSets, PURPOSE, purposeKey, sections } from "../ai-prescribe-workout/purpose.ts";

const it1 = (name: string, load_type = "bodyweight", sets = 2) => ({ name, load_type, sets });
const base = { purpose: "hamstring", ask: "햄스트링 강화", mode: "normal", sign: "usual", multi: false, md: "MD-4", timing: "separate", injury: { open: false }, acts: [], testAge: 10, items: [it1("Nordic Hamstring Curl")], waiting: [] } as any;
const sec = (o: object = {}) => sections({ ...base, ...o });
const of = (label: string, o: object = {}) => sec(o).find((s) => s.label === label)!;

describe("연구 근거 (명세 §6.7)", () => {
  for (const [name, want, load] of [
    ["Nordic Hamstring Curl", "nordic"], ["Reverse Nordic", null], ["Copenhagen Adduction", "copenhagen"], ["Short Lever Copenhagen Plank", "copenhagenHold"], ["Copenhagen Plank", "copenhagenHold"],
    ["Box Jump", "jump"], ["Trap Bar Jump", "jump", "weight"], ["Back Squat", "strength", "weight"], ["Bodyweight Squat", null], ["Side Plank", "core"], ["Dead Bug", "core"], ["Band Pallof Press", "core"],
    ["Foam Roll Quads", "foam"], ["Hamstring Static Stretch", "stretch"], ["World's Greatest Stretch", null], ["Glute Bridge", null], ["Hip Hinge", null], ["Shoulder Press", "strength", "weight"],
  ] as [string, string | null, string?][]) it(`${name} → ${want ?? "연결된 연구 없음"}`, () => expect(cardOf(it1(name, load))).toBe(want as any));
  it("모든 카드에 등급·문장·DOI 가 있고, 보장하는 표현을 쓰지 않는다", () => {
    for (const c of Object.values(CARDS)) { expect(["강함", "중간", "약함"]).toContain(c.grade); expect(c.doi).toMatch(/^10\.\d{4,}\/\S+$/); expect(c.text).not.toMatch(/예방합니다|막아|보장|반드시/); }
  });
  it("같은 근거끼리 묶고, 강한 것부터, 없는 운동은 없다고 한다", () => {
    const e = evidenceOf([it1("Side Plank"), it1("Dead Bug"), it1("Glute Bridge"), it1("Nordic Hamstring Curl"), it1("Glute Bridge")]);
    expect(e.cards.map((c) => [c.grade, c.names])).toEqual([["강함", ["Nordic Hamstring Curl"]], ["중간", ["Side Plank", "Dead Bug"]]]); expect(e.none).toEqual(["Glute Bridge"]);
    expect(evidenceOf([]).cards).toEqual([]);
  });
  it("AI 글의 연구 언급을 잡는다", () => {
    for (const t of ["연구에 따르면 효과적입니다", "메타분석에서 확인된", "여러 논문에서", "Smith et al. 2019"]) expect(citesResearch(t)).toBe(true);
    for (const t of ["어제 감속이 많아 양을 줄였습니다", "", null, undefined]) expect(citesResearch(t)).toBe(false);
  });
});

describe("목적과 오늘의 양", () => {
  it("상태가 바뀌어도 목적은 그대로, 양만 바뀐다", () => {
    for (const o of [{}, { sign: "maybe", acts: ["→ 피로 신호로 이심성·점프 착지·급감속 운동을 종목당 2세트까지로 줄이도록 했습니다."] }, { mode: "lower", sign: "worn" }, { mode: "recovery" }]) expect(of("목적", o).text).toStartWith("햄스트링 강화");
    expect(of("오늘의 양").text).toBe("조절할 이유가 없어 요청한 대로 처방했습니다.");
    expect(of("오늘의 양", { sign: "maybe", acts: ["→ 피로 신호로 줄이도록 했습니다."] }).text).toBe("피로 신호로 줄이도록 했습니다.");
  });
  it("회복 날은 모두, 하체 제외 날은 하체 목적만 미룬다", () => {
    expect(["hamstring", "core", "upper", "recovery", "mobility"].map((k) => deferred(k, "recovery"))).toEqual([true, true, true, false, false]);
    expect(["hamstring", "power", "core", "upper", "adductor"].map((k) => deferred(k, "lower"))).toEqual([true, true, false, false, false]);
    expect(Object.keys(PURPOSE).some((k) => deferred(k, "normal"))).toBe(false);
    expect(of("목적", { mode: "recovery" }).text).toContain("다음으로 미뤘습니다"); expect(of("목적", { mode: "recovery", multi: true }).text).not.toContain("미뤘");
  });
  it("경기·통증·하는 때의 제한도 보인다", () => {
    expect(of("오늘의 양", { md: "MD-2" }).text).toContain("경기가 가까워"); expect(of("오늘의 양", { md: "MD(경기 당일)" }).text).toContain("경기가 가까워");
    expect(of("오늘의 양", { timing: "before" }).text).toContain("10~15분");
    expect(of("오늘의 양", { injury: { open: true, areas: ["발목"] } }).text).toContain("통증·부상 부위(발목)"); expect(of("오늘의 양", { injury: { kind: "injury", stage: "field_rehab", areas: ["햄스트링"] } }).text).toContain("햄스트링");
    expect(of("오늘의 양", { injury: null }).text).not.toContain("undefined");
    expect(of("오늘의 양", { multi: true, md: "MD-2" }).text).toContain("그날 상태를 보고 조절");
  });
  it("기준선 안이라는 안내는 조절한 이유로 보지 않는다", () => expect(of("오늘의 양", { acts: ["→ 총거리와 고속 합계는 기준선을 넘지 않았습니다."] }).text).toContain("조절할 이유가 없어"));
  it("규칙의 근거는 그 규칙을 쓴 날에만", () => {
    const l = (o: object) => (of("연구 근거", o).links ?? []).filter((x) => x.text.startsWith("오늘의 양")).map((x) => x.doi);
    expect(l({})).toEqual([]); expect(l({ sign: "maybe" })).toEqual([CARDS.decel.doi]); expect(l({ md: "MD-3" })).toEqual([]); expect(l({ md: "MD-3", mode: "lower" })).toEqual([CARDS.beforeMatch.doi]);
    expect(l({ md: "MD-1" })).toEqual([CARDS.beforeMatch.doi]); expect(l({ md: "MD-1", mode: "recovery", sign: "maybe" })).toEqual([]);
  });
  it("우리 기준과 모르는 것을 밝힌다", () => {
    expect(of("확실하지 않은 점").text).toContain("연구로 정해진 값이 아닙니다"); expect(of("확실하지 않은 점", { testAge: null }).text).toContain("테스트 기록이 없어");
    expect(of("확실하지 않은 점", { testAge: 56 }).text).not.toContain("일 전"); expect(of("확실하지 않은 점", { testAge: 120 }).text).toContain("가장 최근 테스트가 120일 전");
    expect(of("확실하지 않은 점", { sign: "maybe" }).text).toContain("80%"); expect(of("확실하지 않은 점", { mode: "recovery", acts: ["→ 회복·이완 세션으로 바꾸도록 했습니다: 어제 경기에 90분 출전"] }).text).toContain("우리 팀 기준");
  });
  it("모르는 목적은 전신 보강", () => { expect(purposeKey("hamstring")).toBe("hamstring"); for (const v of ["없는값", null, "toString", 3]) expect(purposeKey(v)).toBe("general"); });
  it("2세트를 넘은 이심성·착지·급감속만 잡는다", () => expect(overSets([it1("Nordic Hamstring Curl", "bodyweight", 3), it1("Snap Down", "bodyweight", 2), it1("Pull-Up", "bodyweight", 4), it1("Box Jump", "bodyweight", 4)])).toEqual(["Nordic Hamstring Curl(3세트)", "Box Jump(4세트)"]));
});

describe("코치 메모와 미룬 목적", () => {
  const memo = (purpose: string, mode = "normal") => `설명\n\n${memoOf(sections({ ...base, purpose, mode }), deferred(purpose, mode as any))}`;
  const rx = (d: string, description: string, o: object = {}) => ({ from_date: d, description, status: "active", ...o });
  it("네 부분을 남기고 다시 읽을 수 있다", () => {
    const m = memo("hamstring", "recovery");
    for (const t of ["[목적] 햄스트링 강화 · 미룸", "[오늘의 양]", "[연구 근거]", "doi.org/10.1136/bjsports-2018-100045", "[확실하지 않은 점]"]) expect(m).toContain(t);
    expect(m).not.toMatch(/undefined|null|\[object/);
    expect(lastDeferred([rx("2030-03-10", m)], "2030-03-14")).toEqual([{ date: "2030-03-10", label: "햄스트링 강화" }]);
  });
  it("그 뒤에 한 목적은 지운다. 다른 목적은 남긴다", () => {
    const rows = [rx("2030-03-10", memo("hamstring", "recovery")), rx("2030-03-11", memo("core")), rx("2030-03-12", memo("hamstring"))];
    expect(lastDeferred(rows, "2030-03-14")).toEqual([]); expect(lastDeferred(rows.slice(0, 2), "2030-03-14").length).toBe(1);
  });
  it("취소한 처방, 처방일 이후, 메모가 없는 옛 처방은 보지 않는다", () => {
    const m = memo("hamstring", "recovery");
    expect(lastDeferred([rx("2030-03-10", m, { status: "cancelled" }), rx("2030-03-14", m), rx("2030-03-09", "옛 설명"), { from_date: "2030-03-08", description: null }], "2030-03-14")).toEqual([]);
  });
  it("미룬 목적을 알리되 지금 하는 목적이면 다시 말하지 않는다", () => {
    const w = [{ date: "2030-03-10", label: "햄스트링 강화" }];
    expect(of("목적", { purpose: "core", waiting: w }).text).toContain("지난번에 미룬 목적이 남아 있습니다: 햄스트링 강화(03/10)"); expect(of("목적", { waiting: w }).text).not.toContain("남아 있습니다");
  });
});

describe("좌우 차이: 테스트를 자주 하지 않아도 쓸 수 있게", () => {
  const T = "2030-03-14", d = (n: number) => new Date(Date.parse(T) - n * 864e5).toISOString().slice(0, 10);
  const h = (age: number, ...v: [number, number][]) => v.map(([l, r], i) => ({ date: d(age + i * 150), raw_data: { left_n: l, right_n: r } }));
  const note = (age: number, ...v: [number, number][]) => asymNote(h(age, ...v), T);
  it("15% 이상이면 한 번으로 반영", () => { expect(note(7, [255, 300])).toBe("왼쪽이 15% 약함 → 약한 쪽 반영 가능"); expect(note(7, [300, 240])).toContain("오른쪽이 20% 약함 → 약한 쪽 반영 가능"); });
  it("10~15%는 지난 측정도 같은 쪽일 때만", () => {
    expect(note(7, [270, 300])).toContain("참고만"); expect(note(7, [270, 300], [260, 300])).toContain("반영 가능");
    expect(note(7, [270, 300], [300, 270])).toContain("참고만"); expect(note(7, [270, 300], [290, 300])).toContain("참고만");
  });
  it("56일이 지나면 차이가 커도 참고만", () => { expect(note(56, [200, 300])).toContain("반영 가능"); expect(note(57, [200, 300])).toContain("오래된 측정 → 참고만"); expect(asymNote([{ raw_data: { left_n: 200, right_n: 300 } }], T)).toContain("참고만"); });
  it("10% 미만은 좌우를 같게", () => { expect(note(7, [280, 300], [200, 300])).toContain("작음 → 좌우를 같게"); expect(note(7, [300, 300])).toContain("0%"); });
  it("좌우 값이 없는 테스트에는 붙이지 않는다", () => { expect(asymNote([{ date: T, raw_data: { jump_height_cm: 40 } }], T)).toBe(""); expect(asymNote([], T)).toBe(""); expect(note(7, [0, 300])).toBe(""); });
});
