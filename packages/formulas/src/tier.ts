// Tier 자동 판정 + default_tier_cap 적용 + confidence 산출
// sports-science-advisor §4.5.2 + §4.5.4 + §4.5.5
//
// 판정 순서 (§4.5.2):
//   external_load 존재 ─┬─ whoop 존재 → T1 (full)
//                      └─ 아니면      → T1 + variant T1' (GPS만, HRV 결측)
//   external_load 없음 ─┬─ whoop 존재                                              → T2
//                      ├─ 최근 30일 내 테스트 데이터 AND internal_load.rpe 존재      → T3
//                      ├─ internal_load.rpe + duration 존재                        → T4
//                      └─ 그 외                                                   → T0
//
// default_tier_cap (§4.5.5):
//   코치 지정 cap 초과 시 cap 으로 하향. 서열은 T0 < T4 < T3 < T2 < T1.
//   (T1' 도 cap 적용 시 "T1 과 동급" 으로 간주 — cap=T2 면 T2 로 강등되고 variant 는 소실)
//
// confidence (§4.5.4):
//   high          : T1 ≥ 21일 축적
//   medium        : T2 OR (T1 < 21일)
//   low           : T3 OR (T2 < 14일)
//   advisory_only : T4 OR (T3 < 14일)
//   T0            : null (분석 자체 불가)
//
// 주의:
//   - T1' 는 §7.2 출력 enum (T0..T4) 에 포함되지 않아 `tier_variant` 별도 필드로 표현.
//   - confidence 계산 시 T1' 는 T1 동등 처리 (HRV 결측은 별도 플래그 책임).
//   - `days_accumulated` 미지정 시 보수적으로 "하한" 적용 (T1→medium, T2→low, T3→advisory_only).

import type {
  Tier,
  Confidence,
  TierInput,
  TierResult,
  TierBase,
} from "./types.js";

const TIER_ORDER: Readonly<Record<TierBase, number>> = {
  T0: 0,
  T4: 1,
  T3: 2,
  T2: 3,
  T1: 4,
};

function hasAnyField(obj: Record<string, unknown> | null | undefined): boolean {
  if (obj == null) return false;
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (v != null) return true;
  }
  return false;
}

function autoDetectTier(
  input: TierInput,
): { tier: TierBase; variant: "T1_prime" | null; reason: string } {
  const hasExternal = hasAnyField(input.external_load ?? null);
  const hasWhoop = hasAnyField(input.whoop ?? null);
  const rpe = input.internal_load?.rpe;
  const duration = input.internal_load?.duration_min;
  const hasRpe = rpe != null && Number.isFinite(rpe);
  const hasDuration =
    duration != null && Number.isFinite(duration) && duration > 0;
  const hasRecentTest = input.has_recent_test_within_30d === true;

  if (hasExternal) {
    if (hasWhoop) {
      return { tier: "T1", variant: null, reason: "external_load + whoop" };
    }
    return {
      tier: "T1",
      variant: "T1_prime",
      reason: "external_load without whoop (GPS만, HRV 결측)",
    };
  }
  if (hasWhoop) {
    return { tier: "T2", variant: null, reason: "whoop without external_load" };
  }
  if (hasRecentTest && hasRpe) {
    return {
      tier: "T3",
      variant: null,
      reason: "internal_load.rpe + recent test within 30d",
    };
  }
  if (hasRpe && hasDuration) {
    return {
      tier: "T4",
      variant: null,
      reason: "internal_load.rpe + duration only",
    };
  }
  return { tier: "T0", variant: null, reason: "no input blocks present" };
}

function applyCap(
  auto: TierBase,
  cap: Tier | null | undefined,
): { tier: TierBase; capped: boolean } {
  if (cap == null) return { tier: auto, capped: false };
  const capLevel = TIER_ORDER[cap as TierBase];
  const autoLevel = TIER_ORDER[auto];
  if (autoLevel > capLevel) {
    return { tier: cap as TierBase, capped: true };
  }
  return { tier: auto, capped: false };
}

function computeConfidence(
  tier: TierBase,
  days_accumulated: number | null | undefined,
): Confidence | null {
  if (tier === "T0") return null;
  const d = days_accumulated ?? -1; // 미지정은 하한으로 처리
  if (tier === "T1") return d >= 21 ? "high" : "medium";
  if (tier === "T2") return d >= 14 ? "medium" : "low";
  if (tier === "T3") return d >= 14 ? "low" : "advisory_only";
  // T4
  return "advisory_only";
}

export function computeTier(input: TierInput): TierResult {
  const auto = autoDetectTier(input);
  const capped = applyCap(auto.tier, input.default_tier_cap);
  // cap 적용으로 T1 → 그 이하로 내려가면 variant 는 소실
  const finalVariant: "T1_prime" | null =
    capped.tier === "T1" ? auto.variant : null;
  const confidence = computeConfidence(capped.tier, input.days_accumulated);
  return {
    tier: capped.tier,
    tier_variant: finalVariant,
    tier_before_cap: auto.tier,
    cap_applied: capped.capped,
    reason: auto.reason,
    confidence,
    days_accumulated_used: input.days_accumulated ?? null,
  };
}
