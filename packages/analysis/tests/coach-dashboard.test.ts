import { describe, expect, it } from "vitest";
import {
  InMemoryPlayerDataStore,
  buildCoachDashboard,
  runDailyPipeline,
  shiftDate,
} from "../src/index.js";

const TODAY = "2026-11-22";

// 선수 하나를 N일 동안 시드 (최근 14일은 pipeline 호출하여 report 저장)
function seedPlayer(
  store: InMemoryPlayerDataStore,
  playerId: string,
  tierProfile: "T1" | "T2" | "T3" | "T4",
): void {
  for (let i = 27; i >= 0; i--) {
    const date = shiftDate(TODAY, -i);
    const input: Record<string, unknown> = {};
    // 모든 Tier: sRPE 기본
    input.internal_load = { rpe: 6, duration_min: 60 };
    if (tierProfile === "T1") {
      input.external_load = {
        acd_load: 2000,
        hsr_distance_m: 400,
        sprint_distance_m: 150,
      };
      input.whoop = {
        day_strain: 13,
        hrv_rmssd_ms: 40 + (i % 3),
        sleep_performance: 78,
        recovery_score: 70,
        resting_hr_bpm: 55,
      };
    } else if (tierProfile === "T2") {
      input.whoop = {
        day_strain: 12,
        hrv_rmssd_ms: 42,
        sleep_performance: 80,
        recovery_score: 68,
        resting_hr_bpm: 54,
      };
    } else if (tierProfile === "T3") {
      input.wellness_self_report = {
        sleep_hours: 7.5,
        mood: 4,
        muscle_soreness: 2,
        stress: 2,
      };
      // T3 에 테스트 이벤트 필요
      if (i === 5) {
        store.recordTestEvent({
          player_id: playerId,
          date,
          test_type: "CMJ",
          raw_data: { latest_value: 35 },
        });
      }
    }
    // 최근 14일은 pipeline, 그 전은 upsert 만
    if (i <= 13) {
      runDailyPipeline(store, playerId, date, input as never);
    } else {
      store.upsertDailyInput(playerId, date, input as never);
    }
  }
}

