// 실행: bun test supabase/functions/tests/rx-areas.test.ts  (선수와 값은 모두 지어낸 것이다)
import { beforeAll, describe, expect, it } from "bun:test";
import { allowed, AREA, areaRules, type Day, EXERCISES, findExercise, painOf, postponed, screen, whyNot } from "../_shared/rx-areas.ts";
import { PURPOSE } from "../ai-prescribe-workout/purpose.ts";

const F = Bun.YAML.parse(await Bun.file(`${import.meta.dir}/../../../qa/fixtures/rx-areas.yaml`).text()) as { never: Record<string, string[]>; hold: string[]; may: Record<string, string[]> };
const open = (...areas: string[]) => painOf({ open: true, kind: "pain", areas }, null);
const none = painOf({ open: false }, null);
const day = (o: Partial<Day> = {}): Day => ({ pain: none, mode: "normal", md: "MD-4", multi: false, before: false, ...o });
const names = (items: any[]) => items.map((i) => i.name);
// 규칙을 무시하는 AI
const BAD = ["Nordic Curl", "Box Jumps", "Goblet Squat", "20m Sprint", "Push-Up", "Calf Raises", "Depth Jump", "Kettlebell Swing", "바운딩", "Dead Bug", "Dead bug", ""].map((name) => ({ name, sets: 9, reps: 5 }));
const HARD = EXERCISES.filter((e) => e.load).map((e) => e.en);

