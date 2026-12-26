// 실행: bun test supabase/functions/tests/ai-rx-history.test.ts  (값은 모두 지어낸 것이다)
import { describe, expect, it } from "bun:test";
import { conflicts, severity, statusLines } from "../ai-prescribe-workout/context.ts";
import { fatigueSign, gpsDay, pastRx, pile, pileRatio, prevGps, sorenessOf } from "../ai-prescribe-workout/history.ts";
import { computeAcwr } from "../../../packages/formulas/src/acwr.ts";
import { prepareAcwrSeries, restDaysFromSchedule } from "../../../packages/analysis/src/acwr-series.ts";
import "../../../frontend/morning-check.js";

const T = "2030-03-14", add = (n: number) => new Date(Date.parse(T) + n * 864e5).toISOString().slice(0, 10);
const s = (dec: number | null, o: object = {}) => ({ session_type: "training", total_distance_m: 5000, hsr_distance_m: 200, sprint_distance_m: 50, duration_min: 70, player_load: 400, max_velocity_kmh: 28, accel_b3_efforts: dec, decel_b3_efforts: dec, ...o });
const row = (n: number, ...ss: any[]) => ({ date: add(n), gps_sessions: ss });
const match = (n: number, dec: number, o: object = {}) => row(n, s(dec, { session_type: "match", duration_min: 90, total_distance_m: 10000, hsr_distance_m: 800, sprint_distance_m: 200, max_velocity_kmh: 32, ...o }));
const app = (n: number, soreness: number) => ({ date: add(n), wellness: { fatigue_1_10: 3, soreness_1_10: soreness } });
const usual = (v: number) => Array.from({ length: 14 }, (_, i) => app(-1 - i, v));
const all = (h: any) => [...h.lines, ...(h.rules ?? []), ...h.basis, ...(h.act ?? [])].join("\n");
const sign = (gpsRows: any[], rows: any[] = [], o: object = {}) => fatigueSign({ day: T, today: T, after: false, gpsRows, rows, ...o });
const fx: any = Bun.YAML.parse(await Bun.file(new URL("../../../qa/fixtures/extra-workout-fatigue.yaml", import.meta.url)).text());

describe("피로 신호 (명세 §6.5)", () => {
  for (const c of fx.cases)
    it(c.name, () => {
      const h = sign([...(c.match_dec == null ? [] : [match(-20, c.match_dec)]), ...(c.dec == null ? [] : [row(-1, s(c.dec))])], [...(c.usual == null ? [] : usual(c.usual)), ...(c.sore == null ? [] : [app(0, c.sore)])]);
      expect(h.sign).toBe(c.sign);
      expect(h.act.length).toBe(c.sign === "worn" || c.sign === "maybe" ? 1 : 0);
      expect(all(h)).not.toMatch(/NaN|undefined|null|Infinity/);
    });
  const hard = [match(-20, 30), row(-1, s(30))];
  it("하체 고강도 제외는 상체를 막지 않는다", () => {
    const h = sign(hard, [app(0, 9)]);
    expect(h.rules[0]).toContain("상체와 코어는 요청한 주제대로"); expect(all(h)).not.toContain("회복·이완");
    expect(conflicts([{ name: "Nordic Hamstring Curl" }, { name: "Pull-Up" }], "lower")).toEqual(["Nordic Hamstring Curl"]);
  });
  it("이틀 전에 많았던 것은 어제로 보지 않는다", () => expect(sign([match(-20, 30), row(-2, s(60))], [app(0, 3)]).sign).toBeNull());
  it("훈련 후에는 오늘 감속도 본다", () => {
    const g = [match(-20, 30), row(-1, s(5)), row(0, s(30))];
    expect(sign(g, [app(0, 3)], { after: true }).sign).toBe("maybe"); expect(sign(g, [app(0, 3)]).sign).toBe("usual");
  });
  it("앞날 처방: 내일이면 오늘 감속을 보고, 오늘 근육통은 쓰지 않는다", () => {
    const h = sign([match(-20, 30), row(0, s(30))], [app(0, 9)], { day: add(1) });
    expect(h.sign).toBe("maybe"); expect(all(h)).toContain("당일 아침 근육통을 확인"); expect(all(h)).not.toContain("9/10");
    expect(sign([match(-20, 30), row(0, s(30))], [app(0, 9)], { day: add(3) }).sign).toBeNull();
  });
  it("오전·오후 감속을 합친다", () => expect(sign([match(-20, 30), row(-1, s(12), s(12))], [app(0, 3)]).sign).toBe("maybe"));
  it("60분 미만 경기는 기준으로 쓰지 않는다", () => expect(all(sign([match(-20, 30, { duration_min: 45 }), row(-1, s(30))], [app(0, 3)]))).toContain("60분 이상 뛴 경기 GPS가 없어"));
});

