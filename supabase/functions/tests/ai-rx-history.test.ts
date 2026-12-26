// 실행: bun test supabase/functions/tests/ai-rx-history.test.ts  (값은 모두 지어낸 것이다)
import { describe, expect, it } from "bun:test";
import { gpsDay, gpsHistory, pastRx } from "../ai-prescribe-workout/history.ts";

const T = "2030-03-14", add = (n: number) => new Date(Date.parse(T) + n * 864e5).toISOString().slice(0, 10);
const s = (ad: number | null, o: object = {}) => ({ session_type: "training", total_distance_m: 5000, hsr_distance_m: 200, sprint_distance_m: 50, duration_min: 70, player_load: 400, max_velocity_kmh: 28, accel_b3_efforts: ad == null ? null : Math.floor(ad / 2), decel_b3_efforts: ad == null ? null : Math.ceil(ad / 2), ...o });
const row = (n: number, ...ss: any[]) => ({ date: add(n), gps_sessions: ss });
const run = (gpsRows: any[], o: object = {}) => gpsHistory({ day: T, today: T, after: false, gpsRows, ...o } as any);
const base = [row(-9, s(30)), row(-7, s(30)), row(-5, s(30)), row(-3, s(30))];
const all = (h: any) => [...h.lines, ...h.rules, ...h.basis, ...(h.act ?? [])].join("\n");

const fx: any = Bun.YAML.parse(await Bun.file(new URL("../../../qa/fixtures/extra-workout-accel.yaml", import.meta.url)).text());

describe("고강도 가감속 (명세 §6.5)", () => {
  for (const c of fx.cases)
    it(c.name, () => {
      const h = run([...c.usual.map((v: number, i: number) => row(-9 + i, s(v))), row(-1, s(c.day))]);
      expect(h.act.length > 0).toBe(c.up);
      expect(h.rules.length > 0).toBe(c.up);
    });
  it("근거에 횟수와 평소 대비가 보인다", () => expect(run([...base, row(-1, s(45))]).basis.join("\n")).toContain("고강도 가감속 03/13(어제) 45회: 평소 훈련일 평균 30회의 150% → 늘었음"));
  it("이틀 넘은 기록이면 값만 알리고 양을 줄이지 않는다", () => { const h = run([...base, row(-2, s(60))]); expect(h.basis.join()).toContain("늘었음"); expect(h.rules).toEqual([]); });
  it("경기는 훈련 평균과 비교하지 않는다", () => { const h = run([...base, row(-1, s(80, { session_type: "match" }))]); expect(h.act).toEqual([]); expect(all(h)).toContain("비교할 경기 기록이 부족함(0일"); });
  it("28일보다 오래된 날은 평소에 넣지 않는다", () => expect(run([row(-40, s(10)), row(-35, s(10)), row(-33, s(10)), row(-31, s(10)), row(-1, s(60))]).act).toEqual([]));
  it("훈련 3일 연속 증가를 알리고, 사이의 경기는 건너뛴다", () => {
    const r = [row(-6, s(10)), row(-4, s(20)), row(-3, s(90, { session_type: "match" })), row(-1, s(30))];
    expect(all(run(r))).toContain("3일 연속 증가"); expect(all(run(r))).toContain("03/11 경기 90회");
    expect(all(run([row(-4, s(20)), row(-3, s(20)), row(-1, s(30))]))).not.toContain("연속 증가");
  });
  it("훈련 후에는 그날, 훈련 전에는 전날을 본다", () => {
    const r = [...base, row(-1, s(30)), row(0, s(60))];
    expect(run(r, { after: true }).act.length).toBe(1); expect(run(r).act).toEqual([]);
  });
  it("앞날 처방: 내일이면 오늘이 전날, 사흘 뒤면 줄이지 않는다", () => {
    const r = [...base, row(0, s(60))];
    expect(run(r, { day: add(1) }).act.length).toBe(1); expect(run(r, { day: add(3) }).act).toEqual([]);
  });
});

describe("직전 날 GPS", () => {
  it("오전·오후를 합치고 경기·평소 대비를 함께 보인다", () => {
    const m = row(-20, s(80, { session_type: "match", total_distance_m: 10000, hsr_distance_m: 800, sprint_distance_m: 200, duration_min: 90, max_velocity_kmh: 32 }));
    const t = run([m, ...base, row(-1, s(20), s(10, { max_velocity_kmh: 30 }))]).lines[0];
    expect(t).toContain("(어제) 훈련"); expect(t).toContain("총거리 10000m(경기의 100%, 평소의 200%)"); expect(t).toContain("고속 합계 500m(경기의 50%, 평소의 200%)");
    expect(t).toContain("고강도 가속 15회"); expect(t).toContain("최고속도 30.0km/h(90일 최고의 94%)");
  });
  it("값이 하나라도 없으면 그 합계는 모른다. 0 은 0", () => {
    expect(gpsDay(row(-1, s(20), s(null)))!.ad).toBeNull(); expect(gpsDay(row(-1, s(20), s(null)))!.td).toBe(10000); expect(gpsDay(row(-1, s(0)))!.ad).toBe(0);
  });
  it("사진만 올린 기록은 합계를 지우지 않는다", () => {
    const photo = { session_type: "training", source: "player_image", image_path: "x", total_distance_m: null };
    expect(gpsDay(row(-1, s(20), photo))!.ad).toBe(20); expect(gpsDay(row(-1, photo))).toBeNull();
  });
  it("어제 기록이 없으면 며칠 전인지 밝히고, 7일이 넘으면 쓰지 않는다", () => {
    expect(run([row(-3, s(30))]).lines[0]).toContain("처방일 3일 전 기록이며 그 사이는 GPS 없음(쉬었다고 단정하지 말 것)");
    expect(run([row(-8, s(30))]).lines).toEqual(["- 직전 GPS: 최근 7일 안에 기록 없음"]); expect(run([]).basis).toEqual([]);
  });
  it("0 만 있는 기록도 NaN 이 나오지 않는다", () => { const z = { total_distance_m: 0, hsr_distance_m: 0, sprint_distance_m: 0, max_velocity_kmh: 0 }; expect(all(run([...[-9, -7, -5, -3, -1].map((n) => row(n, s(0, z)))]))).not.toMatch(/NaN|Infinity|undefined|null/); });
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