describe("통증·부상 부위 배제 (명세 §6.8)", () => {
  it("목록: 이름이 겹치지 않고 기준표의 운동이 모두 있다", () => {
    expect(new Set(EXERCISES.flatMap((e) => [e.en, e.ko])).size).toBe(EXERCISES.length * 2);
    for (const n of [...Object.values(F.never), ...Object.values(F.may)].flat()) expect(findExercise(n)?.en ?? `없음: ${n}`).toBe(n);
  });
  it("아픈 부위마다 나오면 안 되는 운동이 빠지고, 할 수 있는 운동은 남는다", () => {
    for (const [a, list] of Object.entries(F.never)) { const ok = allowed(day({ pain: open(a) })).map((e) => e.en); expect(list.filter((n) => ok.includes(n))).toEqual([]); expect(ok.length).toBeGreaterThanOrEqual(6); }
    for (const [a, list] of Object.entries(F.may)) { const ok = allowed(day({ pain: open(a) })).map((e) => e.en); expect(list.filter((n) => !ok.includes(n))).toEqual([]); }
  });
  it("모르는 부위와 읽지 못한 상태는 처방하지 않는다", () => {
    for (const a of [...F.hold, "", "없는 부위"]) expect(open(a).hold).toBeTruthy();
    expect(open("발", "머리").hold).toContain("머리"); expect(painOf(null, null).hold).toContain("읽지 못했습니다"); expect(painOf({ open: true, areas: null }, null).hold).toBe("부위 미입력");
  });
  it("재활·지켜보기는 빼고, 전부 참가는 빼지 않고, 확인한 당일은 뺀다", () => {
    expect(painOf({ open: true, kind: "injury", stage: "partial", areas: ["무릎", "어깨"] }, null)).toMatchObject({ areas: ["knee", "shoulder"], rehab: true, hold: null });
    expect(painOf({ open: false, kind: "watch", areas: ["무릎"] }, null).areas).toEqual(["knee"]);
    expect(painOf({ open: false, kind: "watch", areas: ["기타"] }, null).hold).toBeNull();
    expect(painOf({ open: false, kind: "injury", stage: "full", areas: ["무릎"] }, null).areas).toEqual([]);
    expect(painOf({ open: false }, { injury_reported: true, pain: ["발목"] }).areas).toEqual(["ankle"]);
    expect(painOf({ open: false }, { injury_reported: false, pain: ["없음"] }).areas).toEqual([]);
  });
  it("이름은 띄어쓰기·기호·복수형이 달라도 알아본다", () => {
    for (const [n, en] of [["박스점프", "Box Jump"], ["box jumps", "Box Jump"], ["Push-Up", "Push Up"], ["Worlds Greatest Stretch", "World's Greatest Stretch"], ["Copenhagen Plank", "Short Lever Copenhagen Plank"], ["Dead Bug (교차)", "Dead Bug"]]) expect(findExercise(n)?.en).toBe(en);
    expect(findExercise("Depth Jump")).toBeNull();
  });
  it("규칙을 무시하는 AI: 부위 0~2곳 × MD × 상태 전체 조합에서 어긋나는 운동이 없다", () => {
    const A = Object.values(AREA) as string[], P = [[], ...A.map((a) => [a]), ...A.flatMap((a, i) => A.slice(i + 1).map((b) => [a, b]))];
    let n = 0; const wrong: string[] = [], few: string[] = [];
    for (const p of P) for (const md of [null, "MD-4", "MD-3", "MD-2", "MD-1", "MD(경기 당일)", "MD+1"]) for (const mode of ["normal", "lower", "recovery"] as const) for (const before of [false, true]) {
      const d = day({ pain: p.length ? open(...p) : none, md, mode, before }), r = screen(BAD, d), got = names(r.items).map((x) => findExercise(x)?.en ?? x); n++;
      const tag = `${p.join("+")}|${md}|${mode}`;
      for (const a of p) for (const x of F.never[a]) if (got.includes(x)) wrong.push(`${tag} ${x}`);
      const act = mode !== "recovery" && (md === "MD-1" || md === "MD(경기 당일)");
      if ((p.length || act || mode === "recovery") && got.some((x) => !findExercise(x))) wrong.push(`${tag} 목록 밖`);
      if ((act || mode === "recovery") && got.some((x) => HARD.includes(x) || x === "Push Up" || x === "Calf Raise")) wrong.push(`${tag} 고강도`);
      if (p.length && r.items.some((i) => i.sets > 4)) wrong.push(`${tag} 세트`);
      if ((p.length || act || mode === "recovery") && r.items.length < 2) few.push(tag);
    }
    expect(n).toBe(67 * 42); expect(wrong).toEqual([]);
    expect(few.length).toBe(0);
  });
  it("통증도 제한도 없는 날은 지금과 같다: 목록에 없는 운동도 그대로 둔다", () => {
    const list = [{ name: "Cable Woodchop", sets: 5 }, { name: "Back Squat", sets: 5 }];
    expect(screen(list, day())).toEqual({ items: list, cut: [], filled: 0 }); expect(areaRules(day())).toEqual([]);
    expect(screen(list, day({ mode: "lower" })).items).toEqual(list); // 하체 고강도는 conflicts() 가 알린다
  });
  it("깨진 AI 답에도 멈추지 않는다", () => {
    for (const x of [null, undefined, "x", {}, [null], [{}], [{ name: 3 }], [{ name: "  " }]]) expect(screen(x, day({ pain: open("무릎") })).items.length).toBeGreaterThanOrEqual(2);
    expect(screen(null, day()).items).toEqual([]);
  });
  it("뺀 이유와 미룬 목적을 알린다", () => {
    expect(screen([{ name: "Nordic Hamstring Curl" }], day({ pain: open("햄스트링") })).cut).toEqual(["Nordic: 아픈 부위(햄스트링)에 부담"]);
    expect(postponed("hamstring", day({ pain: open("햄스트링") }))).toContain("햄스트링 통증"); expect(postponed("core", day({ pain: open("햄스트링") }))).toBeNull();
    expect(postponed("strength", day({ md: "MD-1" }))).toContain("액티베이션"); expect(postponed("strength", day())).toBeNull();
    for (const k of Object.keys(PURPOSE)) expect(() => postponed(k, day({ md: "MD-1" }))).not.toThrow();
    expect(whyNot(findExercise("Bench Press"), day({ pain: open("발") }))).toBeNull(); // 상체만 쓰는 고중량은 하체 통증에 가능
  });
});

