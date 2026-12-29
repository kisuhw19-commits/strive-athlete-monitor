// 자동 생성 — 직접 고치지 않는다. packages/analysis/scripts/build-acwr-table.ts 참고
(function () {
function computeSrpe(rpe, duration_min) {
  if (rpe == null || duration_min == null)
    return null;
  return rpe * duration_min;
}
var LAMBDA_A = 2 / 8;
var LAMBDA_C = 2 / 29;
var ACUTE_MISSING_LIMIT = 3;
var CHRONIC_MISSING_RATIO = 1 / 4;
function computeAcwr(loads_history) {
  const d = loads_history.length;
  const emptyResult = {
    d,
    missing_7: 0,
    acute_7_sum: null,
    chronic_daily_avg: null,
    acwr_rolling: null,
    acwr_ewma: null,
    ewma_a: null,
    ewma_c: null,
    confidence_adjust: 0,
    flags: []
  };
  if (d < 14)
    return emptyResult;
  const acuteSlice = loads_history.slice(d - 7, d);
  const acuteMissing = acuteSlice.filter((v) => v == null).length;
  if (acuteMissing >= ACUTE_MISSING_LIMIT) {
    return {
      ...emptyResult,
      missing_7: acuteMissing,
      flags: [
        {
          type: "acwr_missing_acute",
          severity: "warn",
          evidence: { missing_days: acuteMissing }
        }
      ]
    };
  }
  const acute_7_sum = acuteSlice.reduce((acc, v) => acc + (v ?? 0), 0);
  const chronicLen = Math.min(d, 28);
  const chronicSlice = loads_history.slice(d - chronicLen, d);
  const chronicMissing = chronicSlice.filter((v) => v == null).length;
  if (chronicMissing > chronicLen * CHRONIC_MISSING_RATIO) {
    return {
      ...emptyResult,
      missing_7: acuteMissing,
      flags: [
        {
          type: "acwr_missing_chronic",
          severity: "warn",
          evidence: { missing_days: chronicMissing, chronic_window_days: chronicLen }
        }
      ]
    };
  }
  const chronic_sum = chronicSlice.reduce((acc, v) => acc + (v ?? 0), 0);
  if (chronic_sum === 0) {
    return {
      ...emptyResult,
      missing_7: acuteMissing,
      acute_7_sum,
      chronic_daily_avg: 0,
      flags: [
        {
          type: "acwr_chronic_zero",
          severity: "warn",
          evidence: { chronic_window_days: chronicLen }
        }
      ]
    };
  }
  const chronic_daily_avg = chronic_sum / (chronicLen - chronicMissing);
  const acwr_rolling = acute_7_sum / (7 - acuteMissing) / chronic_daily_avg;
  const seedSlice = loads_history.slice(0, 7);
  const seedValid = seedSlice.filter((v) => v != null);
  const seed = seedValid.length > 0 ? seedValid.reduce((a, b) => a + b, 0) / seedValid.length : loads_history.find((v) => v != null) ?? 0;
  let ewma_a = seed;
  let ewma_c = seed;
  for (let t = 7;t < d; t++) {
    const load_t = loads_history[t];
    if (load_t == null)
      continue;
    ewma_a = LAMBDA_A * load_t + (1 - LAMBDA_A) * ewma_a;
    ewma_c = LAMBDA_C * load_t + (1 - LAMBDA_C) * ewma_c;
  }
  const acwr_ewma = ewma_c === 0 ? null : ewma_a / ewma_c;
  const confidence_adjust = d < 28 ? -1 : 0;
  const flags = d < 28 ? [
    {
      type: "acwr_partial_history",
      severity: "info",
      evidence: { d, required: 28 }
    }
  ] : [];
  return {
    d,
    missing_7: acuteMissing,
    acute_7_sum,
    chronic_daily_avg,
    acwr_rolling,
    acwr_ewma,
    ewma_a,
    ewma_c,
    confidence_adjust,
    flags
  };
}
function computeWhoopStrainToLoad(day_strain, duration_min, workout_duration_min) {
  if (!Number.isFinite(day_strain) || day_strain < 0 || day_strain > 21) {
    throw new Error(`computeWhoopStrainToLoad: day_strain must be in [0, 21] (got ${day_strain})`);
  }
  let duration_min_used;
  let duration_source;
  let confidence_adjust = 0;
  if (duration_min != null && duration_min > 0) {
    duration_min_used = duration_min;
    duration_source = "input";
  } else if (workout_duration_min != null && workout_duration_min > 0) {
    duration_min_used = workout_duration_min;
    duration_source = "workout_sum";
  } else {
    duration_min_used = 60;
    duration_source = "default_60min";
    confidence_adjust = -1;
  }
  const load_au = day_strain / 21 * 100 * (duration_min_used / 60);
  return { load_au, duration_min_used, duration_source, confidence_adjust };
}
function binSleep(hours) {
  if (hours == null || !Number.isFinite(hours) || hours < 0)
    return null;
  if (hours < 5)
    return 1;
  if (hours < 6)
    return 2;
  if (hours < 7)
    return 3;
  if (hours < 8)
    return 4;
  return 5;
}
function assertLikert1to5(name, v) {
  if (v == null)
    return null;
  if (!Number.isFinite(v) || v < 1 || v > 5) {
    throw new Error(`computeWellness: ${name} must be in [1, 5] (got ${v})`);
  }
  return v;
}
function computeWellness(inputs) {
  const sleep = binSleep(inputs.sleep_hours);
  const mood = assertLikert1to5("mood", inputs.mood);
  const soreness_raw = assertLikert1to5("muscle_soreness", inputs.muscle_soreness);
  const stress_raw = assertLikert1to5("stress", inputs.stress);
  const soreness = soreness_raw == null ? null : 6 - soreness_raw;
  const stress = stress_raw == null ? null : 6 - stress_raw;
  const normalized_scores = { sleep, mood, muscle_soreness: soreness, stress };
  const responded = [sleep, mood, soreness, stress].filter((v) => v != null);
  if (responded.length < 2) {
    return { score: null, responded_count: responded.length, normalized_scores };
  }
  const score = responded.reduce((acc, v) => acc + (v - 1) / 4, 0) / responded.length * 100;
  return { score, responded_count: responded.length, normalized_scores };
}
function parseYmd(d) {
  const [y, m, day] = d.split("-").map((s) => parseInt(s, 10));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(day)) {
    throw new Error(`invalid YYYY-MM-DD: ${d}`);
  }
  return new Date(Date.UTC(y, m - 1, day));
}
function toYmd(dt) {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function shiftDate(base, offsetDays) {
  const dt = parseYmd(base);
  dt.setUTCDate(dt.getUTCDate() + offsetDays);
  return toYmd(dt);
}
function diffDays(laterDate, earlierDate) {
  const a = parseYmd(laterDate).getTime();
  const b = parseYmd(earlierDate).getTime();
  return Math.round((a - b) / (1000 * 60 * 60 * 24));
}
function windowDates(endDate, days) {
  if (days <= 0)
    return [];
  const list = [];
  for (let i = days - 1;i >= 0; i--) {
    list.push(shiftDate(endDate, -i));
  }
  return list;
}

var WINDOW_DAYS = 28;
function prepareAcwrSeries(series, date, restDays, trimStart = false) {
  const first = series.findIndex((v) => v != null && v > 0);
  const start = trimStart ? first === -1 ? series.length : first : 0;
  const filled = series.map((v, i) => v ?? (restDays?.[i] ? 0 : null)).slice(start);
  const shifted = filled.length > 0 && filled[filled.length - 1] == null;
  const values = (shifted ? filled.slice(0, -1) : filled).slice(-WINDOW_DAYS);
  return {
    values,
    as_of: shifted ? shiftDate(date, -1) : date,
    days: first === -1 ? 0 : values.length
  };
}
var NOT_TRAINING = new Set(["other", "travel"]);
var mondayOf = (d) => {
  const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
  return shiftDate(d, -((dow + 6) % 7));
};
function restDaysFromSchedule(entries, dates) {
  const byDate = new Map;
  const plannedWeeks = new Set;
  for (const e of entries) {
    if (NOT_TRAINING.has(e.type))
      continue;
    byDate.set(e.date, [...byDate.get(e.date) ?? [], e]);
    if (e.type !== "rest" && e.type !== "match")
      plannedWeeks.add(mondayOf(e.date));
  }
  return dates.map((d) => {
    const all = byDate.get(d);
    if (all == null)
      return plannedWeeks.has(mondayOf(d));
    const own = all.filter((e) => e.individual);
    return (own.length > 0 ? own : all).every((e) => e.type === "rest");
  });
}

function nullable(v) {
  return v == null ? null : v;
}
function computeDerived(input) {
  const rpe = input.internal_load?.rpe ?? null;
  const dur = input.internal_load?.duration_min ?? null;
  const srpe_au = computeSrpe(rpe, dur);
  let whoop_day_strain_load = null;
  const strain = input.whoop?.day_strain;
  if (strain != null && Number.isFinite(strain)) {
    try {
      const r = computeWhoopStrainToLoad(strain, dur, input.whoop?.workout_duration_min ?? null);
      whoop_day_strain_load = r.load_au;
    } catch {
      whoop_day_strain_load = null;
    }
  }
  let wellness_score = null;
  const w = input.wellness_self_report;
  if (w != null) {
    try {
      wellness_score = computeWellness({
        sleep_hours: w.sleep_hours ?? null,
        mood: w.mood ?? null,
        muscle_soreness: w.muscle_soreness ?? null,
        stress: w.stress ?? null
      }).score;
    } catch {
      wellness_score = null;
    }
  }
  return { srpe_au, whoop_day_strain_load, wellness_score };
}

class InMemoryPlayerDataStore {
  configs = new Map;
  daily = new Map;
  reports = new Map;
  tests = new Map;
  getPlayerConfig(playerId) {
    return this.configs.get(playerId) ?? null;
  }
  upsertPlayerConfig(playerId, cfg) {
    this.configs.set(playerId, cfg);
  }
  upsertDailyInput(playerId, date, input) {
    const derived = computeDerived(input);
    const rec = {
      player_id: playerId,
      date,
      ...input,
      ...derived
    };
    if (!this.daily.has(playerId))
      this.daily.set(playerId, new Map);
    this.daily.get(playerId).set(date, rec);
  }
  getDailyInput(playerId, date) {
    return this.daily.get(playerId)?.get(date) ?? null;
  }
  upsertDailyReport(playerId, date, report) {
    if (!this.reports.has(playerId))
      this.reports.set(playerId, new Map);
    this.reports.get(playerId).set(date, report);
  }
  getDailyReport(playerId, date) {
    return this.reports.get(playerId)?.get(date) ?? null;
  }
  getHistorySeries(playerId, endDate, days) {
    const dates = windowDates(endDate, days);
    const dailyMap = this.daily.get(playerId);
    const pick = (k) => dates.map((d) => dailyMap?.get(d)?.[k] ?? null);
    return {
      internal_duration_min: pick("internal_load").map((v) => v == null ? null : v.duration_min ?? null),
      srpe_au: pick("srpe_au"),
      gps_acd_load: pick("external_load").map((v) => v == null ? null : v.acd_load ?? null),
      gps_hsr_sprint: pick("external_load").map((v) => {
        if (v == null)
          return null;
        const ext = v;
        if (ext.hsr_distance_m == null && ext.sprint_distance_m == null)
          return null;
        return (ext.hsr_distance_m ?? 0) + (ext.sprint_distance_m ?? 0);
      }),
      gps_total_distance: pick("external_load").map((v) => v == null ? null : v.total_distance_m ?? null),
      whoop_day_strain_load: pick("whoop_day_strain_load"),
      rmssd_history: pick("whoop").map((v) => {
        if (v == null)
          return null;
        const w = v;
        return w.hrv_value_ms ?? w.hrv_rmssd_ms ?? null;
      })
    };
  }
  getFlagSignals(playerId, endDate, days) {
    const dates = windowDates(endDate, days);
    const dailyMap = this.daily.get(playerId);
    const reportsMap = this.reports.get(playerId);
    const sleep_performance_history = dates.map((d) => dailyMap?.get(d)?.whoop?.sleep_performance ?? null);
    const resting_hr_history = dates.map((d) => dailyMap?.get(d)?.whoop?.resting_hr_bpm ?? null);
    const whoop_recovery_history = dates.map((d) => dailyMap?.get(d)?.whoop?.recovery_score ?? null);
    const wellness_score_history = dates.map((d) => dailyMap?.get(d)?.wellness_score ?? null);
    const self_sleep_hours_history = dates.map((d) => dailyMap?.get(d)?.wellness_self_report?.sleep_hours ?? null);
    const hrv_daily_triggered_history = dates.map((d) => {
      const r = reportsMap?.get(d);
      if (r == null)
        return false;
      const delta = r.computed.hrv_vs_baseline_delta;
      const swc = r.computed.hrv_swc_ln;
      if (delta == null || swc == null)
        return false;
      return delta < -swc;
    });
    const danger_days_bitmap = dates.map((d) => {
      const r = reportsMap?.get(d);
      const base = r?.flags.some((f) => f.severity === "danger") ?? false;
      const agg = r?.aggregated_flags.flag_details.some((f) => f.severity === "danger") ?? false;
      const dailyInjury = dailyMap?.get(d)?.injury_reported === true;
      return base || agg || dailyInjury;
    });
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
      danger_days_bitmap
    };
  }
  recordTestEvent(event) {
    if (!this.tests.has(event.player_id))
      this.tests.set(event.player_id, []);
    this.tests.get(event.player_id).push(event);
  }
  listTestEvents(playerId, afterDate) {
    const arr = this.tests.get(playerId) ?? [];
    if (afterDate == null)
      return [...arr];
    return arr.filter((e) => e.date >= afterDate);
  }
  hasRecentTestWithin30d(playerId, endDate) {
    const cutoff = shiftDate(endDate, -30);
    return (this.tests.get(playerId) ?? []).some((e) => e.date >= cutoff && e.date <= endDate);
  }
  getLatestTestSnapshots(playerId, endDate) {
    const arr = (this.tests.get(playerId) ?? []).filter((e) => e.date <= endDate);
    const byType = new Map;
    const SUPPORTED = [
      "CMJ",
      "Nordic",
      "30m_sprint",
      "IMTP"
    ];
    for (const e of arr) {
      if (!SUPPORTED.includes(e.test_type))
        continue;
      const prev = byType.get(e.test_type);
      if (prev == null || prev.date < e.date) {
        byType.set(e.test_type, e);
      }
    }
    const result = [];
    for (const [type, ev] of byType) {
      const v = ev.raw_data["latest_value"] ?? ev.raw_data["value"];
      if (typeof v === "number" && Number.isFinite(v)) {
        result.push({
          test_type: type,
          latest_value: v,
          measured_at: ev.date
        });
      }
    }
    return result;
  }
  getDaysAccumulated(playerId, endDate) {
    const dailyMap = this.daily.get(playerId);
    if (dailyMap == null || dailyMap.size === 0)
      return 0;
    let earliest = null;
    for (const d of dailyMap.keys()) {
      if (d > endDate)
        continue;
      if (earliest == null || d < earliest)
        earliest = d;
    }
    if (earliest == null)
      return 0;
    return diffDays(endDate, earliest) + 1;
  }
  getRestingHrBaseline(playerId, endDate, windowDays = 14) {
    const dates = windowDates(shiftDate(endDate, -1), windowDays);
    const dailyMap = this.daily.get(playerId);
    const vals = [];
    for (const d of dates) {
      const r = dailyMap?.get(d);
      const bpm = r?.whoop?.resting_hr_bpm;
      if (bpm != null && Number.isFinite(bpm) && bpm > 0)
        vals.push(bpm);
    }
    if (vals.length === 0)
      return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  }
}

var KEYS = ["total_distance_m", "hsr_distance_m", "sprint_distance_m", "accel_b3_efforts", "decel_b3_efforts", "max_velocity_kmh", "duration_min"];
var num = (v) => v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
var byPlayer = (s) => String(s.source ?? "").startsWith("player_");
function sameValues(a, b) {
  if (num(a.total_distance_m) == null || num(b.total_distance_m) == null)
    return false;
  return KEYS.every((k) => {
    const x = num(a[k]), y = num(b[k]);
    return x == null || y == null || Math.abs(x - y) <= 0.5;
  });
}
function countedGps(sessions) {
  const coach = sessions.filter((s) => !byPlayer(s));
  return sessions.filter((s) => !byPlayer(s) || !coach.some((c) => s.period && c.period ? s.period === c.period : sameValues(s, c)));
}

function obj(v) {
  return v != null && typeof v === "object" && !Array.isArray(v) ? v : null;
}
function objs(v) {
  return Array.isArray(v) ? v.map(obj).filter((o) => o != null) : [];
}
function num2(v) {
  if (typeof v === "number")
    return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
function sumOf(rows, key) {
  const vals = rows.map((r) => num2(r[key])).filter((v) => v != null);
  return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) : null;
}
function maxOf(rows, key) {
  const vals = rows.map((r) => num2(r[key])).filter((v) => v != null);
  return vals.length > 0 ? Math.max(...vals) : null;
}
function readWearable(payload, source) {
  const b = obj(payload?.[source]);
  if (b == null)
    return null;
  const hrv = num2(b.hrv_value_ms) ?? num2(b.hrv_rmssd_ms) ?? num2(b.hrv_sdnn_ms) ?? num2(b.hrv_ms);
  const rhr = num2(b.resting_hr_bpm);
  const strain = num2(b.day_strain);
  const out = {
    hrv_value_ms: hrv != null && hrv > 0 ? hrv : null,
    resting_hr_bpm: rhr != null && rhr > 0 ? rhr : null,
    recovery_score: num2(b.recovery_score),
    day_strain: source === "whoop" && strain != null && strain >= 0 && strain <= 21 ? strain : null,
    sleep_performance: num2(b.sleep_performance),
    workout_duration_min: num2(b.workout_duration_min)
  };
  const hasData = out.hrv_value_ms != null || out.resting_hr_bpm != null || out.recovery_score != null || out.day_strain != null || out.sleep_performance != null;
  return hasData ? { ...out, source } : null;
}
var tenToFive = (v) => v == null || v < 1 || v > 10 ? null : 1 + (v - 1) * 4 / 9;
var flipTen = (v) => v == null ? null : 11 - v;
var oneToFive = (v) => v == null || v < 1 || v > 5 ? null : v;
function normalizeWellness(payload) {
  const w = obj(payload.wellness_self_report);
  if (w == null)
    return null;
  const sleep_hours = num2(w.sleep_hours);
  let mood;
  let muscle_soreness;
  let stress;
  const isApp = "mood_1_10" in w || "soreness_1_10" in w || "stress_1_10" in w;
  if (w.source === "google_sheets_webapp" || !isApp && num2(w.total) != null) {
    mood = tenToFive(num2(w.mood));
    muscle_soreness = tenToFive(flipTen(num2(w.muscle_soreness)));
    stress = tenToFive(flipTen(num2(w.stress)));
  } else if (isApp) {
    mood = tenToFive(num2(w.mood_1_10));
    muscle_soreness = tenToFive(num2(w.soreness_1_10));
    stress = tenToFive(num2(w.stress_1_10));
  } else {
    mood = oneToFive(num2(w.mood));
    muscle_soreness = oneToFive(num2(w.muscle_soreness));
    stress = oneToFive(num2(w.stress));
  }
  if ([sleep_hours, mood, muscle_soreness, stress].every((v) => v == null))
    return null;
  return { sleep_hours, mood, muscle_soreness, stress };
}
function normalizeLoad(payload) {
  const sessions = objs(payload.gps_sessions);
  const legacy = obj(payload.gps);
  const gps = countedGps(sessions.length > 0 ? sessions : legacy != null ? [legacy] : []);
  const ext = obj(payload.external_load);
  const external = {
    session_duration_min: sumOf(gps, "duration_min") ?? num2(ext?.session_duration_min),
    total_distance_m: sumOf(gps, "total_distance_m") ?? num2(ext?.total_distance_m),
    hsr_distance_m: sumOf(gps, "hsr_distance_m") ?? num2(ext?.hsr_distance_m),
    sprint_distance_m: sumOf(gps, "sprint_distance_m") ?? num2(ext?.sprint_distance_m),
    peak_velocity_kmh: maxOf(gps, "max_velocity_kmh") ?? num2(ext?.peak_velocity_kmh),
    acd_load: num2(ext?.acd_load)
  };
  const hasExternal = external.total_distance_m != null || external.hsr_distance_m != null || external.sprint_distance_m != null || external.acd_load != null;
  const internal = obj(payload.internal_load);
  const session = obj(payload.session);
  const gpsMin = (period) => period != null ? sumOf(gps.filter((g) => g.period === period), "duration_min") : null;
  const entered = num2(internal?.duration_min) ?? num2(session?.duration_min);
  const dayDuration = entered != null ? gpsMin(internal?.session_period ?? session?.session_period) ?? entered : external.session_duration_min;
  const dayRpe = num2(internal?.rpe) ?? num2(session?.rpe);
  const rated = objs(payload.rpe_sessions).filter((s) => num2(s.rpe) != null);
  let rpe = dayRpe;
  let duration = dayDuration;
  if (rated.length > 1) {
    const parts = rated.map((s) => ({
      rpe: num2(s.rpe),
      min: gpsMin(s.period) ?? num2(s.duration_min)
    }));
    if (parts.every((p) => p.min != null && p.min > 0)) {
      const total = parts.reduce((a, p) => a + p.min, 0);
      duration = total;
      rpe = parts.reduce((a, p) => a + p.rpe * p.min, 0) / total;
    }
  }
  return {
    internal_load: rpe != null || duration != null ? { rpe, duration_min: duration } : null,
    external_load: hasExternal ? external : null
  };
}
function normalizeDailyInput(row, source) {
  const payload = obj(row.payload) ?? {};
  return {
    ...normalizeLoad(payload),
    whoop: source != null ? readWearable(payload, source) : null,
    wellness_self_report: normalizeWellness(payload),
    injury_reported: row.injury_reported === true,
    nordic_imbalance_pct: num2(row.nordic_imbalance_pct),
    is_test_day: row.is_test_day === true
  };
}

var MIN_DAYS = 14;
var HISTORY_DAYS = 56;
var METRICS = { total_distance: "gps_total_distance", hsr_total: "gps_hsr_sprint", srpe: "srpe_au" };
var historyFrom = (today, days) => windowDates(today, HISTORY_DAYS + days - 1)[0];
function acwrTable(rows, schedule, today, days = 14) {
  const mem = new InMemoryPlayerDataStore;
  for (const r of rows)
    mem.upsertDailyInput("p", r.date, normalizeDailyInput(r, null));
  const out = { total_distance: [], hsr_total: [], srpe: [] };
  for (const date of windowDates(today, days)) {
    const history = mem.getHistorySeries("p", date, HISTORY_DAYS);
    const dates = windowDates(date, HISTORY_DAYS);
    const rest = restDaysFromSchedule(schedule, dates).map((r, i) => {
      const d = mem.getDailyInput("p", dates[i]);
      return r && d?.internal_load == null && d?.external_load == null;
    });
    const last = dates.length - 1;
    for (const metric of Object.keys(METRICS)) {
      const series = history[METRICS[metric]] ?? [];
      const load = series[last] ?? null;
      const missing = load == null && !rest[last] && date !== today;
      const s = prepareAcwrSeries(series, date, missing ? rest.map((r, i) => r || i === last) : rest, true);
      const values = missing && s.values.length > 0 ? [...s.values.slice(0, -1), null] : s.values;
      const r = computeAcwr(values);
      out[metric].push({ date, acwr: r.acwr_ewma, ewma7: r.ewma_a, ewma28: r.ewma_c, load, rest: rest[last], as_of: s.as_of, missing: r.missing_7, days: s.days, zero: s.days === 0 && series.some((v) => v != null) });
    }
  }
  return out;
}
window.StriveAcwr = { acwrTable, historyFrom, MIN_DAYS };
})();
