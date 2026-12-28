// 실행: bun test supabase/functions/tests/ai-rx-context.test.ts
import { beforeAll, describe, expect, it } from "bun:test";
import { mdOf, ruleLines, statusLines, todayKr, toTiming } from "../ai-prescribe-workout/context.ts";

const T = "2030-03-14"; // 날짜와 값은 모두 지어낸 것이다. 실제 선수 기록을 넣지 않는다
const day = (date: string, o: object = {}) => ({ date, sleep_hours: 8, sleep_source: "whoop", hrv_ms: 60, hrv_source: "whoop", rhr_bpm: 50, recovery_score: 80, ...o });
const series = [day("2030-03-10"), day("2030-03-11"), day("2030-03-12"), day("2030-03-13", { recovery_score: 90, hrv_ms: 70 }), day(T, { sleep_hours: 5, hrv_ms: 50, recovery_score: 20 })];
const text = (o: object = {}) => statusLines({ today: T, rows: [], series, injury: { open: false }, ...o } as any).join("\n");

describe("AI 처방에 넘기는 선수 상태", () => {
  it("한국 날짜: UTC 로 전날인 아침도 오늘", () => expect(todayKr(new Date("2030-03-13T23:30:00Z"))).toBe(T));
  it("MD: 다가오는 경기 우선, 7일 밖은 없음", () => {
    const m = [{ match_date: "2030-03-10" }, { match_date: "2030-03-17" }];
    expect(mdOf(T, m)).toBe("MD-3");
    expect(mdOf("2030-03-11", m)).toBe("MD+1");
    expect(mdOf("2030-03-17", m)).toBe("MD(경기 당일)");
    expect(mdOf("2030-03-31", m)).toBeNull();
  });
  it("회복 점수를 어제 값과 함께 넘긴다", () => {
    expect(text()).toContain("WHOOP 회복 점수 20% (어제 90)");
    expect(text()).toContain("수면 5시간 (어제 8)");
  });
  it("답하지 않은 선수를 이상 없음으로 보지 않는다", () => {
    expect(text()).toContain("오늘 선수 응답: **없음**");
    expect(text()).not.toContain("통증 신고 없음");
  });
  it("답·통증·부상 유지", () => {
    const rows = [{ date: T, pain: [], wellness: { fatigue_1_10: 7, soreness_1_10: 4 } }];
    expect(text({ rows })).toContain("피로도 7/10, 근육통 4/10");
    expect(text({ rows })).toContain("통증 신고 없음 (오늘 응답 기준)");
    expect(text({ rows, injury: { open: true, since: "2030-03-12", areas: ["햄스트링"] } })).toContain("햄스트링 (2030-03-12 신고");
    expect(text({ injury: null })).toContain("읽지 못함");
    // 부상 단계와 지켜보기 (명세 D-06, D-09)
    const rehab = text({ injury: { open: true, kind: "injury", stage: "field_rehab", areas: ["햄스트링", "발목"], pending: true } });
    expect(rehab).toContain("부상 재활 중: 햄스트링, 발목, 필드 재활 단계. 의무팀 계획이 우선");
    expect(rehab).toContain("분류 전인 다른 통증 신고도 있음");
    expect(text({ injury: { open: false, kind: "injury", stage: "full", areas: ["햄스트링"] } })).toContain("복귀 확인 중: 햄스트링");
    expect(text({ injury: { open: false, kind: "watch", areas: ["종아리"] } })).toContain("통증 지켜보는 중: 종아리");
  });
  it("기기가 바뀌면 어제 값과 비교하지 않는다", () => {
    const s = [day("2030-03-13", { hrv_source: "apple_health", hrv_ms: 40 }), day(T)];
    expect(text({ series: s })).toContain("- HRV 60ms\n");
  });
  it("하는 때에 따라 조건이 달라진다", () => {
    expect(ruleLines("before", false).join()).toContain("정적 스트레칭과 쿨다운은 넣지 않는다");
    expect(ruleLines("after", false).join()).toContain("플라이오·파워·최대 노력 운동을 넣지 않는다");
    expect(ruleLines(null, false).join()).toContain("정해지지 않음");
    expect(ruleLines(null, true).join()).not.toContain("정해지지 않음");
    expect(toTiming("noon")).toBeNull();
  });
});

