// Monotony / Strain — Foster
// sports-science-advisor §5.3 + §5.5 B-01 (population SD, N=7) + §5.5 D-01 (SD=0 handling)

import type { MonotonyResult } from "./types.js";

export function computeMonotony(
  daily_loads_7d: ReadonlyArray<number | null>,
): MonotonyResult {
  if (daily_loads_7d.length !== 7) {
    throw new Error(
      `computeMonotony: expected 7 days, got ${daily_loads_7d.length}`,
    );
  }

  const missing = daily_loads_7d.filter((v) => v == null).length;

  // §5.5 D-01: 창 내 결측일 >= 3 → monotony/strain null (산출 불가)
  if (missing >= 3) {
    return { sum: 0, mean: 0, sd: 0, monotony: null, strain: null, flags: [] };
  }

  // null은 0으로 치환 (missing<3 일 때)
  const loads = daily_loads_7d.map((v) => v ?? 0);
  const sum = loads.reduce((a, b) => a + b, 0);
  const mean = sum / 7;

  // Population SD, N=7 (§5.5 B-01)
  const variance = loads.reduce((acc, v) => acc + (v - mean) ** 2, 0) / 7;
  const sd = Math.sqrt(variance);

  // §5.5 D-01: 7일 전부 0 → monotony null, strain 0, 플래그 없음
  if (sum === 0) {
    return { sum: 0, mean: 0, sd: 0, monotony: null, strain: 0, flags: [] };
  }

  // §5.5 D-01: SD=0 & mean>0 → monotony null + monotony_high warn (sd_zero)
  // Infinity는 저장·전송 금지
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
          evidence: { reason: "sd_zero" },
        },
      ],
    };
  }

  const monotony = mean / sd;
  const strain = sum * monotony;

  const flags: MonotonyResult["flags"] = [];
  // §6.2: monotony > 2.0 → monotony_high warn
  if (monotony > 2.0) {
    flags.push({
      type: "monotony_high",
      severity: "warn",
      evidence: { reason: "exceeds_threshold" },
    });
  }

  return { sum, mean, sd, monotony, strain, flags };
}