describe("웰니스 저장 형식 3종", () => {
  const forms = [{ fatigue_1_10: 7, soreness_1_10: 4 }, { source: "google_sheets_webapp", fatigue: 4, muscle_soreness: 7, total: 40 }, { fatigue: 4, muscle_soreness: 7, total: 40 }, { muscle_soreness: 4, stress: 2, mood: 3 }];
  // 화면의 "심함" 표시와 같은 날에 같은 판정이 나오는지 본다 (StriveMorning.assess 는 화면이 쓰는 함수)
  it("아침 컨디션 확인 화면과 같은 판정 (무작위 2000회)", () => {
    const M = (globalThis as any).StriveMorning; let z = 11, bad = 0; const u = (n: number) => { z = (z * 48271) % 2147483647; return z % n; };
    const form = (k: number, v: number) => k === 0 ? { fatigue_1_10: 3, soreness_1_10: v } : k === 1 ? { source: "google_sheets_webapp", fatigue: 8, muscle_soreness: 11 - v, total: 40 } : { muscle_soreness: Math.ceil(v / 2), stress: 2, mood: 3 };
    for (let k = 0; k < 2000; k++) {
      const base = 1 + u(5), rows = Array.from({ length: 1 + u(30) }, (_, i) => ({ date: add(-i), wellness: form(u(3), Math.min(10, base + u(3) + (i ? 0 : u(6)))) }));
      const mine = sorenessOf(rows, T).bad, screen = M.assess({ id: "A", name: "가", team: "t" }, rows, new Date(`${T}T00:00:00Z`)).check.some((t: string) => t.startsWith("근육통"));
      expect(mine).toBe(screen); if (mine) bad++;
    }
    expect(bad).toBeGreaterThan(100);
  });
  it("구글 시트로 답한 선수를 응답 없음으로 넘기지 않는다", () => {
    const t = statusLines({ today: T, rows: [{ date: T, wellness: forms[1] }], series: [], injury: { open: false } } as any).join("\n");
    expect(t).toContain("피로도 7/10, 근육통 4/10"); expect(t).not.toContain("**없음**");
  });
  it("평소보다 심한지는 응답 14일부터 비교", () => {
    expect(sorenessOf([...usual(2).slice(0, 13), app(0, 6)], T)).toMatchObject({ bad: false }); expect(sorenessOf([...usual(2), app(0, 6)], T)).toMatchObject({ bad: true });
    expect(sorenessOf([...usual(2).slice(0, 13), app(0, 6)], T).text).toContain("지금 13일"); expect(sorenessOf([], T).bad).toBeNull();
  });
});

