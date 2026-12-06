// TRIMP (Edwards) — Training Impulse by HR zone weighting
// sports-science-advisor §5.1 + §5.5 D-04
//
// 존별 가중치 (Edwards, 5-zone):
//   Z1: 50 – <60% HRmax → 1
//   Z2: 60 – <70%       → 2
//   Z3: 70 – <80%       → 3
//   Z4: 80 – <90%       → 4
//   Z5: ≥ 90%           → 5
//   <50% HRmax 는 제외 (존 0).
//
// TRIMP = Σ(가중치 × 존별 시간(분))
//
// 입력 모드:
//   A) zone_minutes 직접: { z1,...,z5 } (WHOOP Workout 매핑용). HRmax 불필요.
//   B) hr_samples: [{ bpm, duration_min }, ...] + HRmax 로 존 자동 분류.
//
// HRmax 우선순위 (B 모드):
//   ① measured_hrmax       (테스트·경기 실측) — confidence 변화 없음
//   ② wearable_hrmax       (웨어러블 기록 최고값) — 변화 없음
//   ③ age → 208 − 0.7 × age (Tanaka 2001) — confidence 1단계 하향
//
// TRIMP 자체는 MVP에서 표시·추세용이며 ACWR 입력 폴백 체인에는 포함되지 않음.

import type {
  TrimpInput,
  TrimpResult,
  TrimpZoneMinutes,
  TrimpHrmaxSource,
} from "./types.js";

const WEIGHTS: Readonly<Record<keyof TrimpZoneMinutes, number>> = {
  z1: 1,
  z2: 2,
  z3: 3,
  z4: 4,
  z5: 5,
};

const ZONE_CUTOFFS_PCT: ReadonlyArray<{ min: number; key: keyof TrimpZoneMinutes }> = [
  { min: 50, key: "z1" },
  { min: 60, key: "z2" },
  { min: 70, key: "z3" },
  { min: 80, key: "z4" },
  { min: 90, key: "z5" },
];

function emptyZones(): TrimpZoneMinutes {
  return { z1: 0, z2: 0, z3: 0, z4: 0, z5: 0 };
}

function assertNonNegative(name: string, v: number): void {
  if (!Number.isFinite(v) || v < 0) {
    throw new Error(`computeTrimp: ${name} must be a non-negative number (got ${v})`);
  }
}

function resolveHrmax(
  input: TrimpInput,
): { hrmax: number; source: TrimpHrmaxSource; confidence_adjust: 0 | -1 } | null {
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

function classifyZone(bpm: number, hrmax: number): keyof TrimpZoneMinutes | null {
  const pct = (bpm / hrmax) * 100;
  if (pct < 50) return null;
  // Find highest cutoff that pct meets or exceeds.
  let z: keyof TrimpZoneMinutes = "z1";
  for (const c of ZONE_CUTOFFS_PCT) {
    if (pct >= c.min) z = c.key;
    else break;
  }
  return z;
}

export function computeTrimp(input: TrimpInput): TrimpResult {
  // --- Mode A: direct zone_minutes ---
  if (input.zone_minutes != null) {
    const zm = input.zone_minutes;
    (Object.keys(WEIGHTS) as (keyof TrimpZoneMinutes)[]).forEach((k) =>
      assertNonNegative(`zone_minutes.${k}`, zm[k] ?? 0),
    );
    const zones: TrimpZoneMinutes = {
      z1: zm.z1 ?? 0,
      z2: zm.z2 ?? 0,
      z3: zm.z3 ?? 0,
      z4: zm.z4 ?? 0,
      z5: zm.z5 ?? 0,
    };
    const trimp =
      zones.z1 * WEIGHTS.z1 +
      zones.z2 * WEIGHTS.z2 +
      zones.z3 * WEIGHTS.z3 +
      zones.z4 * WEIGHTS.z4 +
      zones.z5 * WEIGHTS.z5;
    return {
      trimp,
      zone_minutes: zones,
      hrmax_used: null,
      hrmax_source: "direct_zone_minutes",
      confidence_adjust: 0,
      excluded_below_50pct_min: 0,
    };
  }

  // --- Mode B: hr_samples ---
  if (input.hr_samples == null || input.hr_samples.length === 0) {
    throw new Error(
      "computeTrimp: either zone_minutes or hr_samples (non-empty) must be provided",
    );
  }

  const resolved = resolveHrmax(input);
  if (resolved == null) {
    throw new Error(
      "computeTrimp: HRmax source required for hr_samples mode (measured_hrmax, wearable_hrmax, or age)",
    );
  }

  const zones = emptyZones();
  let excluded = 0;
  for (const s of input.hr_samples) {
    assertNonNegative("hr_samples[].bpm", s.bpm);
    assertNonNegative("hr_samples[].duration_min", s.duration_min);
    if (s.duration_min === 0) continue;
    const z = classifyZone(s.bpm, resolved.hrmax);
    if (z == null) {
      excluded += s.duration_min;
      continue;
    }
    zones[z] += s.duration_min;
  }

  const trimp =
    zones.z1 * WEIGHTS.z1 +
    zones.z2 * WEIGHTS.z2 +
    zones.z3 * WEIGHTS.z3 +
    zones.z4 * WEIGHTS.z4 +
    zones.z5 * WEIGHTS.z5;

  return {
    trimp,
    zone_minutes: zones,
    hrmax_used: resolved.hrmax,
    hrmax_source: resolved.source,
    confidence_adjust: resolved.confidence_adjust,
    excluded_below_50pct_min: excluded,
  };
}
