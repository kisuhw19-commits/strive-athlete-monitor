// WHOOP v2 활동(/activity/workout) → session_heart_rates 저장 값. 네트워크·DB 없는 순수 함수.
// WHOOP 은 활동 전체의 구간별 시간만 준다. 원본 심박은 없어 훈련 시간만 잘라낼 수 없다.
import { localDate } from "./whoop-days.ts";

type Rec = Record<string, any>;

export interface SessionHr {
  external_id: string;
  date: string;
  period: "morning" | "afternoon";
  local_start: string; // HH:MM
  started_at: string;
  ended_at: string;
  sport: string | null;
  zone_sec: number[]; // 0~5구간
  avg_hr: number | null;
  max_hr: number | null;
  recorded_pct: number | null;
  strain: number | null;
}

const ZONES = ["zone_zero_milli", "zone_one_milli", "zone_two_milli", "zone_three_milli", "zone_four_milli", "zone_five_milli"];
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const int = (v: unknown): number | null => { const x = num(v); return x == null ? null : Math.round(x); };
// 실제 응답은 0~1 비율이다(2026-12-27 확인, 1 = 100%). 저장은 0~100. 공식 문서의 예시(0~100)로 와도 그대로 쓴다
const pct = (v: unknown): number | null => { const x = num(v); return x == null ? null : Math.round((x <= 1 ? x * 100 : x) * 10) / 10; };

function localTime(iso: string, offset?: string | null): string {
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(offset === "Z" ? "+00:00" : offset ?? "") ?? ["", "+", "09", "00"]; // 기본값은 localDate 와 같은 한국
  const min = (Number(m[2]) * 60 + Number(m[3])) * (m[1] === "-" ? -1 : 1);
  return new Date(Date.parse(iso) + min * 60_000).toISOString().slice(11, 16);
}

export function buildWhoopWorkouts(records: Rec[]): { seen: string[]; rows: SessionHr[] } {
  const seen = new Set<string>();
  const rows = new Map<string, SessionHr>();
  for (const w of records) {
    if (w?.id == null) continue;
    const id = String(w.id);
    seen.add(id);
    const z = w.score?.zone_durations;
    const zone = ZONES.map((k) => num(z?.[k]));
    // 채점 전·불가이거나 구간이 하나라도 없으면 저장하지 않는다. 0분으로 채우지 않는다
    if (w.score_state !== "SCORED" || zone.some((v) => v == null || v < 0)) continue;
    const date = w.start ? localDate(w.start, w.timezone_offset) : null;
    if (date == null || !(Date.parse(w.end) > Date.parse(w.start))) continue;
    const zone_sec = (zone as number[]).map((v) => Math.round(v / 1000));
    if (zone_sec.every((v) => v === 0)) continue; // 심박이 잡히지 않은 활동
    const local_start = localTime(w.start, w.timezone_offset);
    rows.set(id, {
      external_id: id, date, period: local_start < "12:00" ? "morning" : "afternoon", local_start,
      started_at: w.start, ended_at: w.end,
      sport: typeof w.sport_name === "string" ? w.sport_name.trim().toLowerCase().slice(0, 60) || null : null,
      zone_sec, avg_hr: int(w.score.average_heart_rate), max_hr: int(w.score.max_heart_rate),
      recorded_pct: pct(w.score.percent_recorded), strain: num(w.score.strain),
    });
  }
  return { seen: [...seen], rows: [...rows.values()] };
}
