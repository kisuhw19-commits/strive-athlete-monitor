// 실행: bun test ./frontend/tests/sessions.test.ts
import { expect, test } from "bun:test";
import "../sessions.js";
import { normalizeDailyInput } from "../../packages/analysis/src/db/raw-input-normalizer.ts";
const S = (globalThis as any).StriveSessions;
const am = { period: "morning", rpe: 5, duration_min: 60 }, pm = { period: "afternoon", rpe: 7, duration_min: 90 };

test("야간까지 세 번: 순서와 하루 값", () => {
  const l = S.list([{ period: "evening", rpe: 4, duration_min: 30 }, pm, am]);
  expect(S.short(l)).toBe("오전 5 · 오후 7 · 야간 4");
  expect(S.day(l)).toEqual({ rpe: (300 + 630 + 120) / 180, duration_min: 180, srpe: 1050 });
});
test("오후를 먼저 넣어도 오전 → 오후, 하루 값은 시간 비중", () => {
  const l = S.list([pm, am]);
  expect(S.line(l)).toBe("오전 RPE 5 · 60분 / 오후 RPE 7 · 90분");
  expect(S.short(l)).toBe("오전 5 · 오후 7");
  expect(S.day(l)).toEqual({ rpe: 6.2, duration_min: 150, srpe: 930 });
});
test("시간을 하나라도 모르면 단순 평균만 내고 sRPE 는 비운다", () => {
  expect(S.day(S.list([am, { ...pm, duration_min: null }]))).toEqual({ rpe: 6, duration_min: null, srpe: null });
  expect(S.line(S.list([{ rpe: 4 }]))).toBe("RPE 4");
  expect(S.list(null)).toEqual([]);
});
test("같은 시간대 GPS 시간을 먼저 쓰고, 자동 분석과 하루 값이 같다", () => {
  const gps = [{ period: "afternoon", duration_min: 80, total_distance_m: 6000 }];
  const d = S.day(S.list([am, pm], gps));
  expect(d.duration_min).toBe(140);
  const n = normalizeDailyInput({ player_id: "x", date: "2030-01-01", payload: { rpe_sessions: [am, pm], gps_sessions: gps, internal_load: { rpe: 7 } } } as any, null).internal_load!;
  expect(n.duration_min).toBe(d.duration_min);
  expect(n.rpe).toBeCloseTo(d.rpe);
});