describe("ai-prescribe-workout 요청 전체 흐름 (외부 호출은 가짜)", () => {
  let handler: (r: Request) => Promise<Response>;
  let sent: any = null, fail = "", forbidden = false, coach = true;
  beforeAll(async () => {
    (globalThis as any).Deno = { env: { get: (k: string) => ({ ANTHROPIC_API_KEY: "x", SUPABASE_URL: "https://db.test", SUPABASE_ANON_KEY: "a" } as any)[k] }, serve: (h: any) => { handler = h; } };
    await import("../ai-prescribe-workout/index.ts");
  });
  const call = async (body: object) => {
    const real = globalThis.fetch; sent = null;
    globalThis.fetch = (async (u: any, init: any) => {
      const url = String(u), ok = (b: unknown) => new Response(JSON.stringify(b));
      if (fail && url.includes(fail)) return new Response("{}", { status: 500 });
      if (url.includes("anthropic")) { sent = JSON.parse(init.body); return ok({ content: [{ text: '{"title":"t","items":[{"name":"Dead Bug","sets":2,"reps":6}]}' }] }); }
      if (url.includes("get_ai_consent")) return ok({ ok: true, players: [{ id: "v1", team_id: "vt", name: "김가상", ai: true }] });
      if (url.includes("get_personal_trend")) return ok(forbidden ? { ok: false, error: "forbidden_player" } : { ok: true, series });
      if (url.includes("get_personal_tests")) return ok({ ok: true, tests: [] });
      if (url.includes("current_user_is_coach_of")) return ok(coach);
      if (url.includes("get_injury_status")) return ok({ open: false });
      if (url.includes("/players?")) return ok([{ team_id: "vt" }]);
      if (url.includes("match_schedule")) return ok([{ match_date: "2030-03-17" }]);
      return ok([]);
    }) as any;
    try { return await handler(new Request("https://f.test", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify(body) })); } finally { globalThis.fetch = real; }
  };
  it("시점·MD 가 AI 에게 전달된다", async () => {
    const r = await call({ player_id: "v1", topic: "경기 전 활성화", timing: "before", start_date: T });
    expect(r.status).toBe(200);
    const p = sent.messages[0].content;
    expect(p).toContain("처방 시작일: 2030-03-14 = MD-3");
    expect(p).toContain("**팀 훈련 전**");
    expect(p).toContain("성인 MD-3 목표 총거리 65%");
    expect(await r.json()).toMatchObject({ load_mode: "lower", load_conflicts: [] });
  });
  it("기록을 못 읽으면 처방하지 않는다", async () => {
    fail = "daily_inputs"; expect((await call({ player_id: "v1" })).status).toBe(500); expect(sent).toBeNull(); fail = "";
    forbidden = true; expect((await call({ player_id: "v1" })).status).toBe(403); expect(sent).toBeNull(); forbidden = false;
  });
  it("기록을 읽을 수 있어도 코치가 아니면(구단 관계자·선수) AI 를 부르지 않는다", async () => {
    coach = false; const r = await call({ player_id: "v1" }); coach = true;
    expect(r.status).toBe(403); expect(await r.json()).toMatchObject({ error: "not_coach" }); expect(sent).toBeNull();
  });
});

