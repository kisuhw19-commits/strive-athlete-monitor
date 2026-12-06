// frontend/mapper.js — 선수 PWA form state → Supabase daily_inputs.payload 매퍼.
// 공용 모듈이라 HTML 과 동일 로직을 Node 에서 require 해서 검증.

import { describe, expect, it } from "vitest";
// @ts-expect-error — plain JS module without types
import { mapStateToDailyInputPayload } from "../../../frontend/mapper.js";

type FormState = {
  rpe: number | null;
  session_type: string | null;
  duration_min: number | null;
  pain_areas: string[];
  wellness: {
    sleep_hours: number | null;
    mood: number | null;
    muscle_soreness: number | null;
    stress: number | null;
  };
};

function baseState(overrides: Partial<FormState> = {}): FormState {
  return {
    rpe: 6,
    session_type: "field",
    duration_min: 60,
    pain_areas: [],
    wellness: {
      sleep_hours: 7,
      mood: 4,
      muscle_soreness: 3,
      stress: 2,
    },
    ...overrides,
  };
}

describe("mapStateToDailyInputPayload", () => {
  it("기본 T1 입력 → internal_load + session 만, wellness 없음, injury false", () => {
    const { payload, injury_reported } = mapStateToDailyInputPayload(
      baseState(),
      "T1",
    );
    expect(injury_reported).toBe(false);
    expect(payload.internal_load).toEqual({
      rpe: 6,
      duration_min: 60,
      session_type: "field",
    });
    expect(payload.session).toEqual({ session_type: "field" });
    expect(payload.wellness_self_report).toBeUndefined();
    expect(payload.pain_areas).toBeUndefined();
  });

  it("T3 tier 는 wellness_self_report 포함", () => {
    const { payload } = mapStateToDailyInputPayload(baseState(), "T3");
    expect(payload.wellness_self_report).toEqual({
      sleep_hours: 7,
      mood: 4,
      muscle_soreness: 3,
      stress: 2,
    });
  });

  it("pain_areas 에 '없음' 만 있으면 injury_reported=false + pain_areas omit", () => {
    const { payload, injury_reported } = mapStateToDailyInputPayload(
      baseState({ pain_areas: ["없음"] }),
      "T1",
    );
    expect(injury_reported).toBe(false);
    expect(payload.pain_areas).toBeUndefined();
  });

  it("실제 통증 → injury_reported=true + '없음' 필터링", () => {
    const { payload, injury_reported } = mapStateToDailyInputPayload(
      baseState({ pain_areas: ["없음", "햄스트링"] }),
      "T1",
    );
    expect(injury_reported).toBe(true);
    expect(payload.pain_areas).toEqual(["햄스트링"]);
  });

  it("T2 는 wellness 데이터 있어도 payload 에 포함 안 함 (T3 전용)", () => {
    const { payload } = mapStateToDailyInputPayload(baseState(), "T2");
    expect(payload.wellness_self_report).toBeUndefined();
  });

  it("session_type='match' 보존 — AI RPC get_hrv_on_days_before_matches 전제", () => {
    const { payload } = mapStateToDailyInputPayload(
      baseState({ session_type: "match", rpe: 9, duration_min: 95 }),
      "T1",
    );
    expect(payload.session.session_type).toBe("match");
    expect(payload.internal_load.session_type).toBe("match");
    expect(payload.internal_load.rpe).toBe(9);
    expect(payload.internal_load.duration_min).toBe(95);
  });

  it("null state 값들도 안전하게 payload 에 그대로 담김", () => {
    const { payload } = mapStateToDailyInputPayload(
      baseState({ rpe: null, duration_min: null, session_type: null }),
      "T1",
    );
    expect(payload.internal_load.rpe).toBeNull();
    expect(payload.internal_load.duration_min).toBeNull();
    expect(payload.internal_load.session_type).toBeNull();
  });

  it("pain_areas 가 배열이 아니면 안전 처리 (undefined 방지)", () => {
    const { payload, injury_reported } = mapStateToDailyInputPayload(
      // @ts-expect-error — defensive test
      baseState({ pain_areas: undefined }),
      "T1",
    );
    expect(injury_reported).toBe(false);
    expect(payload.pain_areas).toBeUndefined();
  });
});