describe("가감속 누적: 7일 평균 ÷ 28일 평균", () => {
  const wk = [4, null, 22, 20, 12, 9, 21], plans = Array.from({ length: 40 }, (_, i) => add(-39 + i)).filter((_, i) => wk[i % 7] != null).map((d) => ({ plan_date: d, session_type: "training", player_id: null }));
  const weeks = (f: (v: number, i: number) => number = (v) => v) => Array.from({ length: 40 }, (_, i) => ({ n: -40 + i + 1, v: wk[i % 7], i })).filter((x) => x.v != null && x.n < 0).map((x) => row(x.n, s(f(x.v!, x.n))));
  const run = (gpsRows: any[], o: object = {}) => ({ day: T, today: T, after: false, gpsRows, rows: [], plans, matches: [], ...o });
  it("매주 똑같이 훈련하면 1.00", () => expect(pileRatio(run(weeks())).value).toBeCloseTo(1, 5));
  it("1.3 을 넘으면 확인만 하고 회복으로 바꾸지 않는다", () => {
    const h = pile(run(weeks((v, n) => (n >= -7 ? v * 2 : v))));
    expect(h.basis[0]).toContain("1.3 초과, 확인해 주세요"); expect(h.rules[0]).toContain("올리지 않는다"); expect(h.rules[0]).toContain("회복 세션으로 바꾸지 않는다");
    expect(pile(run(weeks())).rules).toEqual([]);
  });
  it("기록이 모자라면 이유를 알린다", () => {
    expect(pile(run([])).basis[0]).toContain("기록 시작 후 0일째"); expect(pileRatio(run(weeks().slice(-5))).why).toContain("14일부터 계산");
    expect(pileRatio(run(weeks().filter((r) => r.date < add(-5)))).why).toContain("최근 7일");
  });
  it("자동 분석의 휴식일·결측 규칙, 계산 함수와 같은 값 (무작위 3000회)", () => {
    let z = 7; const u = () => (z = (z * 48271) % 2147483647) / 2147483647; let made = 0;
    for (let k = 0; k < 3000; k++) {
      const dates = Array.from({ length: 70 }, (_, i) => add(-70 + i)), g: any[] = [], pl: any[] = [], ma: any[] = [], rows: any[] = [], start = Math.floor(u() * 60);
      dates.forEach((d, i) => {
        const r = u(), kind = i % 7 === 6 ? "rest" : ["training", "training", "gym", "rest", "other", "travel"][Math.floor(u() * 6)];
        if (u() < 0.8) pl.push({ plan_date: d, session_type: kind, player_id: u() < 0.15 ? "p" : null });
        if (u() < 0.1) ma.push({ match_date: d, owner_player_id: u() < 0.3 ? "p" : null });
        if (i >= start && r < 0.72) g.push({ date: d, gps_sessions: [s(Math.floor(u() * 40))] }); else if (u() < 0.05) rows.push({ date: d, sessions: [{ rpe: 5 }] });
      });
      const v = dates.map((d) => { const x = g.find((r) => r.date === d); return x ? x.gps_sessions[0].accel_b3_efforts * 2 : null; });
      const rest = restDaysFromSchedule([...pl.map((p) => ({ date: p.plan_date, type: p.session_type, individual: !!p.player_id })), ...ma.map((m) => ({ date: m.match_date, type: "match", individual: !!m.owner_player_id }))], dates).map((b, i) => b && !rows.some((r) => r.date === dates[i]));
      const want = computeAcwr([...prepareAcwrSeries([...v, null], T, [...rest, false], true).values]).acwr_rolling, got = pileRatio({ day: T, today: T, after: false, gpsRows: g, rows, plans: pl, matches: ma }).value;
      if (want == null) expect(got).toBeNull(); else { made++; expect(got).toBeCloseTo(want, 9); }
    }
    expect(made).toBeGreaterThan(300);
  });
});

