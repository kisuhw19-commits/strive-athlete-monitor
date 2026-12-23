// InMemoryPlayerDataStore — PlayerDataStore 인메모리 구현.
// 테스트·개발 환경·dry-run 에 사용. 실 DB (bkend.ai) 어댑터는 같은 인터페이스를 비동기로 구현.
//
// upsertDailyInput 시 자동 계산되는 derived:
//   - srpe_au                = computeSrpe(rpe, duration_min)
//   - whoop_day_strain_load  = computeWhoopStrainToLoad(strain, duration, workout_duration)
//                              (duration 이 없으면 B-04 폴백)
//   - wellness_score         = computeWellness(sleep/mood/soreness/stress)
//
// 각 조회 메서드는 end_date 기준 window 내의 날짜별 record 를 긁어 배열화한다.

import {
  computeSrpe,
  computeWellness,
  computeWhoopStrainToLoad,
  type TestFitnessComponent,
} from "@strive/formulas";
import type {
  FullReportFlagSignals,
  FullReportResult,
  HistorySeries,
  PlayerConfig,
} from "../types.js";
import { diffDays, shiftDate, windowDates } from "./date-util.js";
import type {
  DailyInputPayload,
  DailyRecord,
  LatestTestSnapshot,
  PlayerDataStore,
  TestEvent,
} from "./port.js";

function nullable<T>(v: T | null | undefined): T | null {
  return v == null ? null : v;
}

function computeDerived(input: DailyInputPayload): {
  srpe_au: number | null;
  whoop_day_strain_load: number | null;
  wellness_score: number | null;
} {
  const rpe = input.internal_load?.rpe ?? null;
  const dur = input.internal_load?.duration_min ?? null;
  const srpe_au = computeSrpe(rpe, dur);

  let whoop_day_strain_load: number | null = null;
  const strain = input.whoop?.day_strain;
  if (strain != null && Number.isFinite(strain)) {
    try {
      const r = computeWhoopStrainToLoad(
        strain,
        dur,
        input.whoop?.workout_duration_min ?? null,
      );
      whoop_day_strain_load = r.load_au;
    } catch {
      whoop_day_strain_load = null;  // 범위 밖 strain 등
    }
  }

  let wellness_score: number | null = null;
  const w = input.wellness_self_report;
  if (w != null) {
    try {
      wellness_score = computeWellness({
        sleep_hours: w.sleep_hours ?? null,
        mood: w.mood ?? null,
        muscle_soreness: w.muscle_soreness ?? null,
        stress: w.stress ?? null,
      }).score;
    } catch {
      wellness_score = null;
    }
  }

  return { srpe_au, whoop_day_strain_load, wellness_score };
}

export class InMemoryPlayerDataStore implements PlayerDataStore {
  private configs = new Map<string, PlayerConfig>();
  private daily = new Map<string, Map<string, DailyRecord>>();  // playerId → date → record
  private reports = new Map<string, Map<string, FullReportResult>>();
  private tests = new Map<string, TestEvent[]>();

  // ── Config ──
  getPlayerConfig(playerId: string): PlayerConfig | null {
    return this.configs.get(playerId) ?? null;
  }
  upsertPlayerConfig(playerId: string, cfg: PlayerConfig): void {
    this.configs.set(playerId, cfg);
  }

  // ── Daily I/O ──
  upsertDailyInput(playerId: string, date: string, input: DailyInputPayload): void {
    const derived = computeDerived(input);
    const rec: DailyRecord = {
      player_id: playerId,
      date,
      ...input,
      ...derived,
    };
    if (!this.daily.has(playerId)) this.daily.set(playerId, new Map());
    this.daily.get(playerId)!.set(date, rec);
  }
  getDailyInput(playerId: string, date: string): DailyRecord | null {
    return this.daily.get(playerId)?.get(date) ?? null;
  }

  // ── Reports ──
  upsertDailyReport(playerId: string, date: string, report: FullReportResult): void {
    if (!this.reports.has(playerId)) this.reports.set(playerId, new Map());
    this.reports.get(playerId)!.set(date, report);
  }
  getDailyReport(playerId: string, date: string): FullReportResult | null {
    return this.reports.get(playerId)?.get(date) ?? null;
  }

