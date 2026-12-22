// 선수 PWA form state → Supabase daily_inputs.payload (jsonb) 매퍼.
// 브라우저 (<script src>) 와 Node 테스트 양쪽에서 로드.
//
// DB 가 기대하는 payload 구조:
//   internal_load.{rpe, duration_min, session_type}
//   session.{session_type}
//   wellness_self_report.{sleep_hours, mood, muscle_soreness, stress}  (T3 에서만)
//   pain_areas: string[]                                               (없으면 omit)
//   pain_detail: string | null                                         (통증 있음일 때 증상)
// 플래그:
//   injury_reported = pain_areas 에 '없음' 외 값이 있으면 true

(function (root) {
  function mapStateToDailyInputPayload(state, playerTier) {
    const painList = Array.isArray(state.pain_areas) ? state.pain_areas : [];
    const hasPain =
      painList.length > 0 &&
      !(painList.length === 1 && painList[0] === "없음");

    const payload = {
      internal_load: {
        rpe: state.rpe,
        duration_min: state.duration_min,
        session_type: state.session_type,
      },
      session: { session_type: state.session_type },
    };
    if (hasPain) {
      payload.pain_areas = painList.filter(function (a) { return a !== "없음"; });
      const detail = String(state.pain_detail || "").trim();
      if (detail) payload.pain_detail = detail;
    }
    // "없음" 을 직접 누른 경우만 빈 목록을 보낸다 (부상 상태 해제는 코치의 복귀 확인으로만 한다)
    if (!hasPain && state.pain_none === true) payload.pain_areas = [];
    // 한 문항도 답하지 않았으면 보내지 않는다 (앱에서 입력한 웰니스를 빈 값으로 덮지 않기 위해)
    const answered = state.wellness && Object.values(state.wellness).some(function (v) { return v != null; });
    if (playerTier === "T3" && answered) {
      payload.wellness_self_report = {
        sleep_hours: state.wellness.sleep_hours,
        mood: state.wellness.mood,
        muscle_soreness: state.wellness.muscle_soreness,
        stress: state.wellness.stress,
      };
    }
    return { payload: payload, injury_reported: hasPain };
  }

  // 브라우저: window.StriveMapper
  // Node:    module.exports
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { mapStateToDailyInputPayload: mapStateToDailyInputPayload };
  } else {
    root.StriveMapper = { mapStateToDailyInputPayload: mapStateToDailyInputPayload };
  }
})(typeof window !== "undefined" ? window : globalThis);
