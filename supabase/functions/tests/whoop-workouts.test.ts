// 실행: bun test supabase/functions/tests/whoop-workouts.test.ts   (모두 가상 값)
import { describe, expect, it } from "bun:test";
import { buildWhoopWorkouts } from "../whoop-daily-pull/whoop-workouts.ts";

const M = 60_000;
const w = (o: object = {}, z = [5, 14, 22, 27, 20, 9]) => ({
  id: "a", start: "2030-01-07T01:00:00.000Z", end: "2030-01-07T02:37:00.000Z", timezone_offset: "+09:00", sport_name: "Soccer", score_state: "SCORED",
  score: { strain: 14.1, average_heart_rate: 148, max_heart_rate: 189, percent_recorded: 98,
    zone_durations: Object.fromEntries(["zero", "one", "two", "three", "four", "five"].map((k, i) => [`zone_${k}_milli`, z[i] * M])) }, ...o,
});
const one = (o: object = {}, z?: number[]) => buildWhoopWorkouts([w(o, z)]).rows[0];

describe("WHOOP 활동 → 심박 구간", () => {
  it("구간 시간은 초, 날짜와 시각은 선수 현지", () => {
    expect(one()).toEqual({ external_id: "a", date: "2030-01-07", period: "morning", local_start: "10:00", started_at: "2030-01-07T01:00:00.000Z", ended_at: "2030-01-07T02:37:00.000Z",
      sport: "soccer", zone_sec: [300, 840, 1320, 1620, 1200, 540], avg_hr: 148, max_hr: 189, recorded_pct: 98, strain: 14.1 });
  });
  it("오전·오후는 현지 12시 기준, 이른 아침이 전날로 가지 않는다", () => {
    expect(one({ start: "2030-01-07T03:00:00Z", end: "2030-01-07T04:00:00Z" })).toMatchObject({ period: "afternoon", local_start: "12:00" });
    expect(one({ start: "2030-01-07T03:00:00Z", end: "2030-01-07T04:00:00Z", timezone_offset: "+08:00" })).toMatchObject({ period: "morning", local_start: "11:00" });
    expect(one({ start: "2030-01-06T22:00:00Z", end: "2030-01-06T23:00:00Z" })).toMatchObject({ date: "2030-01-07", local_start: "07:00" });
    expect(one({ timezone_offset: null })).toMatchObject({ local_start: "10:00" });
    expect(one({ timezone_offset: "-05:00" })).toMatchObject({ date: "2030-01-06", period: "afternoon", local_start: "20:00" });
    expect(one({ timezone_offset: "Z" })).toMatchObject({ local_start: "01:00" });
  });
  it("채점 전·구간 없음·심박 없음은 0분으로 저장하지 않되 지우지도 않는다(seen)", () => {
    const r = buildWhoopWorkouts([w({ id: "p", score_state: "PENDING_SCORE", score: null }), w({ id: "n", score: { average_heart_rate: 90 } }), w({ id: "z" }, [0, 0, 0, 0, 0, 0]), w({ id: "e", end: "2030-01-07T01:00:00.000Z" })]);
    expect(r.rows).toEqual([]);
    expect(r.seen).toEqual(["p", "n", "z", "e"]);
  });
  it("하루 두 번 훈련은 두 줄, 같은 id 는 한 줄", () => {
    const r = buildWhoopWorkouts([w(), w(), w({ id: "b", start: "2030-01-07T07:00:00Z", end: "2030-01-07T08:00:00Z" })]);
    expect(r.rows.map((x) => x.period)).toEqual(["morning", "afternoon"]);
  });
  it("심박이 잡힌 비율은 0~1 로 와도 0~100 으로 저장한다", () => {
    const pct = (v: unknown) => one({ score: { ...w().score, percent_recorded: v } }).recorded_pct;
    expect([1, 0.9997, 0.72, 0, 98].map(pct)).toEqual([100, 100, 72, 0, 98]); expect(pct(undefined)).toBeNull();
  });
});