describe("구단 AI 처방에 적용", () => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date()), plus = (n: number) => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
  let handler: any, sent: any, injury: any, match: string, answer: any;
  beforeAll(async () => {
    const old = (globalThis as any).Deno;
    (globalThis as any).Deno = { env: { get: (k: string) => ({ ANTHROPIC_API_KEY: "x", SUPABASE_URL: "https://db.test", SUPABASE_ANON_KEY: "a" } as any)[k] }, serve: (h: any) => { handler = h; } };
    await import(`../ai-prescribe-workout/index.ts?areas`); if (old) (globalThis as any).Deno = old;
  });
  const call = async (body: object = {}) => {
    const real = globalThis.fetch; sent = null;
    globalThis.fetch = (async (u: any, init: any) => {
      const url = String(u), ok = (b: unknown) => new Response(JSON.stringify(b));
      if (url.includes("anthropic")) { sent = JSON.parse(init.body).messages[0].content; return ok({ content: [{ text: JSON.stringify(answer) }] }); }
      if (url.includes("get_ai_consent")) return ok({ ok: true, players: [{ id: "v1", team_id: "vt", name: "김가상", ai: true }] });
      if (url.includes("get_personal_trend")) return ok({ ok: true, series: [] });
      if (url.includes("get_personal_tests")) return ok({ ok: true, tests: [] });
      if (url.includes("current_user_is_coach_of")) return ok(true);
      if (url.includes("get_injury_status")) return injury === "fail" ? new Response("{}", { status: 500 }) : ok(injury);
      if (url.includes("/players?")) return ok([{ team_id: "vt" }]);
      if (url.includes("match_schedule")) return ok([{ match_date: match }]);
      return ok([]);
    }) as any;
    try { const r = await handler(new Request("https://f.test", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ player_id: "v1", topic: "햄스트링 강화", timing: "separate", ...body }) })); return { status: r.status, body: await r.json() }; } finally { globalThis.fetch = real; }
  };
  const plan = (items: any[]) => ({ title: "t", purpose: "hamstring", description: "d", reasoning: "r", items });
  it("햄스트링 통증: AI 가 어겨도 서버가 빼고, 이유와 미룸을 남긴다", async () => {
    injury = { open: true, kind: "pain", areas: ["햄스트링"], since: today }; match = plus(6); answer = plan([{ name: "Nordic Hamstring Curl", sets: 3 }, { name: "Dead Bug", sets: 2 }, { name: "Bounding", sets: 3 }]);
    const { body } = await call();
    expect(names(body.items)).toContain("Dead Bug"); expect(body.items.length).toBeGreaterThanOrEqual(2);
    for (const n of names(body.items)) expect(F.never["햄스트링"]).not.toContain(n);
    expect(body.cut).toHaveLength(2); expect(body.player_note).toContain("아프면 바로 멈추고"); expect(body.load_basis.join()).toContain("뺀 운동"); expect(body.sections[0].text).toContain("미뤘습니다"); expect(body.description).toContain("미룸");
    expect(sent).toContain("아래 목록의 운동만"); expect(sent).not.toContain("Nordic Hamstring Curl,");
  });
  it("머리 통증, 상태를 읽지 못함: AI 를 부르지 않는다", async () => {
    injury = { open: true, kind: "pain", areas: ["머리"] }; expect(await call()).toMatchObject({ status: 409, body: { error: "pain_hold", hold: "머리 통증" } }); expect(sent).toBeNull();
    injury = "fail"; expect((await call()).body.error).toBe("pain_hold"); expect(sent).toBeNull();
  });
  it("경기 전날은 액티베이션까지만, 평소 날은 그대로", async () => {
    injury = { open: false }; match = plus(1); answer = plan([{ name: "Back Squat", sets: 4, load_type: "weight" }, { name: "Glute Bridge", sets: 2 }, { name: "Dead Bug", sets: 2 }]);
    let b = (await call()).body; expect(names(b.items)).toEqual(["Glute Bridge", "Dead Bug"]); expect(b.cut[0]).toContain("액티베이션까지만");
    match = plus(5); b = (await call()).body; expect(names(b.items)).toEqual(["Back Squat", "Glute Bridge", "Dead Bug"]); expect(b.cut).toEqual([]); expect(b.player_note).toBeNull();
  });
  it("여러 주 처방도 세션마다 아픈 부위를 뺀다", async () => {
    injury = { open: true, kind: "injury", stage: "field_rehab", areas: ["무릎"] }; match = plus(5);
    answer = { title: "t", purpose: "strength", sessions: [{ week: 1, day_of_week: "월요일", items: [{ name: "Goblet Squat", sets: 3 }, { name: "Front Plank", sets: 2 }] }] };
    const { body } = await call({ duration_weeks: 2, weekdays: [1] });
    expect(names(body.sessions[0].items)).toContain("Front Plank"); expect(names(body.sessions[0].items)).not.toContain("Goblet Squat"); expect(sent).toContain("의무팀 계획이 먼저");
  });
});
