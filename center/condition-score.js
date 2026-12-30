// 자동 생성 — 직접 고치지 않는다. center/tools/build-condition-score.ts 참고
(function () {
var M = globalThis.StriveMorning;
var NEED = 14;
var WINDOW = 28;
var USUAL = 80;
var CAP = 69;
var STEP = 15;
var WEIGHT = { fatigue: 25, soreness: 25, sleep: 25, hrv: 15, rhr: 10 };
var clamp = (v, max = 100) => Math.max(0, Math.min(max, v));
var mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
var sd = (a) => {
  const m = mean(a);
  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)));
};
var daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
var r1 = (v) => Math.round(v * 10) / 10;
function hrvLowDays(series, today) {
  const ln = (from, to) => series.filter((p) => p.date >= from && p.date <= to && p.v > 0).map((p) => Math.log(p.v));
  for (let k = 0;k < 3; k++) {
    const d = M.addDays(today, -k), base = ln(M.addDays(d, -WINDOW), M.addDays(d, -1)), week = ln(M.addDays(d, -6), d);
    if (base.length < NEED || week.length < 3)
      return k === 0 ? null : k;
    if (!(mean(week) < mean(base) - 0.5 * sd(base)))
      return k;
  }
  return 3;
}
function conditionScore(rows, now, timezone, med, weight = WEIGHT, cap = CAP) {
  const a = M.assess({ id: "me", name: "", team: "", timezone }, rows, now, med);
  const today = a.today;
  const list = rows.filter((r) => r.date <= today && daysBetween(r.date, today) <= M.FAR_DAYS).sort((x, y) => x.date < y.date ? -1 : 1).map((r) => ({ ...r, w: M.wellness(r.wellness) }));
  const cur = list.find((r) => r.date === today);
  const both = (r) => r?.w?.fatigue != null && r?.w?.soreness != null;
  if (a.pain.length || a.rehab)
    return { state: "pain", answered: both(cur) };
  if (!both(cur))
    return { state: "no_answer" };
  const past = list.filter((r) => r.date < today && daysBetween(r.date, today) <= WINDOW);
  const answered = list.filter((r) => r.date < today).filter(both).slice(-WINDOW);
  if (answered.length < NEED)
    return { state: "collecting", have: answered.length + 1, need: NEED, remaining: NEED - answered.length - 1 };
  const items = [];
  for (const k of ["fatigue", "soreness"]) {
    const v = cur.w[k], m = mean(answered.map((r) => r.w[k]));
    items.push({ key: k, value: r1(11 - v), usual: r1(11 - m), score: clamp(USUAL + (v - m) * 10, v <= 3 ? 40 : 100) });
  }
  const dev = M.pickDevice(list, today);
  const val = (r) => dev ? M.deviceValues(r[dev.key]) : null;
  const at = val(cur);
  if (M.okSleep(at?.sleep) != null) {
    const u = M.usual(list, today, (r) => M.okSleep(val(r)?.sleep), M.FLOOR.sleep);
    if (u)
      items.push({ key: "sleep", value: at.sleep, usual: r1(u.m), score: clamp(USUAL + (at.sleep - u.m) / u.s * STEP) });
  }
  if (at?.hrv > 0) {
    const n = hrvLowDays(list.map((r) => ({ date: r.date, v: val(r)?.hrv ?? 0 })), today);
    if (n != null)
      items.push({ key: "hrv", value: Math.round(at.hrv), usual: Math.round(mean(past.map((r) => val(r)?.hrv).filter((x) => x > 0))), score: [USUAL, 75, 70, 60][n], days: n });
  }
  if (at?.rhr != null) {
    const u = M.usual(list, today, (r) => val(r)?.rhr, M.FLOOR.rhr);
    if (u)
      items.push({ key: "rhr", value: Math.round(at.rhr), usual: Math.round(u.m), score: clamp(USUAL - Math.max(0, at.rhr - u.m) / u.s * STEP) });
  }
  const sum = items.reduce((t, i) => t + weight[i.key], 0);
  const total = Math.round(items.reduce((t, i) => t + i.score * weight[i.key], 0) / sum);
  return {
    state: "score",
    score: a.level === "first" || a.level === "check" ? Math.min(total, cap) : total,
    answers_only: items.length === 2,
    items: items.map((i) => ({ ...i, score: Math.round(i.score) })),
    device: items.length > 2 ? dev.label : null
  };
}
function todaySessions(rows, now, timezone) {
  const list = rows.find((r) => r.date === M.dateIn(timezone, now))?.sessions;
  return (Array.isArray(list) ? list : []).filter((x) => x?.rpe != null && Number.isFinite(Number(x.rpe))).map((x) => ({ period: x.period || null, rpe: Number(x.rpe) }));
}
window.CenterScore = { conditionScore };
})();
