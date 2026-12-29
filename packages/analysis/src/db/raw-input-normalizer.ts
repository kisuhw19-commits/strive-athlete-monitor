// raw-input-normalizer — daily_inputs 원본(payload) → 분석 공식이 읽는 DailyInputPayload 변환.
//
// 왜 필요한가:
//   실제 저장 형식은 앱·시트·워치·GPS 마다 다르고, 공식(@strive/formulas)은 §7.1 표준 입력만 읽는다.
//   이 파일은 "읽는 형식" 만 맞춘다. 공식·임계값은 건드리지 않고, 원본 데이터에도 쓰지 않는다.
//
// 변환 규칙:
//   웨어러블  payload.whoop / apple_health / samsung_health / garmin / oura / wearable → whoop(표준 필드)
//             두 기기 이상이면 WHOOP → Apple → Galaxy 순. 분석에는 한 기기만 사용 (§4.5.6 — 기기가 섞이면 HRV baseline 이 깨짐)
//   GPS       gps_sessions[] (없으면 레거시 gps) 합산 → external_load. 기존 external_load 는 폴백
//             코치 기록과 겹친 선수 기록은 뺀다 (§5.5 D-10, gps-sessions.ts)
//   sRPE      rpe_sessions[] 의 세션별 RPE × 시간 합. 시간이 없으면 같은 period 의 GPS 시간 사용
//   웰니스    시트(1~10, 높을수록 좋음) / 앱(*_1_10, 근육통·스트레스는 높을수록 나쁨) → 1~5 표준 (§5.5 W-01)

import type { FullReportResult, WearableInput } from "../types.js";
import { countedGps } from "../gps-sessions.js";
import { shiftDate } from "./date-util.js";
import type { DailyInputPayload } from "./port.js";

export type RawDailyInputRow = {
  date: string;
  payload: Record<string, unknown> | null;
  injury_reported?: boolean | null;
  nordic_imbalance_pct?: number | null;
  is_test_day?: boolean | null;
};

export type StoredReportRow = { date: string; report: FullReportResult };

// 배열 순서 = 우선순위
export const WEARABLE_SOURCES = [
  "whoop",
  "apple_health",
  "samsung_health",
  "garmin",
  "oura",
  "wearable",
] as const;
export type RawWearableSource = (typeof WEARABLE_SOURCES)[number];

type Obj = Record<string, unknown>;

function obj(v: unknown): Obj | null {
  return v != null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null;
}

function objs(v: unknown): Obj[] {
  return Array.isArray(v) ? v.map(obj).filter((o): o is Obj => o != null) : [];
}

function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

// 전부 null 이면 null — "0" 과 "기록 없음" 을 구분해야 coverage 판정(D-05)이 맞다.
function sumOf(rows: Obj[], key: string): number | null {
  const vals = rows.map((r) => num(r[key])).filter((v): v is number => v != null);
  return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) : null;
}

function maxOf(rows: Obj[], key: string): number | null {
  const vals = rows.map((r) => num(r[key])).filter((v): v is number => v != null);
  return vals.length > 0 ? Math.max(...vals) : null;
}

// ── 웨어러블 ──
export function readWearable(
  payload: Obj | null,
  source: RawWearableSource,
): WearableInput | null {
  const b = obj(payload?.[source]);
  if (b == null) return null;
  const hrv =
    num(b.hrv_value_ms) ?? num(b.hrv_rmssd_ms) ?? num(b.hrv_sdnn_ms) ?? num(b.hrv_ms);
  const rhr = num(b.resting_hr_bpm);
  const strain = num(b.day_strain);
  const out: WearableInput = {
    hrv_value_ms: hrv != null && hrv > 0 ? hrv : null,
    resting_hr_bpm: rhr != null && rhr > 0 ? rhr : null,
    recovery_score: num(b.recovery_score),
    // Day Strain → load 공식(B-04)은 WHOOP 전용 (0~21)
    day_strain:
      source === "whoop" && strain != null && strain >= 0 && strain <= 21 ? strain : null,
    sleep_performance: num(b.sleep_performance),
    workout_duration_min: num(b.workout_duration_min),
  };
  // 실제 지표가 하나도 없으면 기기 데이터 없음으로 본다 (Tier 가 잘못 올라가는 것 방지)
  const hasData =
    out.hrv_value_ms != null ||
    out.resting_hr_bpm != null ||
    out.recovery_score != null ||
    out.day_strain != null ||
    out.sleep_performance != null;
  return hasData ? { ...out, source } : null;
}

// 최근 7일에 기록이 있는 기기 중 우선순위가 가장 높은 것 (§4.5.6).
// 최근 기록이 없으면 마지막으로 쓴 기기 — 예전에 쓰던 WHOOP 때문에 지금 쓰는 기기가 무시되지 않게 한다.
export function pickWearableSource(
  rows: ReadonlyArray<RawDailyInputRow>,
  endDate: string,
): RawWearableSource | null {
  const lastUsed = WEARABLE_SOURCES.map((source) => ({
    source,
    date: rows
      .filter((r) => r.date <= endDate && readWearable(obj(r.payload), source) != null)
      .map((r) => r.date)
      .sort()
      .pop(),
  })).filter((x): x is { source: RawWearableSource; date: string } => x.date != null);
  const since = shiftDate(endDate, -6);
  const recent = lastUsed.find((x) => x.date >= since);
  if (recent != null) return recent.source;
  return [...lastUsed].sort((a, b) => (a.date < b.date ? 1 : -1))[0]?.source ?? null;
}