  // ── Series ──
  getHistorySeries(playerId: string, endDate: string, days: number): HistorySeries {
    const dates = windowDates(endDate, days);
    const dailyMap = this.daily.get(playerId);
    const pick = <K extends keyof DailyRecord>(k: K): (DailyRecord[K] | null)[] =>
      dates.map((d) => (dailyMap?.get(d)?.[k] ?? null));

    return {
      internal_duration_min: pick("internal_load" as never).map((v: unknown) =>
        v == null ? null : ((v as { duration_min?: number }).duration_min ?? null),
      ),
      srpe_au: pick("srpe_au") as (number | null)[],
      gps_acd_load: pick("external_load" as never).map((v: unknown) =>
        v == null ? null : ((v as { acd_load?: number }).acd_load ?? null),
      ),
      gps_hsr_sprint: pick("external_load" as never).map((v: unknown) => {
        if (v == null) return null;
        const ext = v as { hsr_distance_m?: number | null; sprint_distance_m?: number | null };
        // 고속 0 m 는 "안 뛴 것" 이지 결측이 아니다. 둘 다 없을 때만 결측 (§5.5 D-07)
        if (ext.hsr_distance_m == null && ext.sprint_distance_m == null) return null;
        return (ext.hsr_distance_m ?? 0) + (ext.sprint_distance_m ?? 0);
      }),
      gps_total_distance: pick("external_load" as never).map((v: unknown) =>
        v == null ? null : ((v as { total_distance_m?: number | null }).total_distance_m ?? null),
      ),
      whoop_day_strain_load: pick("whoop_day_strain_load") as (number | null)[],
      // wearable HRV — hrv_value_ms 가 우선, legacy hrv_rmssd_ms 폴백
      rmssd_history: pick("whoop" as never).map((v: unknown) => {
        if (v == null) return null;
        const w = v as { hrv_value_ms?: number; hrv_rmssd_ms?: number };
        return w.hrv_value_ms ?? w.hrv_rmssd_ms ?? null;
      }),
    };
  }

  getFlagSignals(
    playerId: string,
    endDate: string,
    days: number,
  ): FullReportFlagSignals {
    const dates = windowDates(endDate, days);
    const dailyMap = this.daily.get(playerId);
    const reportsMap = this.reports.get(playerId);

    const sleep_performance_history = dates.map(
      (d) => dailyMap?.get(d)?.whoop?.sleep_performance ?? null,
    );
    const resting_hr_history = dates.map(
      (d) => dailyMap?.get(d)?.whoop?.resting_hr_bpm ?? null,
    );
    const whoop_recovery_history = dates.map(
      (d) => dailyMap?.get(d)?.whoop?.recovery_score ?? null,
    );
    const wellness_score_history = dates.map(
      (d) => dailyMap?.get(d)?.wellness_score ?? null,
    );
    const self_sleep_hours_history = dates.map(
      (d) => dailyMap?.get(d)?.wellness_self_report?.sleep_hours ?? null,
    );

    // HRV daily triggered: 저장된 report 의 flags 에 hrv_insufficient_* 가 아닌 'hrv_low daily' 상응 신호 추출
    // MVP: report 에 flag_today_triggered 가 노출 안 되므로, mean7 < baseline - SWC 를 재평가하기보다
    // 지난 report 의 computed.hrv_vs_baseline_delta 와 hrv_swc_ln 으로 당일 flag 재구성.
    const hrv_daily_triggered_history = dates.map((d) => {
      const r = reportsMap?.get(d);
      if (r == null) return false;
      const delta = r.computed.hrv_vs_baseline_delta;
      const swc = r.computed.hrv_swc_ln;
      if (delta == null || swc == null) return false;
      return delta < -swc;
    });

    // danger bitmap: report 의 flags/aggregated_flags severity=danger OR 당일 input 의 injury_reported
    // (report 가 저장되기 전이어도 injury 는 즉시 bitmap 에 반영돼야 §D-02 트리거가 즉시 동작)
    const danger_days_bitmap = dates.map((d) => {
      const r = reportsMap?.get(d);
      const base = r?.flags.some((f) => f.severity === "danger") ?? false;
      const agg = r?.aggregated_flags.flag_details.some((f) => f.severity === "danger") ?? false;
      const dailyInjury = dailyMap?.get(d)?.injury_reported === true;
      return base || agg || dailyInjury;
    });

    // 당일 단발 신호 (end date 기준)
    const today = dailyMap?.get(endDate);
    return {
      injury_reported: today?.injury_reported,
      nordic_imbalance_pct: nullable(today?.nordic_imbalance_pct),
      is_test_day: today?.is_test_day,
      resting_hr_today: nullable(today?.whoop?.resting_hr_bpm),
      whoop_recovery_today: nullable(today?.whoop?.recovery_score),
      hrv_daily_triggered_history,
      sleep_performance_history,
      resting_hr_history,
      whoop_recovery_history,
      wellness_score_history,
      self_sleep_hours_history,
      danger_days_bitmap,
    };
  }