describe("직전 날 GPS", () => {
  const prev = (gpsRows: any[], o: object = {}) => prevGps({ day: T, today: T, gpsRows, ...o });
  it("오전·오후를 합치고 본인 경기 대비 %를 붙인다", () => {
    const t = prev([match(-20, 40), row(-1, s(10), s(5, { max_velocity_kmh: 30 }))]).lines[0];
    expect(t).toContain("(어제) 훈련"); expect(t).toContain("총거리 10000m(경기의 100%)"); expect(t).toContain("고속 합계 500m(경기의 50%)");
    expect(t).toContain("고강도 감속 15회(경기의 38%)"); expect(t).toContain("최고속도 30.0km/h(90일 최고의 94%)"); expect(t).not.toContain("평소");
  });
  it("경기 기준이 없으면 훈련일 평균 4일부터 비교", () => {
    const b = [-9, -7, -5, -3].map((n) => row(n, s(10)));
    expect(prev([...b, row(-1, s(15))]).lines[0]).toContain("고강도 감속 15회(평소의 150%)"); expect(prev([...b.slice(1), row(-1, s(15))]).lines[0]).toContain("고강도 감속 15회,");
  });
  it("감속 흐름에 경기를 표시", () => expect(prev([row(-5, s(10)), match(-3, 40), row(-1, s(15))]).basis[1]).toBe("고강도 감속 흐름: 03/09 10회 → 03/11 경기 40회 → 03/13 15회"));
  it("값이 하나라도 없으면 그 합계는 모른다. 0 은 0", () => {
    expect(gpsDay(row(-1, s(20), s(null)))!.ad).toBeNull(); expect(gpsDay(row(-1, s(20), s(null)))!.td).toBe(10000); expect(gpsDay(row(-1, s(0)))!.ad).toBe(0);
  });
  it("사진만 올린 기록은 합계를 지우지 않는다", () => {
    const photo = { session_type: "training", source: "player_image", image_path: "x", total_distance_m: null };
    expect(gpsDay(row(-1, s(20), photo))!.dec).toBe(20); expect(gpsDay(row(-1, photo))).toBeNull();
  });
  it("어제 기록이 없으면 며칠 전인지 밝히고, 7일이 넘으면 쓰지 않는다", () => {
    expect(prev([row(-3, s(30))]).lines[0]).toContain("처방일 3일 전 기록이며 그 사이는 GPS 없음(쉬었다고 단정하지 말 것)");
    expect(prev([row(-8, s(30))]).lines).toEqual(["- 직전 GPS: 최근 7일 안에 기록 없음"]); expect(prev([]).basis).toEqual([]);
  });
  it("0 만 있는 기록도 NaN 이 나오지 않는다", () => { const z = { total_distance_m: 0, hsr_distance_m: 0, sprint_distance_m: 0, max_velocity_kmh: 0 }; expect(all(prev([match(-20, 0, z), ...[-9, -7, -5, -3, -1].map((n) => row(n, s(0, z)))]))).not.toMatch(/NaN|Infinity|undefined|null/); });
});

describe("이전 처방", () => {
  const p = (from: number, title: string, o: object = {}) => ({ title, from_date: add(from), to_date: add(from), status: "active", timing: "after", weekdays: null, items: [{ name: "Nordic Hamstring Curl", sets: 3, reps: 5, intensity: "맨몸" }], ...o });
  it("운동과 양을 넘기고, 했다고 보지 않게 한다", () => {
    const h = pastRx([p(-3, "햄스트링")], T);
    expect(h.lines).toEqual(["- 03/11 햄스트링 (훈련 후): Nordic Hamstring Curl 3세트 5회 맨몸"]); expect(h.rules[0]).toContain("했다고 단정하지 않는다"); expect(h.basis[0]).toContain("이전 처방 1개 참고");
  });
  it("없으면 없다고 하고 규칙을 넣지 않는다", () => { const h = pastRx([], T); expect(h.lines).toEqual(["- 최근 4주 처방 없음"]); expect(h.rules).toEqual([]); });
  it("취소는 빼고, 최근 5개만", () => { const h = pastRx([p(-1, "취소됨", { status: "cancelled" }), ...[-2, -3, -4, -5, -6, -7].map((n) => p(n, `처방${n}`))], T); expect(h.lines.length).toBe(5); expect(all(h)).not.toContain("취소됨"); expect(all(h)).not.toContain("처방-7"); });
  it("처방일에 이미 있으면 코치에게 알린다. 완료는 제외", () => {
    expect(pastRx([p(0, "코어")], T).basis.join()).toContain("⚠ 처방일에 이미 처방이 있습니다: 코어");
    expect(pastRx([p(0, "코어", { status: "completed" })], T).basis.join()).not.toContain("⚠");
  });
  it("기간 처방은 요일이 맞는 날만 겹친다 (3/14 는 목요일)", () => {
    const r = (wd: number[]) => pastRx([p(-10, "주간", { to_date: add(10), weekdays: wd })], T).basis.join();
    expect(r([4])).toContain("⚠"); expect(r([1])).not.toContain("⚠");
  });
  it("여러 주 처방은 기간 전체에서 겹침을 본다", () => { expect(pastRx([p(5, "다음 주")], T, add(13)).basis.join()).toContain("⚠ 이 기간에"); expect(pastRx([p(5, "다음 주")], T).basis.join()).not.toContain("⚠"); });
  it("끝나는 날이 없거나 운동이 비어도 깨지지 않는다", () => expect(all(pastRx([p(-3, "계속", { to_date: null, items: null })], T))).toContain("03/11~ 계속 (훈련 후): 운동 없음"));
});
