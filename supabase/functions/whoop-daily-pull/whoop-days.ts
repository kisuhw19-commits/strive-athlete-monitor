// WHOOP v2 응답 → 날짜별 저장 값. 네트워크·DB 없는 순수 함수라 따로 시험할 수 있다.
//
// 날짜 규칙 — "그날" = 선수가 있는 곳(timezone_offset)에서 잠에서 깬 날:
//   수면    : 깬 시각(end)의 현지 날짜. 낮잠(nap)은 제외
//   회복·HRV: 연결된 수면(sleep_id)의 날짜
//   스트레인: 그 주기(cycle)를 시작한 수면의 날짜. 진행 중인 주기는 값이 계속 바뀌므로 저장하지 않음
// UTC 문자열을 앞 10자리로 자르면 한국·말레이시아의 아침 기상이 전날로 저장되므로 그렇게 하지 않는다.

type Rec = Record<string, any>;

export interface WhoopDay {
  source: "whoop";
  hrv_rmssd_ms?: number;
  hrv_sdnn_ms?: number; // 기존 화면·RPC 가 읽는 이름. 값은 RMSSD
  resting_hr_bpm?: number;
  recovery_score?: number;
  sleep_hours?: number;
  sleep_performance?: number;
  day_strain?: number;
  average_hr_bpm?: number;
  kilojoule?: number;
  recorded_at?: string;
}

const DEFAULT_OFFSET = "+09:00";
const MS_HOUR = 3_600_000;

export function localDate(iso: string, offset?: string | null, addHours = 0): string | null {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const o = offset === "Z" ? "+00:00" : (offset ?? DEFAULT_OFFSET);
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(o) ?? /^([+-])(\d{2}):?(\d{2})$/.exec(DEFAULT_OFFSET)!;
  const min = (Number(m[2]) * 60 + Number(m[3])) * (m[1] === "-" ? -1 : 1);
  return new Date(t + min * 60_000 + addHours * MS_HOUR).toISOString().slice(0, 10);
}

const n = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;
const scored = (r: Rec) => r?.score != null && (r.score_state == null || r.score_state === "SCORED");

// 침대에 있던 시간이 아니라 실제로 잔 시간 (얕은 + 깊은 + REM)
export function asleepHours(sleep: Rec): number | undefined {
  const s = sleep?.score?.stage_summary;
  const parts = [s?.total_light_sleep_time_milli, s?.total_slow_wave_sleep_time_milli, s?.total_rem_sleep_time_milli].map(n);
  if (parts.some((p) => p == null)) return undefined;
  const h = (parts as number[]).reduce((a, b) => a + b, 0) / MS_HOUR;
  return h > 0 ? Math.round(h * 100) / 100 : undefined;
}

export function buildWhoopDays(
  input: { recoveries: Rec[]; sleeps: Rec[]; cycles: Rec[] },
): Map<string, WhoopDay> {
  const days = new Map<string, WhoopDay>();
  const put = (date: string | null, patch: Partial<WhoopDay>, at?: string) => {
    if (date == null) return;
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    if (Object.keys(clean).length === 0) return;
    const cur = days.get(date) ?? { source: "whoop" as const };
    const recorded_at = [cur.recorded_at, at].filter((x): x is string => !!x).sort().pop();
    days.set(date, { ...cur, ...clean, ...(recorded_at ? { recorded_at } : {}) });
  };

  const main = input.sleeps.filter((s) => s?.nap !== true && s?.end);
  const sleepDate = new Map<string, string>();
  const cycleDate = new Map<string, string>();
  const longest = new Map<string, number>();
  for (const s of main) {
    const date = localDate(s.end, s.timezone_offset);
    if (date == null) continue;
    if (s.id != null) sleepDate.set(String(s.id), date);
    if (s.cycle_id != null) cycleDate.set(String(s.cycle_id), date);
    const h = scored(s) ? asleepHours(s) : undefined;
    // 같은 날 수면이 둘로 나뉘면 가장 긴 것을 그날의 밤잠으로 본다
    if (h == null || h <= (longest.get(date) ?? 0)) continue;
    longest.set(date, h);
    put(date, { sleep_hours: h, sleep_performance: n(s.score.sleep_performance_percentage) }, s.end);
  }

  // 수면 기록이 없는 주기: 시작(보통 잠든 시각) + 12시간의 날짜로 추정
  const offsets = new Map<string, string>();
  for (const c of input.cycles) {
    if (c?.id == null || !c.start) continue;
    const id = String(c.id);
    if (c.timezone_offset) offsets.set(id, c.timezone_offset);
    if (!cycleDate.has(id)) {
      const d = localDate(c.start, c.timezone_offset, 12);
      if (d) cycleDate.set(id, d);
    }
    if (!c.end || !scored(c)) continue;
    put(cycleDate.get(id) ?? null, {
      day_strain: n(c.score.strain),
      average_hr_bpm: n(c.score.average_heart_rate),
      kilojoule: n(c.score.kilojoule),
    }, c.end);
  }

  for (const r of input.recoveries) {
    if (!scored(r)) continue;
    const date = sleepDate.get(String(r.sleep_id)) ?? cycleDate.get(String(r.cycle_id)) ??
      (r.created_at ? localDate(r.created_at, offsets.get(String(r.cycle_id))) : null);
    const hrv = n(r.score.hrv_rmssd_milli);
    put(date, {
      hrv_rmssd_ms: hrv,
      hrv_sdnn_ms: hrv,
      resting_hr_bpm: n(r.score.resting_heart_rate),
      recovery_score: n(r.score.recovery_score),
    }, r.created_at);
  }
  return days;
}
