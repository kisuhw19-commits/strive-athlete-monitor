// Test-based fitness index (B-07) — 월별 "체력 base"
// sports-science-advisor §5.3 + §7.1.1 (Q11 Close)
//
// 정의: 최근 30일 내 CMJ·Nordic·30m_sprint·IMTP 테스트의 개인 z-score 가중합.
//   z_i = (latest_i − baseline_mean_i) / baseline_sd_i
//   direction_adjusted_z_i = z_i                     (higher_is_better)
//                          = −z_i                    (lower_is_better, 30m_sprint 등)
//   index = Σ(weight_i × direction_adjusted_z_i) / Σ(weight_i)
//
// 명세 중요 주석 (Q11):
//   - 월별 "체력 base" 로만 저장, 일일 처방 룰 수치 조정에는 사용하지 않음 (v1.1).
//   - 일일 UI 에서는 "base 대비 테스트 신뢰도 참고" 정보로만 표시.
//
// 입력 수집은 호출 측 책임:
//   - baseline_mean/sd 는 선수 개인의 과거 모집단 통계 (예: 지난 6개월 분기별)
//   - latest_value 는 최근 30일 내 측정값
//   - 둘 중 하나라도 결측이거나 SD=0 이면 해당 컴포넌트는 drop
//
// 가중치는 명세 미지정 → 기본 1.0 (동일 가중). 옵션으로 override.

import type {
  TestFitnessIndexInput,
  TestFitnessIndexResult,
  TestFitnessComponent,
  TestFitnessComponentResult,
  TestFitnessTestType,
} from "./types.js";

const EXPECTED_TESTS: ReadonlyArray<TestFitnessTestType> = [
  "CMJ",
  "Nordic",
  "30m_sprint",
  "IMTP",
];

function validateComponent(c: TestFitnessComponent): void {
  if (!EXPECTED_TESTS.includes(c.test_type)) {
    throw new Error(
      `computeTestFitnessIndex: unexpected test_type "${c.test_type}" (expected ${EXPECTED_TESTS.join("/")})`,
    );
  }
  if (!Number.isFinite(c.baseline_mean)) {
    throw new Error(
      `computeTestFitnessIndex: ${c.test_type}.baseline_mean must be finite`,
    );
  }
  if (!Number.isFinite(c.baseline_sd) || c.baseline_sd < 0) {
    throw new Error(
      `computeTestFitnessIndex: ${c.test_type}.baseline_sd must be a non-negative number`,
    );
  }
  if (!Number.isFinite(c.latest_value)) {
    throw new Error(
      `computeTestFitnessIndex: ${c.test_type}.latest_value must be finite`,
    );
  }
  if (c.weight != null && (!Number.isFinite(c.weight) || c.weight < 0)) {
    throw new Error(
      `computeTestFitnessIndex: ${c.test_type}.weight must be non-negative`,
    );
  }
}

export function computeTestFitnessIndex(
  input: TestFitnessIndexInput,
): TestFitnessIndexResult {
  const min_components = input.min_components ?? 2;
  const providedTypes = new Set<TestFitnessTestType>();
  const used: TestFitnessComponentResult[] = [];
  const dropped: Array<{ test_type: TestFitnessTestType; reason: string }> = [];

  for (const c of input.components ?? []) {
    validateComponent(c);
    if (providedTypes.has(c.test_type)) {
      throw new Error(
        `computeTestFitnessIndex: duplicate test_type "${c.test_type}"`,
      );
    }
    providedTypes.add(c.test_type);

    if (c.baseline_sd === 0) {
      dropped.push({ test_type: c.test_type, reason: "baseline_sd=0" });
      continue;
    }

    const z = (c.latest_value - c.baseline_mean) / c.baseline_sd;
    const directionAdjusted =
      c.direction === "lower_is_better" ? -z : z;
    const weight = c.weight ?? 1.0;

    used.push({
      test_type: c.test_type,
      z_score: z,
      direction_adjusted_z: directionAdjusted,
      weight,
      direction: c.direction,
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
      min_components_required: min_components,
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
      min_components_required: min_components,
    };
  }

  const weightedSum = used.reduce(
    (a, c) => a + c.weight * c.direction_adjusted_z,
    0,
  );

  return {
    index: weightedSum / totalWeight,
    components: used,
    missing,
    dropped,
    components_used: used.length,
    min_components_required: min_components,
  };
}
