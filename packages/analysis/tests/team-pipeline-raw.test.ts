import { describe, expect, it } from "vitest";
import {
  normalizeDailyInput,
  pickWearableSource,
  SupabasePlayerDataStore,
  supabaseConfigFromEnv,
  shiftDate,
  TeamPipelineRunner,
} from "../src/index.js";
import type { FetchLike, RawDailyInputRow } from "../src/index.js";

const D = "2026-12-22";
const row = (payload: Record<string, unknown>, extra: Partial<RawDailyInputRow> = {}): RawDailyInputRow => ({
  date: D,
  payload,
  ...extra,
});

describe("normalizeDailyInput — 웰니스 3형식", () => {
  it("앱(높을수록 나쁨)과 시트(높을수록 좋음)의 같은 상태가 같은 값이 된다", () => {
    const app = normalizeDailyInput(
      row({ wellness_self_report: { mood_1_10: 8, soreness_1_10: 3, stress_1_10: 2, fatigue_1_10: 4, sleep_hours: 7.5 } }),
      null,
    ).wellness_self_report!;
    const sheet = normalizeDailyInput(
      row({ wellness_self_report: { source: "google_sheets_webapp", sleep: 9, mood: 8, muscle_soreness: 8, stress: 9 } }),
      null,
    ).wellness_self_report!;
    expect(app.mood).toBeCloseTo(sheet.mood!);
    expect(app.muscle_soreness).toBeCloseTo(sheet.muscle_soreness!);
    expect(app.stress).toBeCloseTo(sheet.stress!);
    expect(app.sleep_hours).toBe(7.5);
    expect(sheet.sleep_hours).toBeNull(); // 질 점수를 시간으로 쓰지 않음
    const oldSheet = normalizeDailyInput(
      row({ wellness_self_report: { sleep: 9, mood: 8, muscle_soreness: 8, stress: 9, total: 42 } }),
      null,
    ).wellness_self_report!;
    expect(oldSheet).toEqual(sheet);
  });
  it("양 끝값 1·10 → 1·5, 웹 폼 1~5 는 그대로", () => {
    const a = normalizeDailyInput(row({ wellness_self_report: { mood_1_10: 10, soreness_1_10: 1, stress_1_10: 10 } }), null).wellness_self_report!;
    expect([a.mood, a.muscle_soreness, a.stress]).toEqual([5, 1, 5]);
    const p = normalizeDailyInput(row({ wellness_self_report: { mood: 4, muscle_soreness: 2, stress: 3, sleep_hours: 7 } }), null).wellness_self_report!;
    expect(p).toEqual({ sleep_hours: 7, mood: 4, muscle_soreness: 2, stress: 3 });
  });
});

