// 자동 생성 — 직접 고치지 않는다. build.ts 참고
// deno-lint-ignore-file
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

function computeSrpe(rpe, duration_min) {
  if (rpe == null || duration_min == null)
    return null;
  return rpe * duration_min;
}
function computeMonotony(daily_loads_7d) {
  if (daily_loads_7d.length !== 7) {
    throw new Error(`computeMonotony: expected 7 days, got ${daily_loads_7d.length}`);
  }
  const missing = daily_loads_7d.filter((v) => v == null).length;
  if (missing >= 3) {
    return { sum: 0, mean: 0, sd: 0, monotony: null, strain: null, flags: [] };
  }
  const loads = daily_loads_7d.map((v) => v ?? 0);
  const sum = loads.reduce((a, b) => a + b, 0);
  const mean = sum / 7;
  const variance = loads.reduce((acc, v) => acc + (v - mean) ** 2, 0) / 7;
  const sd = Math.sqrt(variance);
  if (sum === 0) {
    return { sum: 0, mean: 0, sd: 0, monotony: null, strain: 0, flags: [] };
  }
  if (sd === 0 && mean > 0) {
    return {
      sum,
      mean,
      sd: 0,
      monotony: null,
      strain: null,
      flags: [
        {
          type: "monotony_high",
          severity: "warn",
          evidence: { reason: "sd_zero" }
        }
      ]
    };
  }
  const monotony = mean / sd;
  const strain = sum * monotony;
  const flags = [];
  if (monotony > 2) {
    flags.push({
      type: "monotony_high",
      severity: "warn",
      evidence: { reason: "exceeds_threshold" }
    });
  }
  return { sum, mean, sd, monotony, strain, flags };
}
var LAMBDA_A = 2 / 8;
var LAMBDA_C = 2 / 29;
var ACUTE_MISSING_LIMIT = 3;
var CHRONIC_MISSING_RATIO = 1 / 4;
var DUAL_MISMATCH_THRESHOLD_PCT = 30;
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
function computeDualAcwrDiscrepancy(acwr_a, acwr_b, threshold_pct = DUAL_MISMATCH_THRESHOLD_PCT) {
  if (acwr_a < 0 || acwr_b < 0) {
    throw new Error(`computeDualAcwrDiscrepancy: ACWR must be non-negative (got ${acwr_a}, ${acwr_b})`);
  }
  const maxVal = Math.max(acwr_a, acwr_b);
  if (maxVal === 0) {
    return {
      discrepancy_pct: 0,
      flag_triggered: false,
      threshold_used: threshold_pct,
      flags: []
    };
  }
  const discrepancy_pct = Math.abs(acwr_a - acwr_b) / maxVal * 100;
  const flag_triggered = discrepancy_pct > threshold_pct;
  return {
    discrepancy_pct,
    flag_triggered,
    threshold_used: threshold_pct,
    flags: flag_triggered ? [
      {
        type: "dual_acwr_mismatch",
        severity: "warn",
        evidence: {
          discrepancy_pct,
          threshold_pct
        }
      }
    ] : []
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
var WEIGHTS = {
  z1: 1,
  z2: 2,
  z3: 3,
  z4: 4,
  z5: 5
};
var ZONE_CUTOFFS_PCT = [
  { min: 50, key: "z1" },
  { min: 60, key: "z2" },
  { min: 70, key: "z3" },
  { min: 80, key: "z4" },
  { min: 90, key: "z5" }
];
function emptyZones() {
  return { z1: 0, z2: 0, z3: 0, z4: 0, z5: 0 };
}
function assertNonNegative(name, v) {
  if (!Number.isFinite(v) || v < 0) {
    throw new Error(`computeTrimp: ${name} must be a non-negative number (got ${v})`);
  }
}
function resolveHrmax(input) {
  if (input.measured_hrmax != null) {
    assertNonNegative("measured_hrmax", input.measured_hrmax);
    if (input.measured_hrmax > 0) {
      return { hrmax: input.measured_hrmax, source: "measured", confidence_adjust: 0 };
    }
  }
  if (input.wearable_hrmax != null) {
    assertNonNegative("wearable_hrmax", input.wearable_hrmax);
    if (input.wearable_hrmax > 0) {
      return { hrmax: input.wearable_hrmax, source: "wearable", confidence_adjust: 0 };
    }
  }
  if (input.age != null) {
    if (!Number.isFinite(input.age) || input.age <= 0 || input.age > 120) {
      throw new Error(`computeTrimp: age must be in (0, 120] (got ${input.age})`);
    }
    const tanaka = 208 - 0.7 * input.age;
    return { hrmax: tanaka, source: "tanaka_age", confidence_adjust: -1 };
  }
  return null;
}
function classifyZone(bpm, hrmax) {
  const pct = bpm / hrmax * 100;
  if (pct < 50)
    return null;
  let z = "z1";
  for (const c of ZONE_CUTOFFS_PCT) {
    if (pct >= c.min)
      z = c.key;
    else
      break;
  }
  return z;
}
function computeTrimp(input) {
  if (input.zone_minutes != null) {
    const zm = input.zone_minutes;
    Object.keys(WEIGHTS).forEach((k) => assertNonNegative(`zone_minutes.${k}`, zm[k] ?? 0));
    const zones = {
      z1: zm.z1 ?? 0,
      z2: zm.z2 ?? 0,
      z3: zm.z3 ?? 0,
      z4: zm.z4 ?? 0,
      z5: zm.z5 ?? 0
    };
    const trimp = zones.z1 * WEIGHTS.z1 + zones.z2 * WEIGHTS.z2 + zones.z3 * WEIGHTS.z3 + zones.z4 * WEIGHTS.z4 + zones.z5 * WEIGHTS.z5;
    return {
      trimp,
      zone_minutes: zones,
      hrmax_used: null,
      hrmax_source: "direct_zone_minutes",
      confidence_adjust: 0,
      excluded_below_50pct_min: 0
    };
  }
  if (input.hr_samples == null || input.hr_samples.length === 0) {
    throw new Error("computeTrimp: either zone_minutes or hr_samples (non-empty) must be provided");
  }
  const resolved = resolveHrmax(input);
  if (resolved == null) {
    throw new Error("computeTrimp: HRmax source required for hr_samples mode (measured_hrmax, wearable_hrmax, or age)");
  }
  const zones = emptyZones();
  let excluded = 0;
  for (const s of input.hr_samples) {
    assertNonNegative("hr_samples[].bpm", s.bpm);
    assertNonNegative("hr_samples[].duration_min", s.duration_min);
    if (s.duration_min === 0)
      continue;
    const z = classifyZone(s.bpm, resolved.hrmax);
    if (z == null) {
      excluded += s.duration_min;
      continue;
    }
    zones[z] += s.duration_min;
  }
  const trimp = zones.z1 * WEIGHTS.z1 + zones.z2 * WEIGHTS.z2 + zones.z3 * WEIGHTS.z3 + zones.z4 * WEIGHTS.z4 + zones.z5 * WEIGHTS.z5;
  return {
    trimp,
    zone_minutes: zones,
    hrmax_used: resolved.hrmax,
    hrmax_source: resolved.source,
    confidence_adjust: resolved.confidence_adjust,
    excluded_below_50pct_min: excluded
  };
}
var DEFAULT_OPTIONS = {
  baseline_window_days: 28,
  min_baseline_valid: 14,
  mean7_window_days: 7,
  min_mean7_valid: 3,
  persistence_days: 3
};
function toLn(v) {
  if (v == null || !Number.isFinite(v) || v <= 0)
    return null;
  return Math.log(v);
}
function populationSd(xs) {
  if (xs.length === 0)
    return 0;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const variance = xs.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / xs.length;
  return Math.sqrt(variance);
}
function computeHrvDaily(rmssd_history, options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const n = rmssd_history.length;
  const baselineEnd = Math.max(0, n - 1);
  const baselineStart = Math.max(0, baselineEnd - opts.baseline_window_days);
  const baselineRaw = rmssd_history.slice(baselineStart, baselineEnd);
  const baselineLn = baselineRaw.map(toLn).filter((v) => v != null);
  const mean7Start = Math.max(0, n - opts.mean7_window_days);
  const mean7Raw = rmssd_history.slice(mean7Start, n);
  const mean7Ln = mean7Raw.map(toLn).filter((v) => v != null);
  const flags = [];
  let baseline = null;
  let swc = null;
  if (baselineLn.length < opts.min_baseline_valid) {
    flags.push({
      type: "hrv_insufficient_baseline",
      severity: "info",
      evidence: {
        valid_count: baselineLn.length,
        required: opts.min_baseline_valid
      }
    });
  } else {
    baseline = baselineLn.reduce((a, b) => a + b, 0) / baselineLn.length;
    swc = 0.5 * populationSd(baselineLn);
  }
  let mean7 = null;
  if (mean7Ln.length < opts.min_mean7_valid) {
    flags.push({
      type: "hrv_insufficient_mean7",
      severity: "info",
      evidence: {
        valid_count: mean7Ln.length,
        required: opts.min_mean7_valid
      }
    });
  } else {
    mean7 = mean7Ln.reduce((a, b) => a + b, 0) / mean7Ln.length;
  }
  let delta = null;
  let flag_today_triggered = false;
  if (baseline != null && swc != null && mean7 != null) {
    delta = mean7 - baseline;
    flag_today_triggered = mean7 < baseline - swc;
  }
  return {
    baseline_ln: baseline,
    swc_ln: swc,
    mean7_ln: mean7,
    hrv_vs_baseline_delta_ln: delta,
    flag_today_triggered,
    baseline_valid_count: baselineLn.length,
    mean7_valid_count: mean7Ln.length,
    flags
  };
}
function computeHrvWithPersistence(rmssd_history, options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  opts.persistence_days = Math.max(1, options.persistence_days ?? DEFAULT_OPTIONS.persistence_days);
  const today = computeHrvDaily(rmssd_history, options);
  const triggered_days = [];
  for (let k = 0;k < opts.persistence_days; k++) {
    const sliceLen = rmssd_history.length - k;
    if (sliceLen <= 0) {
      triggered_days.push(false);
      continue;
    }
    const sub = rmssd_history.slice(0, sliceLen);
    const r = computeHrvDaily(sub, options);
    triggered_days.push(r.flag_today_triggered);
  }
  const persistent_flag_triggered = triggered_days.every((t) => t);
  const flags = [...today.flags];
  if (persistent_flag_triggered) {
    flags.push({
      type: "hrv_low",
      severity: "warn",
      evidence: {
        persistence_days: opts.persistence_days,
        delta_ln: today.hrv_vs_baseline_delta_ln
      }
    });
  }
  return {
    ...today,
    persistent_flag_triggered,
    persistence_days_checked: opts.persistence_days,
    triggered_day_window: triggered_days,
    flags
  };
}
var TIER_ORDER = {
  T0: 0,
  T4: 1,
  T3: 2,
  T2: 3,
  T1: 4
};
function hasAnyField(obj) {
  if (obj == null)
    return false;
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (v != null)
      return true;
  }
  return false;
}
function autoDetectTier(input) {
  const hasExternal = hasAnyField(input.external_load ?? null);
  const hasWhoop = hasAnyField(input.whoop ?? null);
  const rpe = input.internal_load?.rpe;
  const duration = input.internal_load?.duration_min;
  const hasRpe = rpe != null && Number.isFinite(rpe);
  const hasDuration = duration != null && Number.isFinite(duration) && duration > 0;
  const hasRecentTest = input.has_recent_test_within_30d === true;
  if (hasExternal) {
    if (hasWhoop) {
      return { tier: "T1", variant: null, reason: "external_load + whoop" };
    }
    return {
      tier: "T1",
      variant: "T1_prime",
      reason: "external_load without whoop (GPS만, HRV 결측)"
    };
  }
  if (hasWhoop) {
    return { tier: "T2", variant: null, reason: "whoop without external_load" };
  }
  if (hasRecentTest && hasRpe) {
    return {
      tier: "T3",
      variant: null,
      reason: "internal_load.rpe + recent test within 30d"
    };
  }
  if (hasRpe && hasDuration) {
    return {
      tier: "T4",
      variant: null,
      reason: "internal_load.rpe + duration only"
    };
  }
  return { tier: "T0", variant: null, reason: "no input blocks present" };
}
function applyCap(auto, cap) {
  if (cap == null)
    return { tier: auto, capped: false };
  const capLevel = TIER_ORDER[cap];
  const autoLevel = TIER_ORDER[auto];
  if (autoLevel > capLevel) {
    return { tier: cap, capped: true };
  }
  return { tier: auto, capped: false };
}
function computeConfidence(tier, days_accumulated) {
  if (tier === "T0")
    return null;
  const d = days_accumulated ?? -1;
  if (tier === "T1")
    return d >= 21 ? "high" : "medium";
  if (tier === "T2")
    return d >= 14 ? "medium" : "low";
  if (tier === "T3")
    return d >= 14 ? "low" : "advisory_only";
  return "advisory_only";
}
function computeTier(input) {
  const auto = autoDetectTier(input);
  const capped = applyCap(auto.tier, input.default_tier_cap);
  const finalVariant = capped.tier === "T1" ? auto.variant : null;
  const confidence = computeConfidence(capped.tier, input.days_accumulated);
  return {
    tier: capped.tier,
    tier_variant: finalVariant,
    tier_before_cap: auto.tier,
    cap_applied: capped.capped,
    reason: auto.reason,
    confidence,
    days_accumulated_used: input.days_accumulated ?? null
  };
}
var DEFAULTS = {
  acute_window_days: 7,
  chronic_window_days: 28,
  acute_coverage_min: 1,
  chronic_coverage_min: 0.9
};
function assertSameLength(arrays, label) {
  let len = -1;
  for (const a of arrays) {
    if (a == null)
      continue;
    if (len === -1)
      len = a.length;
    else if (a.length !== len) {
      throw new Error(`resolveLoadMetricSource: ${label} arrays must all have the same length (saw ${len} and ${a.length})`);
    }
  }
  return len === -1 ? 0 : len;
}
function isPresent(v) {
  return v != null && Number.isFinite(v) && v >= 0;
}
function sliceLastN(arr, n) {
  return arr.slice(Math.max(0, arr.length - n));
}
function computeCoverage(metric, internal_duration_min, window_days) {
  const durationWindow = sliceLastN(internal_duration_min, window_days);
  const metricWindow = metric ? sliceLastN(metric, window_days) : new Array(durationWindow.length).fill(null);
  let training_days = 0;
  let metric_days = 0;
  for (let i = 0;i < durationWindow.length; i++) {
    const d = durationWindow[i];
    const isTraining = d != null && Number.isFinite(d) && d > 0;
    if (!isTraining)
      continue;
    training_days++;
    if (isPresent(metricWindow[i]))
      metric_days++;
  }
  const pct = training_days === 0 ? 1 : metric_days / training_days;
  return {
    window_days,
    training_days,
    metric_days,
    coverage_pct: pct
  };
}
function passesCoverage(metric, internal_duration_min, opts) {
  const acute = computeCoverage(metric, internal_duration_min, opts.acute_window_days);
  const chronic = computeCoverage(metric, internal_duration_min, opts.chronic_window_days);
  const acuteOk = acute.coverage_pct >= opts.acute_coverage_min;
  const chronicOk = chronic.coverage_pct >= opts.chronic_coverage_min;
  return { pass: acuteOk && chronicOk, acute, chronic };
}
function formatCoverageReason(label, c) {
  const a = `acute ${c.acute.metric_days}/${c.acute.training_days} (${(c.acute.coverage_pct * 100).toFixed(1)}%)`;
  const ch = `chronic ${c.chronic.metric_days}/${c.chronic.training_days} (${(c.chronic.coverage_pct * 100).toFixed(1)}%)`;
  return `${label}: ${a}, ${ch}`;
}
function resolveLoadMetricSource(input) {
  if (input.tier === "T0") {
    throw new Error("resolveLoadMetricSource: tier T0 cannot run load pipeline (no data)");
  }
  const opts = {
    acute_window_days: input.acute_window_days ?? DEFAULTS.acute_window_days,
    chronic_window_days: input.chronic_window_days ?? DEFAULTS.chronic_window_days,
    acute_coverage_min: input.acute_coverage_min ?? DEFAULTS.acute_coverage_min,
    chronic_coverage_min: input.chronic_coverage_min ?? DEFAULTS.chronic_coverage_min
  };
  assertSameLength([
    input.internal_duration_min,
    input.srpe_au,
    input.gps_acd_load,
    input.gps_hsr_sprint,
    input.whoop_day_strain_load
  ], "input time series");
  if (!input.srpe_au) {
    throw new Error("resolveLoadMetricSource: srpe_au series is required (always-on companion)");
  }
  const candidates = [];
  if (input.tier === "T1") {
    candidates.push({ name: "gps_acd_load", series: input.gps_acd_load });
    candidates.push({ name: "gps_hsr", series: input.gps_hsr_sprint });
  } else if (input.tier === "T2") {
    candidates.push({ name: "whoop_day_strain", series: input.whoop_day_strain_load });
  }
  const downgradeReasons = [];
  for (const c of candidates) {
    if (c.series == null) {
      downgradeReasons.push(`${c.name}: series not provided`);
      continue;
    }
    const cov = passesCoverage(c.series, input.internal_duration_min, opts);
    if (cov.pass) {
      return {
        primary: c.name,
        cross_check: "srpe",
        primary_series: c.series.slice(),
        cross_check_series: input.srpe_au.slice(),
        coverage: { primary: cov.acute, primary_chronic: cov.chronic },
        downgraded: false,
        downgrade_reason: null
      };
    }
    downgradeReasons.push(formatCoverageReason(c.name, cov));
  }
  const srpeCov = passesCoverage(input.srpe_au, input.internal_duration_min, opts);
  let cross_check = null;
  let cross_check_series = null;
  if (input.tier === "T2" && input.whoop_day_strain_load) {
    cross_check = "whoop_day_strain";
    cross_check_series = input.whoop_day_strain_load.slice();
  }
  return {
    primary: "srpe",
    cross_check,
    primary_series: input.srpe_au.slice(),
    cross_check_series,
    coverage: {
      primary: srpeCov.acute,
      primary_chronic: srpeCov.chronic
    },
    downgraded: input.tier === "T1" || input.tier === "T2",
    downgrade_reason: downgradeReasons.length > 0 ? downgradeReasons.join("; ") : null
  };
}
var EXPECTED_TESTS = [
  "CMJ",
  "Nordic",
  "30m_sprint",
  "IMTP"
];
function validateComponent(c) {
  if (!EXPECTED_TESTS.includes(c.test_type)) {
    throw new Error(`computeTestFitnessIndex: unexpected test_type "${c.test_type}" (expected ${EXPECTED_TESTS.join("/")})`);
  }
  if (!Number.isFinite(c.baseline_mean)) {
    throw new Error(`computeTestFitnessIndex: ${c.test_type}.baseline_mean must be finite`);
  }
  if (!Number.isFinite(c.baseline_sd) || c.baseline_sd < 0) {
    throw new Error(`computeTestFitnessIndex: ${c.test_type}.baseline_sd must be a non-negative number`);
  }
  if (!Number.isFinite(c.latest_value)) {
    throw new Error(`computeTestFitnessIndex: ${c.test_type}.latest_value must be finite`);
  }
  if (c.weight != null && (!Number.isFinite(c.weight) || c.weight < 0)) {
    throw new Error(`computeTestFitnessIndex: ${c.test_type}.weight must be non-negative`);
  }
}
function computeTestFitnessIndex(input) {
  const min_components = input.min_components ?? 2;
  const providedTypes = new Set;
  const used = [];
  const dropped = [];
  for (const c of input.components ?? []) {
    validateComponent(c);
    if (providedTypes.has(c.test_type)) {
      throw new Error(`computeTestFitnessIndex: duplicate test_type "${c.test_type}"`);
    }
    providedTypes.add(c.test_type);
    if (c.baseline_sd === 0) {
      dropped.push({ test_type: c.test_type, reason: "baseline_sd=0" });
      continue;
    }
    const z = (c.latest_value - c.baseline_mean) / c.baseline_sd;
    const directionAdjusted = c.direction === "lower_is_better" ? -z : z;
    const weight = c.weight ?? 1;
    used.push({
      test_type: c.test_type,
      z_score: z,
      direction_adjusted_z: directionAdjusted,
      weight,
      direction: c.direction
    });
  }
  const missing = EXPECTED_TESTS.filter((t) => !providedTypes.has(t));
  if (used.length < min_components) {
    return {
      index: null,
      components: used,
      missing,
      dropped,
      components_used: used.length,
      min_components_required: min_components
    };
  }
  const totalWeight = used.reduce((a, c) => a + c.weight, 0);
  if (totalWeight === 0) {
    return {
      index: null,
      components: used,
      missing,
      dropped,
      components_used: used.length,
      min_components_required: min_components
    };
  }
  const weightedSum = used.reduce((a, c) => a + c.weight * c.direction_adjusted_z, 0);
  return {
    index: weightedSum / totalWeight,
    components: used,
    missing,
    dropped,
    components_used: used.length,
    min_components_required: min_components
  };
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

var DEFAULTS2 = {
  hrv_persistence_days: 3,
  sleep_performance_min: 70,
  sleep_performance_persistence: 2,
  resting_hr_delta: 7,
  monotony_max: 2,
  whoop_recovery_min: 34,
  wellness_min: 60,
  wellness_persistence_days: 3,
  self_sleep_hours_min: 6,
  self_sleep_persistence_days: 2,
  strain_percentile_max: 90,
  nordic_imbalance_pct_max: 10,
  danger_window_days: 7
};
var TIER_ACTIVE_FLAGS = {
  T0: new Set,
  T1: new Set([
    "hrv_low",
    "sleep_low",
    "resting_hr_high",
    "monotony_high",
    "recovery_red",
    "wellness_low",
    "injury_reported",
    "nordic_imbalance",
    "strain_high"
  ]),
  T2: new Set([
    "hrv_low",
    "sleep_low",
    "resting_hr_high",
    "monotony_high",
    "recovery_red",
    "injury_reported",
    "nordic_imbalance",
    "strain_high"
  ]),
  T3: new Set([
    "wellness_low",
    "self_sleep_low",
    "injury_reported",
    "monotony_high",
    "nordic_imbalance"
  ]),
  T4: new Set([
    "monotony_high",
    "strain_high",
    "injury_reported"
  ])
};
function tailConsecutiveTrue(series) {
  if (series == null || series.length === 0)
    return 0;
  let count = 0;
  for (let i = series.length - 1;i >= 0; i--) {
    if (series[i] === true)
      count++;
    else
      break;
  }
  return count;
}
function predicateSeries(series, pred) {
  if (series == null)
    return [];
  return series.map((v) => v == null ? false : pred(v));
}
function countTrueInLastN(series, n) {
  if (series == null || series.length === 0)
    return 0;
  const start = Math.max(0, series.length - n);
  let count = 0;
  for (let i = start;i < series.length; i++) {
    if (series[i] === true)
      count++;
  }
  return count;
}
function aggregateFlags(input) {
  const t = input.thresholds ?? {};
  const opts = { ...DEFAULTS2, ...t };
  const tier = input.tier;
  const enabled = TIER_ACTIVE_FLAGS[tier];
  const details = [];
  const push = (f) => {
    if (enabled.has(f.type))
      details.push(f);
  };
  const todayMonotony = input.today?.monotony;
  if (todayMonotony != null && todayMonotony > opts.monotony_max) {
    push({
      type: "monotony_high",
      severity: "warn",
      evidence: { value: todayMonotony, threshold: opts.monotony_max },
      active_in_tier: tier
    });
  }
  const todayStrainPct = input.today?.strain_percentile;
  if (todayStrainPct != null && todayStrainPct > opts.strain_percentile_max) {
    push({
      type: "strain_high",
      severity: "warn",
      evidence: { percentile: todayStrainPct, threshold: opts.strain_percentile_max },
      active_in_tier: tier
    });
  }
  const nordic = input.today?.nordic_imbalance_pct;
  if (nordic != null && nordic > opts.nordic_imbalance_pct_max) {
    push({
      type: "nordic_imbalance",
      severity: "warn",
      evidence: { value: nordic, threshold: opts.nordic_imbalance_pct_max },
      active_in_tier: tier
    });
  }
  const injury = input.today?.injury_reported === true;
  if (injury) {
    push({
      type: "injury_reported",
      severity: "danger",
      evidence: {},
      active_in_tier: tier
    });
  }
  const todayRHR = input.today?.resting_hr;
  if (todayRHR != null && input.resting_hr_baseline != null && todayRHR > input.resting_hr_baseline + opts.resting_hr_delta) {
    push({
      type: "resting_hr_high",
      severity: "warn",
      evidence: {
        value: todayRHR,
        baseline: input.resting_hr_baseline,
        delta_threshold: opts.resting_hr_delta
      },
      active_in_tier: tier
    });
  }
  const todayRecovery = input.today?.whoop_recovery;
  if (todayRecovery != null && todayRecovery < opts.whoop_recovery_min) {
    push({
      type: "recovery_red",
      severity: "warn",
      evidence: { value: todayRecovery, threshold: opts.whoop_recovery_min },
      active_in_tier: tier
    });
  }
  const hrvConsec = tailConsecutiveTrue(input.history?.hrv_daily_triggered);
  if (hrvConsec >= opts.hrv_persistence_days) {
    push({
      type: "hrv_low",
      severity: "warn",
      evidence: {
        consecutive_days: hrvConsec,
        required: opts.hrv_persistence_days
      },
      active_in_tier: tier
    });
  }
  const sleepPerfPred = predicateSeries(input.history?.sleep_performance, (v) => v < opts.sleep_performance_min);
  const sleepPerfConsec = tailConsecutiveTrue(sleepPerfPred);
  if (sleepPerfConsec >= opts.sleep_performance_persistence) {
    push({
      type: "sleep_low",
      severity: "warn",
      evidence: {
        consecutive_days: sleepPerfConsec,
        required: opts.sleep_performance_persistence,
        threshold: opts.sleep_performance_min
      },
      active_in_tier: tier
    });
  }
  const wellnessPred = predicateSeries(input.history?.wellness_score, (v) => v < opts.wellness_min);
  const wellnessConsec = tailConsecutiveTrue(wellnessPred);
  if (wellnessConsec >= opts.wellness_persistence_days) {
    push({
      type: "wellness_low",
      severity: "warn",
      evidence: {
        consecutive_days: wellnessConsec,
        required: opts.wellness_persistence_days,
        threshold: opts.wellness_min
      },
      active_in_tier: tier
    });
  }
  const selfSleepPred = predicateSeries(input.history?.self_sleep_hours, (v) => v < opts.self_sleep_hours_min);
  const selfSleepConsec = tailConsecutiveTrue(selfSleepPred);
  if (selfSleepConsec >= opts.self_sleep_persistence_days) {
    push({
      type: "self_sleep_low",
      severity: "warn",
      evidence: {
        consecutive_days: selfSleepConsec,
        required: opts.self_sleep_persistence_days,
        threshold: opts.self_sleep_hours_min
      },
      active_in_tier: tier
    });
  }
  const dangerDays = countTrueInLastN(input.history?.danger_days_bitmap, opts.danger_window_days);
  return {
    active_flags: details.map((f) => f.type),
    flag_details: details,
    danger_days_in_last_7: dangerDays,
    injury_reported: injury,
    tier
  };
}

function nonNull(v) {
  return v != null;
}
function computeDailyAnalysis(input) {
  const flags = [];
  const tierResult = computeTier({
    external_load: input.external_load ?? null,
    whoop: input.whoop ?? null,
    internal_load: input.internal_load ?? null,
    has_recent_test_within_30d: input.has_recent_test_within_30d ?? false,
    default_tier_cap: input.player_config.default_tier_cap ?? null,
    days_accumulated: input.days_accumulated ?? null
  });
  if (tierResult.tier === "T0") {
    flags.push({
      type: "tier_zero_no_data",
      severity: "info",
      evidence: { reason: tierResult.reason }
    });
    return {
      player_id: input.player_id,
      date: input.date,
      tier: "T0",
      tier_variant: null,
      confidence: null,
      load_metric_source: {
        primary: null,
        cross_check: null,
        dual_acwr_discrepancy_pct: null,
        downgraded: false,
        downgrade_reason: null
      },
      computed: {
        srpe_au: null,
        acwr_rolling: null,
        acwr_ewma: null,
        acwr: null,
        acwr_metric: null,
        acwr_by_metric: { srpe: null, total_distance: null, hsr_total: null },
        acwr_as_of: null,
        acwr_as_of_by_metric: { srpe: null, total_distance: null, hsr_total: null },
        load_days: 0,
        cross_check_acwr_rolling: null,
        cross_check_acwr_ewma: null,
        monotony_7d: null,
        strain_7d: null,
        hrv_baseline_ln: null,
        hrv_swc_ln: null,
        hrv_vs_baseline_delta: null,
        session_wellness_score: null,
        test_fitness_index: null,
        trimp_au: null
      },
      flags,
      diagnostics: {
        tier_reason: tierResult.reason,
        tier_before_cap: tierResult.tier_before_cap,
        cap_applied: tierResult.cap_applied,
        hrv_baseline_valid_count: null,
        hrv_mean7_valid_count: null,
        test_fitness_missing: []
      }
    };
  }
  const srpe_au = computeSrpe(input.internal_load?.rpe ?? null, input.internal_load?.duration_min ?? null);
  const loadResolved = resolveLoadMetricSource({
    tier: tierResult.tier,
    internal_duration_min: input.history.internal_duration_min,
    srpe_au: input.history.srpe_au,
    gps_acd_load: input.history.gps_acd_load,
    gps_hsr_sprint: input.history.gps_hsr_sprint,
    whoop_day_strain_load: input.history.whoop_day_strain_load
  });
  if (loadResolved.downgraded) {
    flags.push({
      type: "load_downgrade",
      severity: "info",
      evidence: {
        from: tierResult.tier,
        reason: loadResolved.downgrade_reason ?? "coverage insufficient"
      }
    });
  }
  const long = input.history.acwr_history;
  const prep = (key) => prepareAcwrSeries(long?.[key] ?? input.history[key] ?? [], input.date, long?.rest_days, long != null);
  const loads = {
    srpe: prep("srpe_au"),
    total_distance: prep("gps_total_distance"),
    gps_hsr: prep("gps_hsr_sprint"),
    gps_acd_load: prep("gps_acd_load"),
    whoop_day_strain: prep("whoop_day_strain_load")
  };
  const primaryLoad = loads[loadResolved.primary];
  const acwrPrimary = computeAcwr(primaryLoad.values);
  acwrPrimary.flags.forEach((f) => flags.push({
    type: f.type,
    severity: f.severity,
    evidence: f.evidence ?? undefined
  }));
  const ewmaOf = (s) => computeAcwr(s.values).acwr_ewma;
  const acwr_by_metric = {
    srpe: ewmaOf(loads.srpe),
    total_distance: ewmaOf(loads.total_distance),
    hsr_total: ewmaOf(loads.gps_hsr)
  };
  const acwr_as_of_by_metric = {
    srpe: acwr_by_metric.srpe == null ? null : loads.srpe.as_of,
    total_distance: acwr_by_metric.total_distance == null ? null : loads.total_distance.as_of,
    hsr_total: acwr_by_metric.hsr_total == null ? null : loads.gps_hsr.as_of
  };
  let acwr = null;
  let acwr_metric = null;
  let acwr_as_of = null;
  const primary = loadResolved.primary;
  if (acwr_by_metric.srpe != null) {
    acwr = acwr_by_metric.srpe;
    acwr_metric = "srpe";
  } else if (acwr_by_metric.total_distance != null) {
    acwr = acwr_by_metric.total_distance;
    acwr_metric = "total_distance";
  } else if (acwrPrimary.acwr_ewma != null && (primary === "whoop_day_strain" || primary === "gps_acd_load")) {
    acwr = acwrPrimary.acwr_ewma;
    acwr_metric = primary;
  }
  if (acwr_metric != null)
    acwr_as_of = loads[acwr_metric].as_of;
  const load_days = acwr_metric != null ? loads[acwr_metric].days : Math.max(...Object.values(loads).map((s) => s.days));
  let cross_check_acwr_rolling = null;
  let cross_check_acwr_ewma = null;
  let dual_acwr_discrepancy_pct = null;
  if (loadResolved.cross_check_series != null) {
    const crossLoad = loads[loadResolved.cross_check];
    const crossAcwr = computeAcwr(crossLoad.values);
    cross_check_acwr_rolling = crossAcwr.acwr_rolling;
    cross_check_acwr_ewma = crossAcwr.acwr_ewma;
    if (acwrPrimary.acwr_ewma != null && crossAcwr.acwr_ewma != null && primaryLoad.as_of === crossLoad.as_of) {
      const dualRes = computeDualAcwrDiscrepancy(acwrPrimary.acwr_ewma, crossAcwr.acwr_ewma, input.options?.dual_acwr_threshold_pct);
      dual_acwr_discrepancy_pct = dualRes.discrepancy_pct;
      if (dualRes.flag_triggered) {
        dualRes.flags.forEach((f) => flags.push({
          type: "dual_acwr_mismatch",
          severity: f.severity,
          evidence: f.evidence
        }));
      }
    }
  }
  const last7 = loadResolved.primary_series.slice(-7);
  let monotony_7d = null;
  let strain_7d = null;
  if (last7.length === 7) {
    const m = computeMonotony(last7);
    monotony_7d = m.monotony;
    strain_7d = m.strain;
    m.flags.forEach((f) => flags.push({
      type: "monotony_high",
      severity: f.severity,
      evidence: f.evidence
    }));
  }
  let hrv_baseline_ln = null;
  let hrv_swc_ln = null;
  let hrv_vs_baseline_delta = null;
  let hrv_baseline_valid_count = null;
  let hrv_mean7_valid_count = null;
  if ((tierResult.tier === "T1" || tierResult.tier === "T2") && input.history.rmssd_history != null) {
    const hrv = computeHrvWithPersistence(input.history.rmssd_history, {
      persistence_days: input.options?.hrv_persistence_days
    });
    hrv_baseline_ln = hrv.baseline_ln;
    hrv_swc_ln = hrv.swc_ln;
    hrv_vs_baseline_delta = hrv.hrv_vs_baseline_delta_ln;
    hrv_baseline_valid_count = hrv.baseline_valid_count;
    hrv_mean7_valid_count = hrv.mean7_valid_count;
    hrv.flags.forEach((f) => flags.push({
      type: f.type,
      severity: f.severity,
      evidence: f.evidence ?? undefined
    }));
  }
  let session_wellness_score = null;
  if ((tierResult.tier === "T3" || tierResult.tier === "T4") && input.wellness_self_report != null) {
    const w = computeWellness({
      sleep_hours: input.wellness_self_report.sleep_hours ?? null,
      mood: input.wellness_self_report.mood ?? null,
      muscle_soreness: input.wellness_self_report.muscle_soreness ?? null,
      stress: input.wellness_self_report.stress ?? null
    });
    session_wellness_score = w.score;
  }
  let trimp_au = null;
  if ((tierResult.tier === "T1" || tierResult.tier === "T2") && input.trimp_input != null) {
    const t = computeTrimp(input.trimp_input);
    trimp_au = t.trimp;
  }
  let test_fitness_index = null;
  let test_fitness_missing = [];
  if (nonNull(input.test_fitness_components) && input.test_fitness_components.length > 0 && tierResult.tier !== "T4") {
    const tfi = computeTestFitnessIndex({
      components: input.test_fitness_components
    });
    test_fitness_index = tfi.index;
    test_fitness_missing = tfi.missing;
  }
  return {
    player_id: input.player_id,
    date: input.date,
    tier: tierResult.tier,
    tier_variant: tierResult.tier_variant,
    confidence: tierResult.confidence,
    load_metric_source: {
      primary: loadResolved.primary,
      cross_check: loadResolved.cross_check,
      dual_acwr_discrepancy_pct,
      downgraded: loadResolved.downgraded,
      downgrade_reason: loadResolved.downgrade_reason
    },
    computed: {
      srpe_au,
      acwr_rolling: acwrPrimary.acwr_rolling,
      acwr_ewma: acwrPrimary.acwr_ewma,
      acwr,
      acwr_metric,
      acwr_by_metric,
      acwr_as_of,
      acwr_as_of_by_metric,
      load_days,
      cross_check_acwr_rolling,
      cross_check_acwr_ewma,
      monotony_7d,
      strain_7d,
      hrv_baseline_ln,
      hrv_swc_ln,
      hrv_vs_baseline_delta,
      session_wellness_score,
      test_fitness_index,
      trimp_au
    },
    flags,
    diagnostics: {
      tier_reason: tierResult.reason,
      tier_before_cap: tierResult.tier_before_cap,
      cap_applied: tierResult.cap_applied,
      hrv_baseline_valid_count,
      hrv_mean7_valid_count,
      test_fitness_missing
    }
  };
}

function classifyAcwr(acwr) {
  if (acwr == null || !Number.isFinite(acwr))
    return null;
  if (acwr < 0.8)
    return "under_training";
  if (acwr <= 1.3)
    return "sweet";
  if (acwr <= 1.5)
    return "caution";
  return "danger";
}
function loadCheckOf(label) {
  if (label === "danger")
    return "spike";
  if (label === "caution")
    return "increase";
  return null;
}
var SIGNAL_KR = {
  hrv_low: "HRV 저하",
  sleep_low: "수면 부족",
  self_sleep_low: "수면 부족",
  resting_hr_high: "안정시 심박 상승",
  monotony_high: "훈련 단조도 높음",
  recovery_red: "WHOOP 회복 낮음",
  wellness_low: "웰니스 저하",
  nordic_imbalance: "좌우 노르딕 불균형",
  strain_high: "누적 부하 높음"
};
var REHAB_STAGE_KR = {
  treatment: "치료",
  indoor_rehab: "실내 재활",
  field_rehab: "필드 재활",
  partial: "일부 참가",
  full: "전부 참가"
};
var PERIODIZATION_OVERLAY = {
  TP: "Tactical Periodization (Bordonau): Morphocycle 요일 특성 유지, 볼륨만 조정.",
  FP: "Football Periodisation (Verheijen): 경기 다음날 D+1 회복 세션 보호.",
  Concurrent: "Concurrent: Interference 최소화 — 근력·유산소 같은 날 피하기.",
  Microdosing: "Micro-dosing (Liu 2024, Rubio 2024): 플래그 발동 시 자극 수만 줄이고 횟수 유지.",
  None: "주기화 모델 미설정 — 기본 가드레일만 적용."
};
function overlayFor(model) {
  if (!model)
    return PERIODIZATION_OVERLAY.None;
  return PERIODIZATION_OVERLAY[model] ?? PERIODIZATION_OVERLAY.None;
}
function stateDefaults(state) {
  switch (state) {
    case "regular":
      return { volume_adjustment_pct: 0, intensity_cap: "high", avoid: [] };
    case "technical":
      return {
        volume_adjustment_pct: -15,
        intensity_cap: "moderate",
        avoid: ["high_hsr", "sprint_max"]
      };
    case "recovery":
      return {
        volume_adjustment_pct: -30,
        intensity_cap: "low",
        avoid: ["strength", "high_hsr", "sprint_max"]
      };
    case "off_day":
      return {
        volume_adjustment_pct: -100,
        intensity_cap: "low",
        avoid: ["strength", "high_hsr", "sprint_max", "match"]
      };
  }
}
function disclaimerFor(confidence) {
  if (confidence == null)
    return null;
  if (confidence === "low" || confidence === "advisory_only") {
    return "데이터 축적 부족 — 본 처방은 **참고 권고** 로만 사용하세요. 단정적 결정 금지.";
  }
  return null;
}
function tierT0Result(input) {
  return {
    state: "off_day",
    volume_adjustment_pct: 0,
    intensity_cap: "low",
    avoid: [],
    rationale: "Tier T0 (데이터 결측) — 처방 산출 불가, 입력 요청 안내.",
    periodization_overlay: overlayFor(input.periodization_model),
    confidence_disclaimer: "분석 데이터 없음 — 본 응답은 처방이 아닙니다.",
    acwr_label: null,
    active_flag_count: 0,
    medical_consult_recommended: false,
    decision_path: ["tier_T0"],
    load_check: null
  };
}
function computePrescription(input) {
  if (input.tier === "T0")
    return tierT0Result(input);
  const acwrLabel = classifyAcwr(input.acwr ?? null);
  const loadCheck = loadCheckOf(acwrLabel);
  const loadCheckPath = loadCheck === "spike" ? "load_spike_check" : "load_increase_check";
  const flags = input.active_flags ?? [];
  const injury = input.injury_reported === true;
  const dangerDays = input.danger_days_in_last_7 ?? 0;
  const isTestDay = input.is_test_day === true;
  const path = [];
  const med = input.injury_state ?? null;
  const rehab = med?.kind === "injury" && med.stage != null && med.stage !== "full" ? med.stage : null;
  const medicalConsult = rehab != null ? med.pending : injury || dangerDays >= 3;
  const otherFlags = flags.filter((f) => f !== "injury_reported");
  let state;
  let rationale;
  let volumeOverride = null;
  if (rehab != null) {
    state = "recovery";
    rationale = `${REHAB_STAGE_KR[rehab]} 단계${med.areas.length > 0 ? ` (${med.areas.join(", ")})` : ""} — 의무팀 계획을 따르세요.` + (med.pending ? " 분류하지 않은 통증 신고가 있습니다. MEDICAL 탭에서 확인해 주세요." : "");
    path.push("rehab_stage");
  } else if (isTestDay) {
    state = "off_day";
    rationale = "피지컬 테스트 당일 — 전일·당일 저부하 (§6.3).";
    path.push("test_day");
  } else if (medicalConsult && otherFlags.length >= 2) {
    state = "off_day";
    rationale = `의료진 상담 트리거 + 활성 플래그 ${otherFlags.length}개 — 완전 off day + 의료진 상담 (§D-02).`;
    path.push("medical_plus_flags_ge_2");
  } else if (medicalConsult) {
    state = "recovery";
    rationale = injury ? input.injury_since != null ? `${input.injury_since} 통증 신고, 분류 전 — 회복 세션 유지, 의료진 상담 권고 (§D-06).` : "통증·부상 부위 입력 — 회복 세션 전환, 코치에게 의료진 상담 권고 (§D-02)." : `직전 7일 중 danger 플래그 ${dangerDays}일 (비연속 합계) — 의료진 상담 권고 (§D-02).`;
    path.push(injury ? "injury_reported" : "danger_days_ge_3");
    const CRITICAL_FLAGS_FOR_MILD = new Set([
      "hrv_low",
      "sleep_low",
      "self_sleep_low",
      "recovery_red",
      "wellness_low",
      "resting_hr_high",
      "strain_high"
    ]);
    const hasCriticalFlag = otherFlags.some((f) => CRITICAL_FLAGS_FOR_MILD.has(f));
    const isMildInjury = injury && dangerDays < 3 && !hasCriticalFlag && acwrLabel !== "danger" && acwrLabel !== "caution";
    if (isMildInjury) {
      volumeOverride = -20;
      path.push("injury_mild_recovery");
    }
  } else if (otherFlags.length >= 2) {
    state = "off_day";
    rationale = `활성 플래그 ${otherFlags.length}개 (${otherFlags.join(", ")}) — off day + 능동적 회복.`;
    path.push("flags_ge_2");
  } else if (flags.includes("hrv_low")) {
    state = "recovery";
    rationale = "HRV 회복 부족 — 회복 세션 (저강도 유산소 30min + 가동성).";
    path.push("hrv_low");
  } else if (loadCheck != null) {
    state = "regular";
    const also = [...new Set(otherFlags.map((f) => SIGNAL_KR[f] ?? f))];
    rationale = `${loadCheck === "spike" ? "부하 급증" : "부하 증가"} (ACWR ${input.acwr.toFixed(2)}), 확인 필요 — ` + `자동으로 줄이지 않았습니다. 컨디션과 통증을 확인하고 훈련량을 결정해 주세요.` + (also.length > 0 ? ` 함께 나타난 신호: ${also.join(", ")}.` : "");
    path.push(loadCheckPath);
  } else if (acwrLabel === "under_training") {
    state = "regular";
    rationale = "ACWR under-training (<0.8) — 정규 훈련 재개, 주당 +10% 상한 점진 증가 (§6.1).";
    path.push("acwr_under_training");
  } else {
    state = "regular";
    rationale = acwrLabel === "sweet" ? "ACWR sweet spot (0.8~1.3), 플래그 없음 — 주기화 모델이 지정한 요일 세션 정상 진행." : "플래그 없음 — 정상 훈련 진행.";
    path.push("default_regular");
  }
  if (loadCheck != null && !path.includes(loadCheckPath))
    path.push(loadCheckPath);
  if (rehab == null && !injury) {
    const where = med != null && med.areas.length > 0 ? ` (${med.areas.join(", ")})` : "";
    if (med?.kind === "watch") {
      rationale += ` 통증 지켜보는 중${where}.`;
      path.push("pain_watch");
    } else if (med?.stage === "full") {
      rationale += ` 복귀 확인 중, 전부 참가 단계${where}.`;
      path.push("return_check");
    }
  }
  const defaults = stateDefaults(state);
  const finalVolume = volumeOverride != null ? volumeOverride : defaults.volume_adjustment_pct;
  return {
    state,
    ...defaults,
    volume_adjustment_pct: finalVolume,
    rationale,
    periodization_overlay: overlayFor(input.periodization_model),
    confidence_disclaimer: disclaimerFor(input.confidence ?? null),
    acwr_label: acwrLabel,
    active_flag_count: flags.length,
    medical_consult_recommended: medicalConsult,
    decision_path: path,
    load_check: loadCheck
  };
}
var TIER_INACTIVE_FLAGS = {
  T0: [],
  T1: [],
  T2: [],
  T3: [
    "hrv_low",
    "hrv_insufficient_baseline",
    "hrv_insufficient_mean7",
    "recovery_red",
    "resting_hr_high",
    "sleep_low"
  ],
  T4: [
    "hrv_low",
    "hrv_insufficient_baseline",
    "hrv_insufficient_mean7",
    "recovery_red",
    "resting_hr_high",
    "sleep_low",
    "wellness_low",
    "dual_acwr_mismatch"
  ]
};
function filterFlagsByTier(tier, flags) {
  const inactive = new Set(TIER_INACTIVE_FLAGS[tier]);
  return flags.filter((f) => !inactive.has(f));
}

function computeFullDailyReport(input) {
  const daily = computeDailyAnalysis(input);
  if (daily.tier === "T0") {
    const rx = computePrescription({
      tier: "T0",
      periodization_model: input.player_config?.periodization_model
    });
    return {
      ...daily,
      aggregated_flags: {
        active_flags: [],
        flag_details: [],
        danger_days_in_last_7: 0,
        injury_reported: false,
        tier: "T0"
      },
      prescription: rx
    };
  }
  const sig = input.flag_signals ?? {};
  const hrvHistory = sig.hrv_daily_triggered_history?.slice();
  const { hrv_vs_baseline_delta: hrvDelta, hrv_swc_ln: hrvSwc } = daily.computed;
  if (hrvHistory != null && hrvHistory.length > 0 && hrvDelta != null && hrvSwc != null) {
    hrvHistory[hrvHistory.length - 1] = hrvDelta < -hrvSwc;
  }
  const flagResult = aggregateFlags({
    tier: daily.tier,
    today: {
      injury_reported: sig.injury_reported,
      nordic_imbalance_pct: sig.nordic_imbalance_pct ?? null,
      monotony: daily.computed.monotony_7d,
      strain: daily.computed.strain_7d,
      strain_percentile: sig.strain_percentile ?? null,
      resting_hr: sig.resting_hr_today ?? null,
      whoop_recovery: sig.whoop_recovery_today ?? null
    },
    history: {
      hrv_daily_triggered: hrvHistory,
      sleep_performance: sig.sleep_performance_history,
      resting_hr: sig.resting_hr_history,
      whoop_recovery: sig.whoop_recovery_history,
      wellness_score: sig.wellness_score_history,
      self_sleep_hours: sig.self_sleep_hours_history,
      danger_days_bitmap: sig.danger_days_bitmap
    },
    resting_hr_baseline: sig.resting_hr_baseline ?? null,
    thresholds: input.flag_thresholds
  });
  const tierFiltered = filterFlagsByTier(daily.tier, flagResult.active_flags);
  const rx = computePrescription({
    tier: daily.tier,
    confidence: daily.confidence,
    acwr: daily.computed.acwr,
    active_flags: tierFiltered,
    injury_reported: flagResult.injury_reported,
    injury_since: sig.injury_since,
    injury_state: sig.injury_state,
    danger_days_in_last_7: flagResult.danger_days_in_last_7,
    periodization_model: input.player_config?.periodization_model,
    is_test_day: sig.is_test_day
  });
  return {
    ...daily,
    aggregated_flags: flagResult,
    prescription: rx
  };
}

function runDailyPipeline(store, playerId, date, input, options = {}) {
  store.upsertDailyInput(playerId, date, input);
  const player_config = store.getPlayerConfig(playerId) ?? {};
  const days_accumulated = store.getDaysAccumulated(playerId, date);
  const has_recent_test_within_30d = store.hasRecentTestWithin30d(playerId, date);
  const historyDays = options.history_days ?? 28;
  const history = store.getHistorySeries(playerId, date, historyDays);
  const flagSignalsBase = store.getFlagSignals(playerId, date, historyDays);
  const rhr_baseline = store.getRestingHrBaseline(playerId, date, options.rhr_baseline_window_days ?? 14);
  let test_fitness_components;
  if (options.test_baselines && options.test_baselines.length > 0) {
    const snaps = store.getLatestTestSnapshots(playerId, date);
    const byType = new Map(snaps.map((s) => [s.test_type, s]));
    test_fitness_components = options.test_baselines.filter((b) => byType.has(b.test_type)).map((b) => ({
      test_type: b.test_type,
      baseline_mean: b.baseline_mean,
      baseline_sd: b.baseline_sd,
      latest_value: byType.get(b.test_type).latest_value,
      direction: b.direction,
      ...b.weight != null ? { weight: b.weight } : {}
    }));
  }
  const reportInput = {
    player_id: playerId,
    date,
    player_config,
    external_load: input.external_load ?? null,
    whoop: input.whoop ?? null,
    internal_load: input.internal_load ?? null,
    wellness_self_report: input.wellness_self_report ?? null,
    has_recent_test_within_30d,
    days_accumulated,
    history,
    test_fitness_components,
    trimp_input: options.trimp_input ?? null,
    flag_signals: {
      ...flagSignalsBase,
      resting_hr_baseline: rhr_baseline,
      injury_since: options.injury_since ?? null,
      injury_state: options.injury_state ?? null
    },
    flag_thresholds: options.flag_thresholds
  };
  const result = computeFullDailyReport(reportInput);
  store.upsertDailyReport(playerId, date, result);
  return result;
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

var WEARABLE_SOURCES = [
  "whoop",
  "apple_health",
  "samsung_health",
  "garmin",
  "oura",
  "wearable"
];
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
function pickWearableSource(rows, endDate) {
  const lastUsed = WEARABLE_SOURCES.map((source) => ({
    source,
    date: rows.filter((r) => r.date <= endDate && readWearable(obj(r.payload), source) != null).map((r) => r.date).sort().pop()
  })).filter((x) => x.date != null);
  const since = shiftDate(endDate, -6);
  const recent = lastUsed.find((x) => x.date >= since);
  if (recent != null)
    return recent.source;
  return [...lastUsed].sort((a, b) => a.date < b.date ? 1 : -1)[0]?.source ?? null;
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

function withoutInjury(report) {
  const agg = report.aggregated_flags;
  return {
    ...report,
    aggregated_flags: { ...agg, flag_details: agg.flag_details.filter((f) => f.type !== "injury_reported") }
  };
}

class WindowedStore extends InMemoryPlayerDataStore {
  recentTest;
  accumulated;
  loadStart;
  schedule;
  constructor(recentTest, accumulated, loadStart, schedule) {
    super();
    this.recentTest = recentTest;
    this.accumulated = accumulated;
    this.loadStart = loadStart;
    this.schedule = schedule;
  }
  getHistorySeries(playerId, endDate, days) {
    const h = { ...super.getHistorySeries(playerId, endDate, days), acwr_history: this.acwrHistory(playerId, endDate, days * 2) };
    if (this.loadStart == null)
      return h;
    const n = Math.min(days, Math.max(0, diffDays(endDate, this.loadStart) + 1));
    const tail = (a) => a.slice(a.length - n);
    return {
      ...h,
      internal_duration_min: tail(h.internal_duration_min),
      srpe_au: tail(h.srpe_au),
      gps_acd_load: tail(h.gps_acd_load ?? []),
      gps_hsr_sprint: tail(h.gps_hsr_sprint ?? []),
      gps_total_distance: tail(h.gps_total_distance ?? []),
      whoop_day_strain_load: tail(h.whoop_day_strain_load ?? [])
    };
  }
  acwrHistory(playerId, endDate, days) {
    const h = super.getHistorySeries(playerId, endDate, days);
    const dates = windowDates(endDate, days);
    const rest = restDaysFromSchedule(this.schedule, dates).map((r, i) => {
      const d = this.getDailyInput(playerId, dates[i]);
      return r && d?.internal_load == null && d?.external_load == null;
    });
    return {
      srpe_au: h.srpe_au,
      gps_total_distance: h.gps_total_distance ?? [],
      gps_hsr_sprint: h.gps_hsr_sprint ?? [],
      gps_acd_load: h.gps_acd_load ?? [],
      whoop_day_strain_load: h.whoop_day_strain_load ?? [],
      rest_days: rest
    };
  }
  hasRecentTestWithin30d() {
    return this.recentTest;
  }
  getDaysAccumulated() {
    return this.accumulated;
  }
}

class TeamPipelineRunner {
  store;
  constructor(store) {
    this.store = store;
  }
  async runForDate(teamId, date, options = {}) {
    const playerIds = await this.store.listPlayersInTeam(teamId);
    const results = [];
    for (const playerId of playerIds) {
      try {
        results.push(await this.runPlayer(playerId, date, options));
      } catch (err) {
        results.push({
          player_id: playerId,
          status: "failed",
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
    return {
      team_id: teamId,
      date,
      total_players: playerIds.length,
      succeeded: results.filter((r) => r.status === "ok").length,
      skipped: results.filter((r) => r.status === "skipped").length,
      failed: results.filter((r) => r.status === "failed").length,
      results
    };
  }
  async runPlayer(playerId, date, options) {
    const { skipMissingInput = true, dryRun = false, ...pipelineOptions } = options;
    const days = pipelineOptions.history_days ?? 28;
    const from = shiftDate(date, -(days - 1));
    const lookback = shiftDate(date, -(days * 2 - 1));
    const rows = await this.store.listRawDailyInputs(playerId, lookback, date);
    const today = rows.find((r) => r.date === date);
    if (today == null) {
      if (skipMissingInput) {
        return { player_id: playerId, status: "skipped", reason: "no_input" };
      }
      throw new Error("no daily_input for date");
    }
    const [config, reports, recentTest, accumulated, injury, schedule] = await Promise.all([
      this.store.getPlayerConfig(playerId),
      this.store.listStoredReports(playerId, from, shiftDate(date, -1)),
      this.store.hasRecentTestWithin30d(playerId, date),
      this.store.getDaysAccumulated(playerId, date),
      this.store.getInjuryStatus?.(playerId, date) ?? null,
      this.store.listSchedule?.(playerId, shiftDate(lookback, -6), shiftDate(date, 6)) ?? []
    ]);
    const clearedOn = injury?.cleared_on ?? null;
    const source = pickWearableSource(rows, date);
    const normalized = rows.map((r) => ({ date: r.date, input: normalizeDailyInput(r, source) }));
    const firstLoad = normalized.filter(({ input: i }) => i.internal_load != null || i.external_load != null || i.whoop?.day_strain != null).map((r) => r.date).sort()[0];
    const loadStart = firstLoad != null && firstLoad < from ? null : firstLoad ?? date;
    const mem = new WindowedStore(recentTest, accumulated, loadStart, schedule);
    mem.upsertPlayerConfig(playerId, config ?? {});
    for (const r of normalized) {
      const cleared = clearedOn != null && r.date <= clearedOn;
      mem.upsertDailyInput(playerId, r.date, cleared ? { ...r.input, injury_reported: false } : r.input);
    }
    for (const r of reports) {
      const cleared = clearedOn != null && r.date <= clearedOn;
      mem.upsertDailyReport(playerId, r.date, cleared ? withoutInjury(r.report) : r.report);
    }
    const todayInput = normalizeDailyInput(today, source);
    const byServer = injury?.kind !== undefined && date >= "2026-12-23";
    if (injury != null) {
      todayInput.injury_reported = injury.open || !byServer && todayInput.injury_reported === true && clearedOn !== date;
    }
    const injuryState = injury?.kind != null ? { kind: injury.kind, stage: injury.stage ?? null, areas: injury.areas ?? [], pending: injury.pending === true } : null;
    const injurySince = injury?.open === true && injury.since != null && injury.since < date ? injury.since : null;
    const report = runDailyPipeline(mem, playerId, date, todayInput, { ...pipelineOptions, injury_since: injurySince, injury_state: injuryState });
    if (report.tier === "T0") {
      return { player_id: playerId, status: "skipped", reason: "insufficient_data" };
    }
    if (!dryRun)
      await this.store.upsertDailyReport(playerId, date, report);
    return {
      player_id: playerId,
      status: "ok",
      tier: report.tier,
      prescription: report.prescription.state
    };
  }
}
class SupabasePlayerDataStore {
  config;
  fetchImpl;
  constructor(config) {
    this.config = config;
    this.fetchImpl = config.fetchImpl ?? ((input, init) => fetch(input, init));
  }
  authHeaders() {
    const key = this.config.serviceKey ?? this.config.anonKey;
    const bearer = this.config.jwt ?? key;
    return {
      apikey: key,
      Authorization: `Bearer ${bearer}`,
      "Content-Type": "application/json"
    };
  }
  async request(path, options = {}) {
    const method = options.method ?? "GET";
    const url = new URL(path.replace(/^\//, ""), this.baseUrl());
    if (options.query) {
      for (const [k, v] of Object.entries(options.query)) {
        if (v == null)
          continue;
        url.searchParams.set(k, String(v));
      }
    }
    const resp = await this.fetchImpl(url.toString(), {
      method,
      headers: { ...this.authHeaders(), ...options.headers },
      ...options.body != null ? { body: JSON.stringify(options.body) } : {}
    });
    if (resp.status === 404)
      return null;
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      throw new Error(`supabase ${method} ${path} → ${resp.status}: ${txt || resp.statusText}`);
    }
    if (resp.status === 204)
      return null;
    const text = await resp.text();
    if (text === "")
      return null;
    return JSON.parse(text);
  }
  baseUrl() {
    return this.config.url.endsWith("/") ? this.config.url : `${this.config.url}/`;
  }
  async requestSingle(path, options = {}) {
    const rows = await this.request(path, {
      ...options,
      headers: {
        Accept: "application/vnd.pgrst.object+json",
        ...options.headers ?? {}
      }
    });
    if (rows == null)
      return null;
    if (Array.isArray(rows))
      return rows[0] ?? null;
    return rows;
  }
  async getPlayerConfig(playerId) {
    const row = await this.request(`/rest/v1/player_configs`, {
      query: {
        player_id: `eq.${playerId}`,
        select: "config",
        limit: 1
      }
    });
    return row && row.length > 0 ? row[0].config ?? null : null;
  }
  async upsertPlayerConfig(playerId, cfg) {
    await this.request(`/rest/v1/player_configs`, {
      method: "POST",
      body: { player_id: playerId, config: cfg },
      headers: {
        Prefer: "resolution=merge-duplicates,return=minimal"
      }
    });
  }
  async upsertDailyInput(playerId, date, input) {
    await this.request(`/rest/v1/daily_inputs`, {
      method: "POST",
      body: {
        player_id: playerId,
        date,
        payload: input,
        injury_reported: input.injury_reported ?? false,
        nordic_imbalance_pct: input.nordic_imbalance_pct ?? null,
        is_test_day: input.is_test_day ?? false
      },
      headers: {
        Prefer: "resolution=merge-duplicates,return=minimal"
      }
    });
  }
  async getDailyInput(playerId, date) {
    const row = await this.request(`/rest/v1/daily_inputs`, {
      query: {
        player_id: `eq.${playerId}`,
        date: `eq.${date}`,
        select: "payload,srpe_au,whoop_day_strain_load,wellness_score",
        limit: 1
      }
    });
    if (row == null || row.length === 0)
      return null;
    const r = row[0];
    return {
      player_id: playerId,
      date,
      ...r.payload,
      srpe_au: r.srpe_au,
      whoop_day_strain_load: r.whoop_day_strain_load,
      wellness_score: r.wellness_score
    };
  }
  async upsertDailyReport(playerId, date, report) {
    await this.request(`/rest/v1/daily_reports`, {
      method: "POST",
      body: { player_id: playerId, date, report },
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" }
    });
  }
  async getDailyReport(playerId, date) {
    const row = await this.request(`/rest/v1/daily_reports`, {
      query: {
        player_id: `eq.${playerId}`,
        date: `eq.${date}`,
        select: "report",
        limit: 1
      }
    });
    return row && row.length > 0 ? row[0].report : null;
  }
  async listRawDailyInputs(playerId, from, to) {
    const rows = await this.request(`/rest/v1/daily_inputs`, {
      query: {
        player_id: `eq.${playerId}`,
        and: `(date.gte.${from},date.lte.${to})`,
        select: "date,payload,injury_reported,nordic_imbalance_pct,is_test_day",
        order: "date.asc"
      }
    });
    return rows ?? [];
  }
  async listStoredReports(playerId, from, to) {
    const rows = await this.request(`/rest/v1/daily_reports`, {
      query: {
        player_id: `eq.${playerId}`,
        and: `(date.gte.${from},date.lte.${to})`,
        select: "date,report",
        order: "date.asc"
      }
    });
    return rows ?? [];
  }
  async listSchedule(playerId, from, to) {
    const teams = await this.request(`/rest/v1/players`, {
      query: { id: `eq.${playerId}`, select: "team_id", limit: 1 }
    });
    const teamId = teams?.[0]?.team_id;
    if (!teamId)
      return [];
    const quoted = `"${playerId.replace(/["\\]/g, "\\$&")}"`;
    const [plans, matches] = await Promise.all([
      this.request(`/rest/v1/training_plan`, {
        query: {
          team_id: `eq.${teamId}`,
          or: `(player_id.is.null,player_id.eq.${quoted})`,
          and: `(plan_date.gte.${from},plan_date.lte.${to})`,
          select: "plan_date,session_type,player_id"
        }
      }),
      this.request(`/rest/v1/match_schedule`, {
        query: {
          team_id: `eq.${teamId}`,
          or: `(owner_player_id.is.null,owner_player_id.eq.${quoted})`,
          and: `(match_date.gte.${from},match_date.lte.${to})`,
          select: "match_date,owner_player_id"
        }
      })
    ]);
    return [
      ...(plans ?? []).map((p) => ({ date: p.plan_date, type: p.session_type, individual: p.player_id != null })),
      ...(matches ?? []).map((m) => ({ date: m.match_date, type: "match", individual: m.owner_player_id != null }))
    ];
  }
  async getHistorySeries(playerId, endDate, days) {
    const result = await this.request(`/rest/v1/rpc/get_history_series`, {
      method: "POST",
      body: { p_player_id: playerId, p_end_date: endDate, p_days: days }
    });
    if (result == null) {
      throw new Error(`history not found for ${playerId}`);
    }
    return result;
  }
  async getFlagSignals(playerId, endDate, days) {
    const result = await this.request(`/rest/v1/rpc/get_flag_signals`, {
      method: "POST",
      body: { p_player_id: playerId, p_end_date: endDate, p_days: days }
    });
    return result ?? {};
  }
  async recordTestEvent(event) {
    await this.request(`/rest/v1/test_events`, {
      method: "POST",
      body: event,
      headers: { Prefer: "return=minimal" }
    });
  }
  async listTestEvents(playerId, afterDate) {
    const query = {
      player_id: `eq.${playerId}`,
      select: "*",
      order: "date.desc"
    };
    if (afterDate)
      query.date = `gte.${afterDate}`;
    const result = await this.request(`/rest/v1/test_events`, {
      query
    });
    return result ?? [];
  }
  async hasRecentTestWithin30d(playerId, endDate) {
    const result = await this.request(`/rest/v1/rpc/has_recent_test_within_30d`, {
      method: "POST",
      body: { p_player_id: playerId, p_end_date: endDate }
    });
    return result ?? false;
  }
  async getLatestTestSnapshots(playerId, endDate) {
    const result = await this.request(`/rest/v1/rpc/get_latest_test_snapshots`, {
      method: "POST",
      body: { p_player_id: playerId, p_end_date: endDate }
    });
    return result ?? [];
  }
  async getInjuryStatus(playerId, date) {
    return this.request(`/rest/v1/rpc/get_injury_status`, {
      method: "POST",
      body: { p_player_id: playerId, p_date: date }
    });
  }
  async getDaysAccumulated(playerId, endDate) {
    const result = await this.request(`/rest/v1/rpc/get_days_accumulated`, {
      method: "POST",
      body: { p_player_id: playerId, p_end_date: endDate }
    });
    return result ?? 0;
  }
  async getRestingHrBaseline(playerId, endDate, windowDays = 14) {
    const result = await this.request(`/rest/v1/rpc/get_resting_hr_baseline`, {
      method: "POST",
      body: {
        p_player_id: playerId,
        p_end_date: endDate,
        p_window_days: windowDays
      }
    });
    return result ?? null;
  }
  async getDistanceStats(playerId, startDate, endDate) {
    const result = await this.request(`/rest/v1/rpc/get_distance_stats`, {
      method: "POST",
      body: {
        p_player_id: playerId,
        p_start_date: startDate,
        p_end_date: endDate
      }
    });
    if (result == null) {
      throw new Error(`get_distance_stats returned null for ${playerId}`);
    }
    return result;
  }
  async listPlayersInTeam(teamId) {
    const query = {
      select: "id",
      order: "id.asc"
    };
    if (teamId)
      query.team_id = `eq.${teamId}`;
    const rows = await this.request(`/rest/v1/players`, { query });
    if (rows == null)
      throw new Error("supabase GET /rest/v1/players → 404: URL 확인 필요");
    return rows.map((r) => r.id);
  }
  async getMetricRanking(playerId, metric, days = 7, direction = "desc", limit = 3) {
    const r = await this.request(`/rest/v1/rpc/get_metric_ranking`, {
      method: "POST",
      body: {
        p_player_id: playerId,
        p_metric: metric,
        p_days: days,
        p_direction: direction,
        p_limit: limit
      }
    });
    if (r == null)
      throw new Error("get_metric_ranking returned null");
    return r;
  }
  async getPlayerFullContext(playerId, date) {
    const r = await this.request(`/rest/v1/rpc/get_player_full_context`, {
      method: "POST",
      body: { p_player_id: playerId, p_date: date ?? null }
    });
    if (r == null)
      throw new Error("get_player_full_context returned null");
    return r;
  }
  async getMorningReadiness(date, teamId) {
    const result = await this.request(`/rest/v1/rpc/get_morning_readiness`, {
      method: "POST",
      body: { p_date: date, p_team_id: teamId ?? null }
    });
    if (result == null)
      throw new Error("get_morning_readiness returned null");
    return result;
  }
  async getMetricsBeforeMatches(playerId, daysBefore = 2, lastNMatches = 3) {
    const result = await this.request(`/rest/v1/rpc/get_metrics_before_matches`, {
      method: "POST",
      body: {
        p_player_id: playerId,
        p_days_before: daysBefore,
        p_last_n_matches: lastNMatches
      }
    });
    if (result == null)
      throw new Error("get_metrics_before_matches returned null");
    return result;
  }
  async getTeamDaySummary(date, teamId) {
    const result = await this.request(`/rest/v1/rpc/get_team_day_summary`, {
      method: "POST",
      body: { p_date: date, p_team_id: teamId ?? null }
    });
    if (result == null)
      throw new Error("get_team_day_summary returned null");
    return result;
  }
  async getDayActivity(playerId, date) {
    const result = await this.request(`/rest/v1/rpc/get_day_activity`, {
      method: "POST",
      body: { p_player_id: playerId, p_date: date }
    });
    if (result == null) {
      throw new Error(`get_day_activity returned null for ${playerId}`);
    }
    return result;
  }
  async getHrvOnDaysBeforeMatches(playerId, daysBefore = 2, lastNMatches = 3) {
    const result = await this.request(`/rest/v1/rpc/get_hrv_on_days_before_matches`, {
      method: "POST",
      body: {
        p_player_id: playerId,
        p_days_before: daysBefore,
        p_last_n_matches: lastNMatches
      }
    });
    if (result == null) {
      throw new Error(`get_hrv_on_days_before_matches returned null for ${playerId}`);
    }
    return result;
  }
  async execReadonlySql(sql) {
    const result = await this.request(`/rest/v1/rpc/exec_readonly_sql`, {
      method: "POST",
      body: { p_sql: sql }
    });
    if (result == null) {
      throw new Error("exec_readonly_sql returned null");
    }
    return result;
  }
}
export {
  SupabasePlayerDataStore,
  TeamPipelineRunner,
  shiftDate
};
