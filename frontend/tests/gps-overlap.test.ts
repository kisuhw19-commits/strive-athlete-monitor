// 실행: bun test ./frontend/tests/gps-overlap.test.ts   (명세 §5.5 D-10. 값은 모두 가상)
import { describe, expect, it } from "bun:test";
import "../sessions.js";
import { acwrTable } from "../../packages/analysis/src/acwr-table.ts";
import { countedGps } from "../../packages/analysis/src/gps-sessions.ts";
import { normalizeDailyInput } from "../../packages/analysis/src/db/raw-input-normalizer.ts";
import { gpsOf } from "../../supabase/functions/ai-prescribe-workout/context.ts";

const S = (globalThis as any).StriveSessions;
const fx = await Bun.file(new URL("../../qa/fixtures/gps-overlap.json", import.meta.url)).json();
const norm = (payload: object) => normalizeDailyInput({ date: "2030-01-01", payload } as any, null);

describe("코치 GPS 와 선수 GPS 가 겹칠 때", () => {
  for (const c of fx.cases) it(c.name, () => {
    const want = c.counted.map((i: number) => c.sessions[i]), before = JSON.stringify(c.sessions);
    expect(countedGps(c.sessions)).toEqual(want); expect(S.counted(c.sessions)).toEqual(want); expect(gpsOf({ gps_sessions: c.sessions })).toEqual(want);
    const e = norm({ gps_sessions: c.sessions }).external_load!;
    expect(e.total_distance_m).toBeCloseTo(c.distance); if (c.duration == null) expect(e.session_duration_min).toBeNull(); else expect(e.session_duration_min).toBeCloseTo(c.duration);
    expect(JSON.stringify(c.sessions)).toBe(before);
  });
  it("sRPE 에 쓰는 시간도 두 번 더하지 않는다", () => {
    const gps_sessions = fx.cases[0].sessions, rpe_sessions = [{ period: "morning", rpe: 6 }];
    expect(S.list(rpe_sessions, gps_sessions)[0].duration_min).toBe(80);
    expect(norm({ gps_sessions, rpe_sessions, internal_load: { rpe: 6, duration_min: 90, session_period: "morning" } }).internal_load).toEqual({ rpe: 6, duration_min: 80 });
  });
  it("3일이 겹쳐도 ACWR 이 겹치기 전과 같다", () => {
    const T = "2030-03-14", back = (n: number) => new Date(Date.parse(`${T}T00:00:00Z`) - n * 864e5).toISOString().slice(0, 10), td = (n: number) => [6200, 5000, 4300, 5600, 3000, 9800, 2500][n % 7]!;
    const rows = (dup: number[]) => Array.from({ length: 60 }, (_, n) => ({ date: back(n), payload: { gps_sessions: [{ source: "catapult_openfield", period: "morning", total_distance_m: td(n) }, ...(dup.includes(n) ? [{ source: "player_manual", period: "morning", total_distance_m: td(n) + 40 }] : [])] } })) as any[];
    expect(acwrTable(rows([1, 2, 3]), [], T)).toEqual(acwrTable(rows([]), [], T));
  });
  it("고속 0m 만 있는 선수와 기록이 없는 선수를 구분한다", () => {
    const rows = [0, 1, 2].map((n) => ({ date: `2030-03-1${4 - n}`, payload: { gps_sessions: [{ total_distance_m: 3000, hsr_distance_m: 0, sprint_distance_m: 0 }] } })) as any[];
    const at = (r: any[]) => acwrTable(r, [], "2030-03-14").hsr_total.at(-1)!;
    expect(at(rows)).toMatchObject({ acwr: null, days: 0, zero: true }); expect(at([])).toMatchObject({ days: 0, zero: false });
    expect(at(rows.map((r) => ({ ...r, payload: { gps_sessions: [{ total_distance_m: 3000 }] } })))).toMatchObject({ zero: false }); // 고속 값이 없음
  });
});