describe("buildCoachDashboard — Tier 별 timeseries 조립", () => {
  it("T1 선수 → GPS + WHOOP 모든 metric 시계열 포함", () => {
    const store = new InMemoryPlayerDataStore();
    seedPlayer(store, "T1-player", "T1");
    const d = buildCoachDashboard(store, ["T1-player"], TODAY, { window_days: 14 });
    const p = d.players[0]!;
    expect(p.tier).toBe("T1");
    expect(p.timeseries.dates).toHaveLength(14);
    expect(p.timeseries.srpe_au).toHaveLength(14);
    expect(p.timeseries.acwr_rolling).toHaveLength(14);
    // T1 GPS
    expect(p.timeseries.gps_acd_load).toBeDefined();
    expect(p.timeseries.gps_hsr_sprint).toBeDefined();
    // T1-T2 WHOOP
    expect(p.timeseries.hrv_rmssd).toBeDefined();
    expect(p.timeseries.sleep_performance).toBeDefined();
    expect(p.timeseries.whoop_recovery).toBeDefined();
    expect(p.timeseries.resting_hr).toBeDefined();
    expect(p.timeseries.whoop_day_strain).toBeDefined();
    // T3 전용은 없어야 함
    expect(p.timeseries.wellness_score).toBeUndefined();
    expect(p.timeseries.self_sleep_hours).toBeUndefined();
  });

  it("T2 선수 → WHOOP metric 만, GPS 없음", () => {
    const store = new InMemoryPlayerDataStore();
    seedPlayer(store, "T2-player", "T2");
    const d = buildCoachDashboard(store, ["T2-player"], TODAY, { window_days: 14 });
    const p = d.players[0]!;
    expect(p.tier).toBe("T2");
    expect(p.timeseries.gps_acd_load).toBeUndefined();
    expect(p.timeseries.gps_hsr_sprint).toBeUndefined();
    expect(p.timeseries.hrv_rmssd).toBeDefined();
    expect(p.timeseries.hrv_rmssd!.every((v) => v === 42 || v === null)).toBe(true);
  });

  it("T3 선수 → wellness/self_sleep 만, WHOOP/GPS 없음", () => {
    const store = new InMemoryPlayerDataStore();
    seedPlayer(store, "T3-player", "T3");
    const d = buildCoachDashboard(store, ["T3-player"], TODAY, { window_days: 14 });
    const p = d.players[0]!;
    expect(p.tier).toBe("T3");
    expect(p.timeseries.wellness_score).toBeDefined();
    expect(p.timeseries.self_sleep_hours).toBeDefined();
    expect(p.timeseries.hrv_rmssd).toBeUndefined();
    expect(p.timeseries.gps_acd_load).toBeUndefined();
    // wellness_score 는 저장시 자동 계산된 값
    expect(p.timeseries.wellness_score!.filter((v) => v != null).length).toBeGreaterThan(0);
  });

  it("T4 선수 → sRPE/ACWR/Monotony 만", () => {
    const store = new InMemoryPlayerDataStore();
    seedPlayer(store, "T4-player", "T4");
    const d = buildCoachDashboard(store, ["T4-player"], TODAY, { window_days: 14 });
    const p = d.players[0]!;
    expect(p.tier).toBe("T4");
    expect(p.timeseries.hrv_rmssd).toBeUndefined();
    expect(p.timeseries.gps_acd_load).toBeUndefined();
    expect(p.timeseries.wellness_score).toBeUndefined();
    expect(p.timeseries.srpe_au.every((v) => v === 360 || v == null)).toBe(true);
  });

  it("window_days 옵션 7 → dates 길이 7", () => {
    const store = new InMemoryPlayerDataStore();
    seedPlayer(store, "T1-player", "T1");
    const d = buildCoachDashboard(store, ["T1-player"], TODAY, { window_days: 7 });
    expect(d.players[0]!.timeseries.dates).toHaveLength(7);
  });

  it("report 없는 과거 날짜의 acwr_rolling/monotony_7d 는 null", () => {
    // pipeline 호출 없이 upsert 만 한 선수
    const store = new InMemoryPlayerDataStore();
    for (let i = 27; i >= 0; i--) {
      const date = shiftDate(TODAY, -i);
      store.upsertDailyInput("raw-only", date, {
        internal_load: { rpe: 5, duration_min: 60 },
      });
    }
    // 오늘만 pipeline
    runDailyPipeline(store, "raw-only", TODAY, {
      internal_load: { rpe: 5, duration_min: 60 },
    });
    const d = buildCoachDashboard(store, ["raw-only"], TODAY, { window_days: 14 });
    const acwr = d.players[0]!.timeseries.acwr_rolling;
    // 마지막 (오늘) 만 값이 있고 나머지는 null
    expect(acwr[13]).not.toBeNull();
    expect(acwr.slice(0, 13).every((v) => v === null)).toBe(true);
  });

  it("TeamOverview 집계 필드도 그대로 포함 (window_days 추가)", () => {
    const store = new InMemoryPlayerDataStore();
    seedPlayer(store, "T1-player", "T1");
    const d = buildCoachDashboard(store, ["T1-player"], TODAY, { window_days: 14 });
    expect(d.tier_distribution.T1).toBe(1);
    expect(d.window_days).toBe(14);
    expect(d.players[0]!.status_color).toBeDefined();
    expect(d.players[0]!.flag_types).toBeDefined();
  });

  it("report 가 아예 저장되지 않은 선수는 players 에서 제외", () => {
    const store = new InMemoryPlayerDataStore();
    const d = buildCoachDashboard(store, ["ghost"], TODAY, { window_days: 14 });
    expect(d.players).toHaveLength(0);
    expect(d.player_count).toBe(0);
  });
});