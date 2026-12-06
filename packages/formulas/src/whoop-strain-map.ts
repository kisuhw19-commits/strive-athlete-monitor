// WHOOP Day Strain → load (AU) 매핑
// sports-science-advisor §5.3 Composite (Q13)
//
// 공식:   load_au = (day_strain / 21) × 100 × (duration_min / 60)
// duration_min 폴백 체인:
//   1) 입력 duration_min
//   2) workout_duration_min (WHOOP Workout 합산)  — 결측 시
//   3) 60 min 가정 + confidence 1단계 하향
// day_strain은 WHOOP Strain 0-21 scale.

import type {
  WhoopStrainToLoadResult,
  WhoopDurationSource,
} from "./types.js";

export function computeWhoopStrainToLoad(
  day_strain: number,
  duration_min?: number | null,
  workout_duration_min?: number | null,
): WhoopStrainToLoadResult {
  if (!Number.isFinite(day_strain) || day_strain < 0 || day_strain > 21) {
    throw new Error(
      `computeWhoopStrainToLoad: day_strain must be in [0, 21] (got ${day_strain})`,
    );
  }

  let duration_min_used: number;
  let duration_source: WhoopDurationSource;
  let confidence_adjust: 0 | -1 = 0;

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

  const load_au = (day_strain / 21) * 100 * (duration_min_used / 60);

  return { load_au, duration_min_used, duration_source, confidence_adjust };
}
