// 실행: bun test supabase/functions/tests/whoop-days.test.ts
import { describe, expect, it } from "bun:test";
import { asleepHours, buildWhoopDays, localDate } from "../whoop-daily-pull/whoop-days.ts";

const H = 3_600_000;
const sleep = (o: object = {}, h = [4, 1.5, 2]) => ({
  id: "s1", cycle_id: 1, nap: false, score_state: "SCORED", timezone_offset: "+09:00",
  start: "2026-12-21T14:30:00.000Z", end: "2026-12-21T22:30:00.000Z", // 23:30 → 07:30 KST
  score: { stage_summary: { total_in_bed_time_milli: 8 * H, total_light_sleep_time_milli: h[0] * H, total_slow_wave_sleep_time_milli: h[1] * H, total_rem_sleep_time_milli: h[2] * H }, sleep_performance_percentage: 88 },
  ...o,
});
const rec = (o: object = {}) => ({ cycle_id: 1, sleep_id: "s1", score_state: "SCORED", created_at: "2026-12-21T22:35:00.000Z", score: { recovery_score: 70, resting_heart_rate: 48, hrv_rmssd_milli: 66.5 }, ...o });
const cyc = (o: object = {}) => ({ id: 1, start: "2026-12-21T14:30:00.000Z", end: "2026-12-22T15:40:00.000Z", timezone_offset: "+09:00", score_state: "SCORED", score: { strain: 14.2, average_heart_rate: 70, kilojoule: 9000 }, ...o });

describe("WHOOP 날짜", () => {
  it("아침 기상(UTC 전날)이 현지 날짜로, 수면·회복·스트레인이 같은 날로 묶인다", () => {
    const d = buildWhoopDays({ recoveries: [rec()], sleeps: [sleep()], cycles: [cyc()] });
    expect([...d.keys()]).toEqual(["2026-12-22"]);
    expect(d.get("2026-12-22")).toMatchObject({ sleep_hours: 7.5, sleep_performance: 88, recovery_score: 70, resting_hr_bpm: 48, hrv_rmssd_ms: 66.5, hrv_sdnn_ms: 66.5, day_strain: 14.2 });
  });
  it("시간대: 말레이시아 +08:00, 음수, Z, 없음", () => {
    expect(localDate("2026-12-21T16:30:00Z", "+08:00")).toBe("2026-12-22");
    expect(localDate("2026-12-21T15:30:00Z", "+08:00")).toBe("2026-12-21");
    expect(localDate("2026-12-22T03:00:00Z", "-05:00")).toBe("2026-12-21");
    expect(localDate("2026-12-21T23:00:00Z", "Z")).toBe("2026-12-21");
    expect(localDate("2026-12-21T23:00:00Z", null)).toBe("2026-12-22");
    expect(localDate("x", "Z")).toBeNull();
  });
  it("낮잠은 밤잠을 덮지 않고, 진행 중인 주기의 스트레인은 저장하지 않는다", () => {
    const nap = sleep({ id: "n", nap: true, end: "2026-12-22T06:00:00.000Z" }, [1, 0, 0]);
    const d = buildWhoopDays({ recoveries: [], sleeps: [nap, sleep()], cycles: [cyc({ end: null, score: { strain: 2 } })] });
    expect(d.get("2026-12-22")!.sleep_hours).toBe(7.5);
    expect(d.get("2026-12-22")!.day_strain).toBeUndefined();
  });
  it("수면이 없으면 주기 시작 + 12시간으로 추정 (자정 전·후 취침 모두 같은 날)", () => {
    for (const start of ["2026-12-21T14:30:00Z", "2026-12-21T17:00:00Z"]) {
      expect([...buildWhoopDays({ recoveries: [rec({ sleep_id: "없음" })], sleeps: [], cycles: [cyc({ start })] }).keys()]).toEqual(["2026-12-22"]);
    }
  });
  it("채점 전·불가 기록은 저장하지 않는다", () => {
    const d = buildWhoopDays({ recoveries: [rec({ score_state: "PENDING_SCORE", score: null })], sleeps: [sleep({ score_state: "UNSCORABLE", score: undefined })], cycles: [cyc({ score_state: "PENDING_SCORE", score: undefined })] });
    expect(d.size).toBe(0);
    expect(asleepHours({})).toBeUndefined();
  });
});
