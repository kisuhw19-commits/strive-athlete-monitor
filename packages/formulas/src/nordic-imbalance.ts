// Nordic L/R Max Force imbalance
// sports-science-advisor §6.2 Q9 + §5.5 B-05 (L/R 재계산 원칙)

import type { NordicImbalanceResult } from "./types.js";

export function computeNordicImbalance(
  l_max_force_n: number,
  r_max_force_n: number,
  threshold_pct = 10.0,
): NordicImbalanceResult {
  if (l_max_force_n <= 0 || r_max_force_n <= 0) {
    throw new Error(
      `computeNordicImbalance: force values must be positive (L=${l_max_force_n}, R=${r_max_force_n})`,
    );
  }
  const imbalance_pct =
    (Math.abs(l_max_force_n - r_max_force_n) /
      Math.max(l_max_force_n, r_max_force_n)) *
    100;
  return {
    imbalance_pct,
    flag_triggered: imbalance_pct > threshold_pct,
    threshold_used: threshold_pct,
  };
}