describe("훈련량 기준 (명세 §6.5)", async () => {
  const { birthUnsure, conflicts, dayLoad, loadContext, loadGroup, matchRef } = await import("../ai-prescribe-workout/context.ts");
  const fx: any = Bun.YAML.parse(await Bun.file(new URL("../../../qa/fixtures/extra-workout-load.yaml", import.meta.url)).text());
  const A = fx.match_average, g = (td: number, hsr: number, sprint = 0, o: object = {}) => ({ total_distance_m: td, hsr_distance_m: hsr, sprint_distance_m: sprint, session_type: "training", duration_min: 80, ...o });
  const match = (date: string, duration_min: number | null = 90) => ({ date, gps_sessions: [g(A.total_distance_m, A.hsr_distance_m, A.sprint_distance_m, { session_type: "match", duration_min })] });
  const past = match("2030-02-20");
  const add = (n: number) => new Date(Date.parse(`${T}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const run = (o: object) => loadContext({ day: T, today: T, timing: "after", multi: false, group: "adult", gpsRows: [past], rows: [], matches: [{ match_date: add(3) }], plans: [], ...o } as any);
  const today = (td: number, hsr: number, sprint = 0) => ({ date: T, gps_sessions: [g(td, hsr, sprint)] });

  for (const c of fx.cases) it(c.name, () => {
    const r = run({ group: c.group, matches: [{ match_date: add(-Number(c.md.slice(2))) }], gpsRows: [past, today(c.td, c.hsr, c.sprint)] });
    expect(r.mode).toBe(c.mode);
  });
  it("경기 기준: 60분 미만 출전은 빼고, 하루 두 번 훈련은 더하고, 고속에 스프린트를 더한다", () => {
    const short = { date: "2030-03-05", gps_sessions: [g(2000, 100, 0, { session_type: "match", duration_min: 20 })] };
    expect(matchRef([past, short])).toMatchObject({ td: 10000, hsr: 1000, sprint: 200, count: 1 });
    expect(dayLoad({ gps_sessions: [g(3000, 150, 50), g(2000, 100)] }, matchRef([past]))).toMatchObject({ tdPct: 50, hsrPct: 30 });
    // 스프린트가 없는 기록은 고속 합계를 모르는 것으로 보고 총거리만 쓴다
    const noSprint = dayLoad({ gps_sessions: [{ total_distance_m: 3000, hsr_distance_m: 900 }] }, matchRef([past]))!;
    expect(noSprint).toMatchObject({ tdPct: 30, hsrPct: null });
  });
  it("성인/U18: 연도 차이로 정하고 코치가 고른 값이 우선", () => {
    expect([2011, 2012, 2014, 2015].map((y) => loadGroup(T, `${y}-06-01`))).toEqual(["adult", "u18", "u18", "none"]);
    expect(loadGroup(T, null)).toBe("adult");
    // 가입 화면 초기값은 믿지 않고 성인으로 보며 확인을 요청한다
    expect(loadGroup("2026-12-31", "2010-01-01")).toBe("adult");
    expect([birthUnsure("2010-01-01"), birthUnsure(null), birthUnsure("2010-01-01", "u18"), birthUnsure("2010-01-02")]).toEqual([true, true, false, false]);
    expect(run({ birthUnsure: true }).basis.join()).toContain("생년월일을 확인해 주세요");
    // 해가 바뀌면 나이도 바뀐다
    expect([loadGroup("2026-12-31", "2008-07-01"), loadGroup("2027-01-01", "2008-07-01")]).toEqual(["u18", "adult"]);
    expect(loadGroup(T, "2012-06-01", "adult")).toBe("adult");
    expect(loadGroup(T, "2000-01-01", "x")).toBe("adult");
  });
  it("전날 경기 60분 이상 → GPS 와 관계없이 회복", () => {
    const matches = [{ match_date: add(-1) }];
    expect(run({ matches, gpsRows: [past, match(add(-1), 75)] }).mode).toBe("recovery");
    expect(run({ matches, gpsRows: [past, match(add(-1), 59)] }).mode).toBe("normal");
    expect(run({ matches, timing: "before", gpsRows: [past, match(add(-1), 60)] }).mode).toBe("recovery");
    // GPS 가 없으면 선수가 넣은 시간으로
    expect(run({ matches, rows: [{ date: add(-1), sessions: [{ rpe: 8, duration_min: 90 }] }] }).mode).toBe("recovery");
    const unknown = run({ matches });
    expect(unknown.mode).toBe("normal");
    expect(unknown.basis.join()).toContain("어제 출전 시간을 확인해 주세요");
    const pre = run({ matches, timing: "before" });
    expect(pre.mode).toBe("normal");
    expect(pre.basis.join()).toContain("어제 출전 시간을 확인해 주세요");
  });
  it("훈련 후인데 오늘 GPS 없음 → 바꾸지 않고 알린다", () => {
    const r = run({ matches: [{ match_date: add(2) }] });
    expect(r.mode).toBe("normal");
    expect(run({}).mode).toBe("lower"); // MD-3 훈련 후는 GPS 가 없어도 하체 고강도를 뺀다
    expect(run({ timing: "separate" }).mode).toBe("normal");
    expect(r.basis.join()).toContain("올린 뒤 다시 받으면");
  });
  it("훈련 전 MD-3 → 하체 고강도를 빼고, 등록된 훈련과 목표를 함께 준다", () => {
    const r = run({ timing: "before", plans: [{ plan_date: T, session_type: "training", title: "전술", duration_min: 90, planned_rpe: 7 }] });
    expect(r.mode).toBe("lower");
    expect(r.lines.join()).toContain("등록된 일정 훈련 전술 90분 계획 RPE 7, 성인 MD-3 목표 총거리 65%·고속 합계 55%");
  });
  it("훈련 전, 어제 많이 뜀 → 줄인다", () => {
    const r = run({ timing: "before", matches: [], gpsRows: [past, { date: add(-1), gps_sessions: [g(8000, 200)] }] });
    expect(r.mode).toBe("lower");
    expect(r.rules.join()).toContain("어제 훈련량이 많았다");
  });
  it("GPS 도 경기 기준도 없으면 자동으로 바꾸지 않는다", () => {
    expect(run({ gpsRows: [], matches: [] }).mode).toBe("normal");
    const r = run({ gpsRows: [today(12000, 2000)], matches: [] });
    expect(r.mode).toBe("normal");
    expect(r.basis.join()).toContain("경기 대비 %를 계산하지 못했습니다");
  });
  it("여러 주 처방에는 전환을 적용하지 않는다", () => expect(run({ multi: true, gpsRows: [past, today(9000, 900)] })).toMatchObject({ mode: "normal", rules: [] }));
  it("조건과 어긋나는 운동을 알린다", () => {
    const n = (name: string, load_type = "bodyweight") => ({ name, load_type });
    expect(conflicts([n("Foam Roll Quads"), n("Broad Jump"), n("Dead Bug"), n("Standing Hip Flexor Stretch"), n("Bench Press", "weight")], "recovery")).toEqual(["Broad Jump", "Bench Press"]);
    // MD-3 저녁: 상체 웨이트와 코어는 괜찮고 하체 고강도만 걸린다
    expect(conflicts([n("Dumbbell Bench Press", "weight"), n("Pull-Up"), n("Single Arm Dumbbell Row", "weight"), n("Side Plank"), n("Back Squat", "weight"), n("Nordic Hamstring Curl"), n("Glute Bridge")], "lower")).toEqual(["Back Squat", "Nordic Hamstring Curl"]);
    expect(conflicts([n("Broad Jump")], "normal")).toEqual([]);
  });

  describe("앞날 처방: 처방일과 그 전날을 본다", () => {
    const N = add(1), F = add(4), hard = today(12000, 2000);
    const at = (day: string, o: object = {}) => run({ day, timing: "before", matches: [], ...o });
    it("오늘 많이 뛴 것은 내일 처방에만 전날로 반영", () => {
      expect(at(N, { gpsRows: [past, hard] })).toMatchObject({ mode: "lower" });
      expect(at(N, { gpsRows: [past, hard] }).basis.join()).toContain("전날 훈련량이 많음");
      expect(at(F, { gpsRows: [past, hard] }).mode).toBe("normal");
    });
    it("어제 많이 뛴 것은 며칠 뒤 처방에 적용하지 않는다", () => {
      const y = { ...hard, date: add(-1) };
      expect(run({ timing: "before", matches: [], gpsRows: [past, y] }).mode).toBe("lower"); // 오늘 처방은 그대로
      expect(at(N, { gpsRows: [past, y] }).mode).toBe("normal");
    });
    it("오늘 경기에 60분 이상 뛰었으면 내일은 회복, 모레는 아님", () => {
      const o = { gpsRows: [past, match(T)], matches: [{ match_date: T }] };
      expect(at(N, o)).toMatchObject({ mode: "recovery" });
      expect(at(add(2), o).mode).toBe("normal");
    });
    it("전날 경기가 아직 열리지 않았으면 바꾸지 않고 확인을 요청", () => {
      const r = at(F, { matches: [{ match_date: add(3) }] });
      expect(r.mode).toBe("normal");
      expect(r.basis.join()).toContain("전날 출전 시간을 확인");
    });
    it("MD 는 처방일 기준, 훈련 후라도 GPS 를 올리라고 하지 않는다", () => {
      const r = at(F, { timing: "after", matches: [{ match_date: add(7) }] });
      expect(r).toMatchObject({ mode: "lower" });
      expect(r.rules.join()).toContain("처방일 MD-3");
      expect(r.basis.join()).not.toContain("GPS가 아직 없습니다");
    });
    it("당일 확인을 항상 알리고, 오늘 처방에는 넣지 않는다", () => {
      expect(at(F).rules.join()).toContain("4일 뒤");
      expect(at(F).basis.join()).toContain("당일 컨디션");
      expect(at(T).basis.join()).not.toContain("미리 만든");
      expect([...at(F).rules, ...at(F).lines].join()).not.toContain("오늘 할 양");
    });
  });
});
