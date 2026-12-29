// 하루에 나눠 넣은 훈련 세션(오전·오후·야간)을 읽고 표시하는 한 곳. HOME, PERSONAL DATA, GPS 표, 선수 상세가 함께 쓴다.
// 하루 값 규칙은 supabase/session-loads.sql, packages/analysis/src/db/raw-input-normalizer.ts 와 같다.
// 시험: bun test ./frontend/tests/sessions.test.ts
(function (root) {
  const KR = { morning: '오전', afternoon: '오후', evening: '야간' };
  const ORDER = { morning: 1, afternoon: 2, evening: 3 };
  const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

  // 합계에 넣을 GPS: 같은 시간대에 코치 기록이 있으면 선수가 올린 기록을 뺀다 (명세 §5.5 D-10). 원본은 그대로 둔다.
  // packages/analysis/src/gps-sessions.ts, supabase/gps-submit.sql 의 gps_sessions_counted 와 같은 규칙
  const KEYS = ['total_distance_m', 'hsr_distance_m', 'sprint_distance_m', 'accel_b3_efforts', 'decel_b3_efforts', 'max_velocity_kmh', 'duration_min'];
  const byPlayer = (s) => String(s.source ?? '').startsWith('player_');
  const same = (a, b) => num(a.total_distance_m) != null && num(b.total_distance_m) != null
    && KEYS.every((k) => { const x = num(a[k]), y = num(b[k]); return x == null || y == null || Math.abs(x - y) <= 0.5; });
  function counted(gps) {
    const l = (Array.isArray(gps) ? gps : []).filter(Boolean), coach = l.filter((s) => !byPlayer(s));
    return l.filter((s) => !byPlayer(s) || !coach.some((c) => (s.period && c.period ? s.period === c.period : same(s, c))));
  }

  // gps: 같은 날의 gps_sessions. 같은 시간대의 GPS 시간을 선수가 넣은 시간보다 먼저 쓴다 (서버가 이미 맞춘 목록이면 생략)
  function list(sessions, gps) {
    const min = (p) => (p ? counted(gps).filter((g) => g?.period === p).reduce((a, g) => a + (num(g.duration_min) || 0), 0) : 0);
    return (Array.isArray(sessions) ? sessions : []).filter((s) => num(s?.rpe) != null)
      .map((s) => ({ ...s, period: s.period || null, rpe: num(s.rpe), duration_min: min(s.period) || num(s.duration_min) || null }))
      .sort((a, b) => (ORDER[a.period] ?? 9) - (ORDER[b.period] ?? 9));
  }
  // 하루 값: 시간을 모두 알 때만 시간 비중 평균과 합계. 하나라도 모르면 단순 평균만
  function day(l) {
    if (!l.length) return { rpe: null, duration_min: null, srpe: null };
    const known = l.every((s) => s.duration_min > 0), sum = (f) => l.reduce((a, s) => a + f(s), 0);
    const total = known ? sum((s) => s.duration_min) : null, srpe = known ? sum((s) => s.rpe * s.duration_min) : null;
    return { rpe: known ? srpe / total : sum((s) => s.rpe) / l.length, duration_min: total, srpe };
  }
  const name = (s) => KR[s.period] || '';
  const text = (s) => `${[name(s), `RPE ${s.rpe}`].filter(Boolean).join(' ')}${s.duration_min ? ` · ${Math.round(s.duration_min)}분` : ''}`;
  root.StriveSessions = { counted, list, day, name, text, line: (l) => l.map(text).join(' / '), short: (l) => l.map((s) => [name(s), s.rpe].filter((x) => x !== '').join(' ')).join(' · ') };
})(typeof window !== 'undefined' ? window : globalThis);