describe("normalizeDailyInput — 웨어러블·GPS·세션", () => {
  it("Apple/WHOOP HRV 필드를 표준 필드로 읽고, 지표 없는 블록은 무시", () => {
    expect(normalizeDailyInput(row({ apple_health: { hrv_sdnn_ms: 65, resting_hr_bpm: 49 } }), "apple_health").whoop?.hrv_value_ms).toBe(65);
    expect(normalizeDailyInput(row({ whoop: { hrv_sdnn_ms: 70, day_strain: 12 } }), "whoop").whoop?.day_strain).toBe(12);
    expect(normalizeDailyInput(row({ apple_health: { sleep_hours: 7, active_energy: 500 } }), "apple_health").whoop).toBeNull();
  });
  it("두 기기 이상이면 WHOOP → Apple → Galaxy, 최근 7일 기준", () => {
    const at = (n: number, ...s: string[]): RawDailyInputRow => ({
      date: shiftDate(D, -n),
      payload: Object.fromEntries(s.map((k) => [k, { resting_hr_bpm: 50 }])),
    });
    expect(pickWearableSource([at(0, "samsung_health", "apple_health", "whoop")], D)).toBe("whoop");
    expect(pickWearableSource([at(0, "samsung_health", "apple_health")], D)).toBe("apple_health");
    expect(pickWearableSource([at(3, "whoop"), at(0, "apple_health")], D)).toBe("whoop");
    expect(pickWearableSource([at(10, "whoop"), at(0, "samsung_health")], D)).toBe("samsung_health");
    expect(pickWearableSource([at(20, "whoop"), at(12, "apple_health")], D)).toBe("apple_health");
    expect(pickWearableSource([row({})], D)).toBeNull();
  });
  it("오전·오후 GPS 합산, 세션별 RPE×시간 합 = sRPE", () => {
    const n = normalizeDailyInput(
      row({
        gps_sessions: [
          { period: "morning", duration_min: 60, total_distance_m: 5000, hsr_distance_m: 300, sprint_distance_m: 50, max_velocity_kmh: 28 },
          { period: "afternoon", duration_min: 30, total_distance_m: 2000, hsr_distance_m: 100, sprint_distance_m: 0, max_velocity_kmh: 30 },
        ],
        rpe_sessions: [{ period: "morning", rpe: 7 }, { period: "afternoon", rpe: 4 }],
        internal_load: { rpe: 4 },
      }),
      null,
    );
    expect(n.external_load).toMatchObject({ total_distance_m: 7000, hsr_distance_m: 400, sprint_distance_m: 50, peak_velocity_kmh: 30, acd_load: null });
    expect(n.internal_load!.rpe! * n.internal_load!.duration_min!).toBeCloseTo(7 * 60 + 4 * 30);
  });
  it("오전·오후·야간 세 번도 모두 더하고, GPS 는 같은 시간대에만 쓴다", () => {
    const n = normalizeDailyInput(row({ gps_sessions: [{ period: "afternoon", duration_min: 80, total_distance_m: 6000 }], internal_load: { rpe: 4, session_period: "evening", duration_min: 45 },
      rpe_sessions: [{ period: "morning", rpe: 5, duration_min: 60 }, { period: "afternoon", rpe: 7, duration_min: 90 }, { period: "evening", rpe: 4, duration_min: 45 }] }), null).internal_load!;
    expect(n.duration_min).toBe(185);
    expect(n.rpe! * n.duration_min!).toBeCloseTo(5 * 60 + 7 * 80 + 4 * 45);
  });
  it("RPE 만 있고 시간이 없으면 GPS 시간을 쓴다", () => {
    const n = normalizeDailyInput(row({ internal_load: { rpe: 6 }, gps: { duration_min: 70, total_distance_m: 6000 } }), null);
    expect(n.internal_load).toEqual({ rpe: 6, duration_min: 70 });
  });

  it("선수가 넣은 시간은 GPS 가 없을 때 쓰고, 같은 시간대 GPS 가 올라오면 GPS 시간을 쓴다", () => {
    const load = (period: string, duration_min: number) => ({ internal_load: { rpe: 6, session_period: period, duration_min }, rpe_sessions: [{ rpe: 6, period, duration_min }] });
    const min = (payload: object) => normalizeDailyInput(row(payload), null).internal_load!.duration_min;
    expect(min(load("afternoon", 90))).toBe(90);
    expect(min({ ...load("afternoon", 90), gps_sessions: [{ period: "afternoon", duration_min: 82, total_distance_m: 6000 }] })).toBe(82);
    // 다른 시간대 GPS 로는 바꾸지 않는다
    expect(min({ ...load("morning", 60), gps_sessions: [{ period: "afternoon", duration_min: 82, total_distance_m: 6000 }] })).toBe(60);
    // 오전은 입력한 시간, 오후는 GPS 시간
    const two = normalizeDailyInput(row({ internal_load: { rpe: 7, session_period: "afternoon", duration_min: 90 }, rpe_sessions: [{ rpe: 4, period: "morning", duration_min: 50 }, { rpe: 7, period: "afternoon", duration_min: 90 }], gps_sessions: [{ period: "afternoon", duration_min: 80, total_distance_m: 6000 }] }), null).internal_load!;
    expect(two.duration_min).toBe(130);
    expect(two.rpe! * two.duration_min!).toBeCloseTo(4 * 50 + 7 * 80);
  });
});