  // ── Tests ──
  recordTestEvent(event: TestEvent): void {
    if (!this.tests.has(event.player_id)) this.tests.set(event.player_id, []);
    this.tests.get(event.player_id)!.push(event);
  }
  listTestEvents(playerId: string, afterDate?: string): TestEvent[] {
    const arr = this.tests.get(playerId) ?? [];
    if (afterDate == null) return [...arr];
    return arr.filter((e) => e.date >= afterDate);
  }
  hasRecentTestWithin30d(playerId: string, endDate: string): boolean {
    const cutoff = shiftDate(endDate, -30);
    return (this.tests.get(playerId) ?? []).some(
      (e) => e.date >= cutoff && e.date <= endDate,
    );
  }
  getLatestTestSnapshots(
    playerId: string,
    endDate: string,
  ): LatestTestSnapshot[] {
    const arr = (this.tests.get(playerId) ?? []).filter(
      (e) => e.date <= endDate,
    );
    const byType = new Map<TestFitnessComponent["test_type"], TestEvent>();
    const SUPPORTED: TestFitnessComponent["test_type"][] = [
      "CMJ",
      "Nordic",
      "30m_sprint",
      "IMTP",
    ];
    for (const e of arr) {
      if (!SUPPORTED.includes(e.test_type as TestFitnessComponent["test_type"])) continue;
      const prev = byType.get(e.test_type as TestFitnessComponent["test_type"]);
      if (prev == null || prev.date < e.date) {
        byType.set(e.test_type as TestFitnessComponent["test_type"], e);
      }
    }
    // raw_data 에서 "latest_value" 또는 "value" 추출 (호출 측 책임)
    const result: LatestTestSnapshot[] = [];
    for (const [type, ev] of byType) {
      const v = ev.raw_data["latest_value"] ?? ev.raw_data["value"];
      if (typeof v === "number" && Number.isFinite(v)) {
        result.push({
          test_type: type,
          latest_value: v,
          measured_at: ev.date,
        });
      }
    }
    return result;
  }

  // ── Days accumulated ──
  getDaysAccumulated(playerId: string, endDate: string): number {
    const dailyMap = this.daily.get(playerId);
    if (dailyMap == null || dailyMap.size === 0) return 0;
    let earliest: string | null = null;
    for (const d of dailyMap.keys()) {
      if (d > endDate) continue;
      if (earliest == null || d < earliest) earliest = d;
    }
    if (earliest == null) return 0;
    return diffDays(endDate, earliest) + 1;
  }

  // ── RHR baseline ──
  getRestingHrBaseline(
    playerId: string,
    endDate: string,
    windowDays = 14,
  ): number | null {
    // endDate 당일 제외 과거 N일 평균
    const dates = windowDates(shiftDate(endDate, -1), windowDays);
    const dailyMap = this.daily.get(playerId);
    const vals: number[] = [];
    for (const d of dates) {
      const r = dailyMap?.get(d);
      const bpm = r?.whoop?.resting_hr_bpm;
      if (bpm != null && Number.isFinite(bpm) && bpm > 0) vals.push(bpm);
    }
    if (vals.length === 0) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  }
}