// ── 웰니스 → 1~5 표준 (방향: mood 높을수록 좋음, muscle_soreness·stress 높을수록 나쁨) ──
const tenToFive = (v: number | null): number | null =>
  v == null || v < 1 || v > 10 ? null : 1 + ((v - 1) * 4) / 9;
const flipTen = (v: number | null): number | null => (v == null ? null : 11 - v);
const oneToFive = (v: number | null): number | null =>
  v == null || v < 1 || v > 5 ? null : v;

function normalizeWellness(payload: Obj): DailyInputPayload["wellness_self_report"] {
  const w = obj(payload.wellness_self_report);
  if (w == null) return null;
  const sleep_hours = num(w.sleep_hours);
  let mood: number | null;
  let muscle_soreness: number | null;
  let stress: number | null;
  const isApp = "mood_1_10" in w || "soreness_1_10" in w || "stress_1_10" in w;
  // source 표기가 없던 초기 시트 데이터는 total 유무로 구분한다 (웹 폼은 total 이 없음)
  if (w.source === "google_sheets_webapp" || (!isApp && num(w.total) != null)) {
    // 시트의 sleep 은 "수면 질" 점수라 시간으로 바꾸지 않는다.
    mood = tenToFive(num(w.mood));
    muscle_soreness = tenToFive(flipTen(num(w.muscle_soreness)));
    stress = tenToFive(flipTen(num(w.stress)));
  } else if (isApp) {
    mood = tenToFive(num(w.mood_1_10));
    muscle_soreness = tenToFive(num(w.soreness_1_10));
    stress = tenToFive(num(w.stress_1_10));
  } else {
    mood = oneToFive(num(w.mood));
    muscle_soreness = oneToFive(num(w.muscle_soreness));
    stress = oneToFive(num(w.stress));
  }
  if ([sleep_hours, mood, muscle_soreness, stress].every((v) => v == null)) return null;
  return { sleep_hours, mood, muscle_soreness, stress };
}

// ── GPS + 세션 부하 ──
function normalizeLoad(
  payload: Obj,
): Pick<DailyInputPayload, "internal_load" | "external_load"> {
  const sessions = objs(payload.gps_sessions);
  const legacy = obj(payload.gps);
  const gps = countedGps(sessions.length > 0 ? sessions : legacy != null ? [legacy] : []);
  const ext = obj(payload.external_load);

  const external = {
    session_duration_min: sumOf(gps, "duration_min") ?? num(ext?.session_duration_min),
    total_distance_m: sumOf(gps, "total_distance_m") ?? num(ext?.total_distance_m),
    hsr_distance_m: sumOf(gps, "hsr_distance_m") ?? num(ext?.hsr_distance_m),
    sprint_distance_m: sumOf(gps, "sprint_distance_m") ?? num(ext?.sprint_distance_m),
    peak_velocity_kmh: maxOf(gps, "max_velocity_kmh") ?? num(ext?.peak_velocity_kmh),
    acd_load: num(ext?.acd_load), // Player Load 는 ACD Load 와 다른 지표라 대입하지 않는다
  };
  const hasExternal =
    external.total_distance_m != null ||
    external.hsr_distance_m != null ||
    external.sprint_distance_m != null ||
    external.acd_load != null;

  const internal = obj(payload.internal_load);
  const session = obj(payload.session);
  // GPS 가 잰 시간을 선수가 넣은 시간보다 먼저 쓴다. 선수는 GPS 가 없을 때만 시간을 넣는데, 나중에 GPS 가 올라올 수 있다
  const gpsMin = (period: unknown): number | null =>
    period != null ? sumOf(gps.filter((g) => g.period === period), "duration_min") : null;
  const entered = num(internal?.duration_min) ?? num(session?.duration_min);
  const dayDuration =
    entered != null
      ? gpsMin(internal?.session_period ?? session?.session_period) ?? entered
      : external.session_duration_min;
  const dayRpe = num(internal?.rpe) ?? num(session?.rpe);

  // 오전·오후를 따로 입력했으면 세션별 RPE × 시간을 더한 뒤, 총 시간으로 나눈 평균 RPE 로 표현한다.
  const rated = objs(payload.rpe_sessions).filter((s) => num(s.rpe) != null);
  let rpe = dayRpe;
  let duration = dayDuration;
  if (rated.length > 1) {
    const parts = rated.map((s) => ({
      rpe: num(s.rpe)!,
      min: gpsMin(s.period) ?? num(s.duration_min),
    }));
    if (parts.every((p) => p.min != null && p.min > 0)) {
      const total = parts.reduce((a, p) => a + p.min!, 0);
      duration = total;
      rpe = parts.reduce((a, p) => a + p.rpe * p.min!, 0) / total;
    }
  }

  return {
    internal_load: rpe != null || duration != null ? { rpe, duration_min: duration } : null,
    external_load: hasExternal ? external : null,
  };
}

export function normalizeDailyInput(
  row: RawDailyInputRow,
  source: RawWearableSource | null,
): DailyInputPayload {
  const payload = obj(row.payload) ?? {};
  return {
    ...normalizeLoad(payload),
    whoop: source != null ? readWearable(payload, source) : null,
    wellness_self_report: normalizeWellness(payload),
    injury_reported: row.injury_reported === true,
    nordic_imbalance_pct: num(row.nordic_imbalance_pct),
    is_test_day: row.is_test_day === true,
  };
}
