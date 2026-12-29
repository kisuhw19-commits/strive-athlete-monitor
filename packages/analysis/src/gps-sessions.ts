// 하루 GPS 가운데 합계에 넣을 기록 (명세 §5.5 D-10). 저장된 원본은 바꾸지 않는다.
// 같은 규칙이 세 곳에 있다: 이 파일(자동 분석·AI 처방·ACWR 표), frontend/sessions.js, supabase/gps-submit.sql 의 gps_sessions_counted.
// 고치면 셋을 함께 고친다. 기준값은 qa/fixtures/gps-overlap.json

type Row = Record<string, unknown>;
const KEYS = ["total_distance_m", "hsr_distance_m", "sprint_distance_m", "accel_b3_efforts", "decel_b3_efforts", "max_velocity_kmh", "duration_min"];
const num = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const byPlayer = (s: Row): boolean => String(s.source ?? "").startsWith("player_");

/** 시간대를 모를 때: 총거리가 둘 다 있고, 둘 다 있는 값이 모두 같다 (반올림 차이 0.5 까지) */
function sameValues(a: Row, b: Row): boolean {
  if (num(a.total_distance_m) == null || num(b.total_distance_m) == null) return false;
  return KEYS.every((k) => { const x = num(a[k]), y = num(b[k]); return x == null || y == null || Math.abs(x - y) <= 0.5; });
}

/** 같은 시간대에 코치 기록이 있으면 선수가 올린 기록을 뺀다. 승인 여부는 보지 않는다 */
export function countedGps<T extends Row>(sessions: ReadonlyArray<T>): T[] {
  const coach = sessions.filter((s) => !byPlayer(s));
  return sessions.filter((s) => !byPlayer(s) || !coach.some((c) => (s.period && c.period ? s.period === c.period : sameValues(s, c))));
}