// PostgREST 흉내 — 모든 요청을 기록해 "원본에 쓰지 않음" 을 검증한다.
function mockStore(inputs: Record<string, RawDailyInputRow[]>, config: Record<string, unknown> = {}) {
  const writes: { path: string; body: any }[] = [];
  const fetchImpl: FetchLike = async (url, init = {}) => {
    const u = new URL(url as string);
    const pid = u.searchParams.get("player_id")?.replace(/^eq\./, "") ?? "";
    let body: unknown = [];
    if (u.pathname.includes("/rpc/has_recent")) body = false;
    else if (u.pathname.includes("/rpc/get_days")) body = 40;
    else if (u.pathname.includes("/rpc/get_injury_status")) body = null; // 읽기 전용
    else if ((init as any).method === "POST") {
      writes.push({ path: u.pathname, body: JSON.parse((init as any).body) });
      return new Response(null, { status: 204 });
    } else if (u.pathname.endsWith("/players")) body = Object.keys(inputs).map((id) => ({ id }));
    else if (u.pathname.endsWith("/daily_inputs")) body = inputs[pid] ?? [];
    else if (u.pathname.endsWith("/player_configs")) body = [{ config }];
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { writes, store: new SupabasePlayerDataStore({ url: "https://x.test", anonKey: "a", serviceKey: "s", fetchImpl }) };
}

const appleDays = (todayExtra: Partial<RawDailyInputRow> = {}) =>
  Array.from({ length: 28 }, (_, i): RawDailyInputRow => {
    const date = shiftDate(D, i - 27);
    return {
      date,
      payload: {
        apple_health: { hrv_sdnn_ms: 60 + (i % 5), resting_hr_bpm: 50 },
        gps_sessions: [{ duration_min: 60, total_distance_m: 6000, hsr_distance_m: 300, sprint_distance_m: 50 }],
        internal_load: { rpe: 5 },
      },
      injury_reported: false,
      ...(date === D ? todayExtra : {}),
    };
  });

describe("Supabase 주소", () => {
  it("/rest/v1 이 붙어 있어도 base URL 로 복원", () => {
    for (const u of ["https://x.test", "https://x.test/", "https://x.test/rest/v1", "https://x.test/rest/v1/"]) {
      expect(supabaseConfigFromEnv({ SUPABASE_URL: u, SUPABASE_ANON_KEY: "a" } as NodeJS.ProcessEnv).url).toBe("https://x.test");
    }
  });
  it("주소가 틀리면(404) 0명이 아니라 오류", async () => {
    const store = new SupabasePlayerDataStore({
      url: "https://x.test", anonKey: "a", fetchImpl: async () => new Response("", { status: 404 }),
    });
    await expect(new TeamPipelineRunner(store).runForDate(null, D)).rejects.toThrow("404");
  });
});

describe("TeamPipelineRunner — 실제 저장 형식", () => {
  it("Apple+GPS 선수: T1, ACWR·HRV 계산, daily_reports 에만 저장", async () => {
    const { store, writes } = mockStore({ P1: appleDays() });
    const s = await new TeamPipelineRunner(store).runForDate(null, D);
    expect(s.results[0]).toMatchObject({ status: "ok", tier: "T1" });
    expect(writes.map((w) => w.path)).toEqual(["/rest/v1/daily_reports"]);
    const c = writes[0]!.body.report.computed;
    expect(c.acwr_rolling).toBeCloseTo(1);
    expect(c.hrv_baseline_ln).not.toBeNull();
  });
  it("업로드한 GPS 로 총거리·고속 합계 ACWR 이 따로 계산되고, 고속 0 m 인 날은 결측이 아니다 (D-07)", async () => {
    // 최근 7일 중 3일을 고속 0 m 로 — 예전에는 결측 3일로 보아 계산되지 않았다
    const days = appleDays().map((r, i) =>
      i >= 22 && i <= 24
        ? { ...r, payload: { ...r.payload, gps_sessions: [{ duration_min: 60, total_distance_m: 6000, hsr_distance_m: 0, sprint_distance_m: 0 }] } }
        : r,
    );
    const { store, writes } = mockStore({ P1: days });
    await new TeamPipelineRunner(store).runForDate(null, D);
    const c = writes[0]!.body.report.computed;
    expect(c.acwr_metric).toBe("srpe");
    expect(c.acwr_by_metric.srpe).toBeCloseTo(1);
    expect(c.acwr_by_metric.total_distance).toBeCloseTo(1);
    expect(c.acwr_by_metric.hsr_total).toBeLessThan(1);
    expect(c.acwr_by_metric.hsr_total).toBeGreaterThan(0.4);
  });
  it("기록이 14일 미만이면 ACWR 을 계산하지 않아 거짓 회복 처방이 없다 (B-02)", async () => {
    const run = async (n: number) => {
      const { store, writes } = mockStore({ P1: appleDays().slice(-n) });
      await new TeamPipelineRunner(store).runForDate(null, D);
      return writes[0]!.body.report;
    };
    const short = await run(8);
    expect(short.computed.acwr_rolling).toBeNull();
    expect(short.computed.acwr_by_metric).toEqual({ srpe: null, total_distance: null, hsr_total: null });
    expect(short.prescription.load_check).toBeNull();
    expect(short.prescription.state).toBe("regular");
    expect((await run(20)).computed.acwr_rolling).toBeCloseTo(1); // 부분 계산도 실제 일수로 나눔
    expect((await run(3)).tier).toBe("T1"); // 아주 짧아도 오류 없음
  });
  it("창 이전부터 기록이 있던 선수의 긴 공백은 휴식으로 보지 않고 값을 내지 않는다 (v1.0.8)", async () => {
    const old: RawDailyInputRow = { ...appleDays()[0]!, date: shiftDate(D, -40) };
    const { store, writes } = mockStore({ P1: [old, ...appleDays().slice(-8)] });
    await new TeamPipelineRunner(store).runForDate(null, D);
    expect(writes[0]!.body.report.computed.acwr_rolling).toBeNull();
  });
  it("통증 신고가 처방에 반영되고 원본은 그대로", async () => {
    const { store, writes } = mockStore({ P1: appleDays({ injury_reported: true }) });
    await new TeamPipelineRunner(store).runForDate(null, D);
    expect(writes).toHaveLength(1);
    expect(writes[0]!.body.report.prescription).toMatchObject({ state: "recovery", medical_consult_recommended: true });
  });
  it("dryRun 은 아무것도 쓰지 않고, 입력 없음·데이터 부족은 저장하지 않는다", async () => {
    const dry = mockStore({ P1: appleDays() });
    expect((await new TeamPipelineRunner(dry.store).runForDate(null, D, { dryRun: true })).succeeded).toBe(1);
    expect(dry.writes).toHaveLength(0);
    const m = mockStore({ NONE: [], WELL: [row({ wellness_self_report: { mood_1_10: 5, stress_1_10: 5, soreness_1_10: 5 } })] });
    const s = await new TeamPipelineRunner(m.store).runForDate(null, D);
    expect(s.results).toEqual([
      { player_id: "NONE", status: "skipped", reason: "no_input" },
      { player_id: "WELL", status: "skipped", reason: "insufficient_data" },
    ]);
    expect(m.writes).toHaveLength(0);
  });
  it("시트 1~10 값이 있어도 오류 없이 T4 웰니스 점수가 계산된다", async () => {
    const { store, writes } = mockStore({
      P1: [row({ internal_load: { rpe: 6, duration_min: 60 }, wellness_self_report: { source: "google_sheets_webapp", sleep: 9, fatigue: 8, muscle_soreness: 9, stress: 8, mood: 9, total: 43 } })],
    });
    const s = await new TeamPipelineRunner(store).runForDate(null, D);
    expect(s.results[0]).toMatchObject({ status: "ok", tier: "T4" });
    expect(writes[0]!.body.report.computed.session_wellness_score).toBeGreaterThan(80);
  });
});

describe("TeamPipelineRunner — 부상 유지(D-06)와 HRV 3일 연속(§6.2)", () => {
  type Status = import("../src/db/pipeline-team-runner.js").InjuryStatus;
  const END = D;
  // 하루씩 순서대로 분석하며 저장된 리포트를 다음 날이 참조한다 (실제 파이프라인과 같은 방식)
  async function run(hrv: (i: number) => number, injuryDay: number | null, status: (date: string) => Status | null, D = END) {
    const rows: RawDailyInputRow[] = Array.from({ length: 30 }, (_, k) => {
      const i = 29 - k;
      return {
        date: shiftDate(D, -i),
        payload: { whoop: { hrv_rmssd_ms: hrv(i), day_strain: i % 3 === 0 ? 3 : 14 }, internal_load: { rpe: i % 3 === 0 ? 1 : 7, duration_min: 60 } },
        injury_reported: injuryDay === i,
      };
    });
    const saved = new Map<string, any>();
    const runner = new TeamPipelineRunner({
      listPlayersInTeam: async () => ["P1"],
      getPlayerConfig: async () => ({}),
      listRawDailyInputs: async (_p, from, to) => rows.filter((r) => r.date >= from && r.date <= to),
      listStoredReports: async (_p, from, to) =>
        [...saved].filter(([d]) => d >= from && d <= to).map(([date, report]) => ({ date, report })),
      hasRecentTestWithin30d: async () => false,
      getDaysAccumulated: async () => 30,
      getInjuryStatus: async (_p, date) => status(date),
      upsertDailyReport: async (_p, date, report) => void saved.set(date, report),
    });
    for (let i = 9; i >= 0; i--) await runner.runForDate(null, shiftDate(D, -i));
    return (i: number) => saved.get(shiftDate(D, -i)).prescription;
  }
  const steady = (i: number) => 60 + (i % 3) * 3;

  it("신고 다음 날부터 복귀 확인 전까지 회복 유지", async () => {
    const since = shiftDate(D, -5);
    const at = await run(steady, 5, (d) => ({ open: d >= since, since: d >= since ? since : null, cleared_on: null }));
    expect([6, 5, 4, 1, 0].map((i) => at(i).state)).toEqual(["regular", "recovery", "recovery", "recovery", "recovery"]);
    expect(at(3).rationale).toContain(since);
  });
  it("복귀 확인 당일부터 정상 — 지난 부상일이 7일 합계에 남지 않는다", async () => {
    const since = shiftDate(D, -5);
    const cleared = shiftDate(D, -1);
    const at = await run(steady, 5, (d) =>
      d >= cleared ? { open: false, since: null, cleared_on: cleared } : { open: d >= since, since: d >= since ? since : null, cleared_on: null });
    expect([2, 1, 0].map((i) => at(i).state)).toEqual(["recovery", "regular", "regular"]);
    expect(at(0).medical_consult_recommended).toBe(false);
  });
  it("새 상태 함수: 지켜보기·재활·전부 참가 (§D-06, §D-09)", async () => {
    const now = "2027-01-10"; // 규칙 도입(2026-12-23) 뒤의 날짜
    const day = (i: number) => shiftDate(now, -i);
    // 5일 전 통증 신고 → 4일 전 지켜보기 → 3일 전 실내 재활 → 1일 전 전부 참가
    const at = await run(steady, 5, (d) => {
      if (d < day(5)) return { open: false, since: null, cleared_on: null, kind: null };
      if (d < day(4)) return { open: true, since: day(5), cleared_on: null, kind: "pain", pending: true, areas: ["종아리"] };
      if (d < day(3)) return { open: false, since: day(5), cleared_on: day(4), kind: "watch", areas: ["종아리"] };
      if (d < day(1)) return { open: true, since: day(3), cleared_on: day(4), kind: "injury", stage: "indoor_rehab", areas: ["종아리"] };
      return { open: false, since: day(3), cleared_on: day(1), kind: "injury", stage: "full", areas: ["종아리"] };
    }, now);
    expect([6, 5, 4, 3, 2, 1, 0].map((i) => at(i).state)).toEqual(["regular", "recovery", "regular", "recovery", "recovery", "regular", "regular"]);
    expect(at(2).decision_path).toContain("rehab_stage");
    expect(at(4).decision_path).toContain("pain_watch");
    expect([at(0).medical_consult_recommended, at(0).decision_path.includes("return_check")]).toEqual([false, true]);
  });
  it("오늘 신고했지만 분류가 끝난 선수는 분류한 날짜와 상관없이 평소 처방", async () => {
    const at = await run(steady, 0, (d) => ({ open: false, since: null, cleared_on: shiftDate(d, -1), kind: null }), "2027-01-10");
    expect(at(0).state).toBe("regular");
  });
  it("상태 함수가 없는 DB(null)에서는 신고 당일만 회복", async () => {
    const at = await run(steady, 5, () => null);
    expect([5, 4].map((i) => at(i).state)).toEqual(["recovery", "regular"]);
  });
  it("HRV 가 3일 이상 연속 낮으면 당일 처방에 반영된다", async () => {
    const at = await run((i) => (i <= 5 ? 35 : steady(i)), null, () => null);
    expect(at(0).state).toBe("recovery");
    expect(at(8).state).toBe("regular");
  });
});
