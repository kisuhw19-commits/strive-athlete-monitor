// Session Wellness Score (W-01) — T3-T4 readiness proxy
// sports-science-advisor §5.1 + §5.5 W-01
//
// 문항 변환 (모두 1-5로 맞춤, 높을수록 좋음):
//   sleep_hours:      <5→1, 5-<6→2, 6-<7→3, 7-<8→4, ≥8→5
//   mood:             1-5 그대로 (1 매우 나쁨 → 5 매우 좋음)
//   muscle_soreness:  입력 1(없음)~5(매우 심함) → `6 − 값` 역변환
//   stress:           입력 1(없음)~5(매우 높음) → `6 − 값` 역변환
//
// 점수:
//   wellness = mean( 응답된 문항의 (점수 − 1) / 4 ) × 100     // 0-100
//   응답 문항 < 2 → null (M6 2문항 폴백도 동일 공식)

import type { WellnessInputs, WellnessResult } from "./types.js";

function binSleep(hours: number | null | undefined): number | null {
  if (hours == null || !Number.isFinite(hours) || hours < 0) return null;
  if (hours < 5) return 1;
  if (hours < 6) return 2;
  if (hours < 7) return 3;
  if (hours < 8) return 4;
  return 5;
}

function assertLikert1to5(name: string, v: number | null | undefined): number | null {
  if (v == null) return null;
  if (!Number.isFinite(v) || v < 1 || v > 5) {
    throw new Error(`computeWellness: ${name} must be in [1, 5] (got ${v})`);
  }
  return v;
}

export function computeWellness(inputs: WellnessInputs): WellnessResult {
  const sleep = binSleep(inputs.sleep_hours);
  const mood = assertLikert1to5("mood", inputs.mood);
  const soreness_raw = assertLikert1to5(
    "muscle_soreness",
    inputs.muscle_soreness,
  );
  const stress_raw = assertLikert1to5("stress", inputs.stress);

  const soreness = soreness_raw == null ? null : 6 - soreness_raw;
  const stress = stress_raw == null ? null : 6 - stress_raw;

  const normalized_scores = { sleep, mood, muscle_soreness: soreness, stress };

  const responded = [sleep, mood, soreness, stress].filter(
    (v): v is number => v != null,
  );

  if (responded.length < 2) {
    return { score: null, responded_count: responded.length, normalized_scores };
  }

  const score =
    (responded.reduce((acc, v) => acc + (v - 1) / 4, 0) / responded.length) *
    100;

  return { score, responded_count: responded.length, normalized_scores };
}
