// Strive Athlete Monitor — End-to-end 데모
//
// 사용: `node --experimental-strip-types demo/run-demo.ts` (Node 22+)
// 또는 vitest 환경에서: `demo/run-demo.test.ts` 가 이 모듈을 호출.
//
// 시나리오:
//   5명의 가상 선수에게 28일간 입력을 넣어주고,
//   오늘(2026-11-22) runDailyPipeline → computeTeamOverview 로 코치 대시보드 데이터를 출력.
//
//   선수 A (T1) — 정상 훈련, ACWR 1.0, HRV 안정
//   선수 B (T1) — 최근 ACWR 급상승(1.6+) — danger 구간
//   선수 C (T2) — WHOOP 만, HRV 3일 연속 저하
//   선수 D (T3) — 자가 입력만, 통증 보고
//   선수 E (T4) — 최소 입력

import {
  InMemoryPlayerDataStore,
  buildCoachDashboard,
  computeTeamOverview,
  runDailyPipeline,
  shiftDate,
  type CoachDashboardData,
  type DailyInputPayload,
  type FullReportResult,
  type TeamOverview,
} from "../packages/analysis/src/index.js";

const TODAY = "2026-11-22";

function seedSteadyTraining(
  store: InMemoryPlayerDataStore,
  playerId: string,
  days: number,
  base: Omit<DailyInputPayload, "internal_load"> & {
    rpe: number;
    duration_min: number;
  },
): void {
  for (let i = days - 1; i >= 1; i--) {
    const date = shiftDate(TODAY, -i);
    store.upsertDailyInput(playerId, date, {
      internal_load: { rpe: base.rpe, duration_min: base.duration_min },
      external_load: base.external_load,
      whoop: base.whoop,
      wellness_self_report: base.wellness_self_report,
    });
  }
}

export function buildDemoStore(): InMemoryPlayerDataStore {
  const store = new InMemoryPlayerDataStore();

  // ── 선수 A (T1) 정상 — WHOOP 착용 ──
  store.upsertPlayerConfig("A-Minjun", {
    periodization_model: "TP",
    wearable_source: "whoop",
  });
  seedSteadyTraining(store, "A-Minjun", 28, {
    rpe: 7,
    duration_min: 70,
    external_load: { acd_load: 2000, hsr_distance_m: 420, sprint_distance_m: 150 },
    whoop: { day_strain: 13, hrv_rmssd_ms: 42, resting_hr_bpm: 55 },
  });
  store.recordTestEvent({
    player_id: "A-Minjun",
    date: "2026-11-05",
    test_type: "CMJ",
    raw_data: { latest_value: 38 },
  });

  // ── 선수 B (T1) 최근 급증 — ACWR danger · Garmin 착용 ──
  store.upsertPlayerConfig("B-Chanhee", {
    periodization_model: "FP",
    wearable_source: "garmin",
  });
  // 과거 21일 낮은 부하
  for (let i = 27; i >= 7; i--) {
    store.upsertDailyInput("B-Chanhee", shiftDate(TODAY, -i), {
      internal_load: { rpe: 5, duration_min: 55 },
      external_load: { acd_load: 1300 },
      whoop: { day_strain: 10, hrv_rmssd_ms: 45, resting_hr_bpm: 54 },
    });
  }
  // 최근 7일 급증
  for (let i = 6; i >= 1; i--) {
    store.upsertDailyInput("B-Chanhee", shiftDate(TODAY, -i), {
      internal_load: { rpe: 9, duration_min: 95 },
      external_load: { acd_load: 3500 },
      whoop: { day_strain: 17, hrv_rmssd_ms: 35, resting_hr_bpm: 58 },
    });
  }

  // ── 선수 C (T2) Apple Watch 만, HRV 3일 drop ── (Apple = SDNN 라벨)
  store.upsertPlayerConfig("C-Jihoo", {
    periodization_model: "Concurrent",
    wearable_source: "apple_health",
  });
  for (let i = 27; i >= 4; i--) {
    store.upsertDailyInput("C-Jihoo", shiftDate(TODAY, -i), {
      internal_load: { rpe: 6, duration_min: 60 },
      whoop: { day_strain: 12, hrv_rmssd_ms: 45, resting_hr_bpm: 56 },
    });
  }
  // 최근 3일 HRV 저하
  for (let i = 3; i >= 1; i--) {
    store.upsertDailyInput("C-Jihoo", shiftDate(TODAY, -i), {
      internal_load: { rpe: 7, duration_min: 70 },
      whoop: { day_strain: 13, hrv_rmssd_ms: 28, resting_hr_bpm: 60 },
    });
  }

  // ── 선수 D (T3) 자가 입력 + 통증 ──
  seedSteadyTraining(store, "D-Mongyu", 28, {
    rpe: 6,
    duration_min: 60,
    wellness_self_report: { sleep_hours: 7, mood: 4, muscle_soreness: 2, stress: 2 },
  });
  store.recordTestEvent({
    player_id: "D-Mongyu",
    date: "2026-11-10",
    test_type: "CMJ",
    raw_data: { latest_value: 32 },
  });

  // ── 선수 E (T4) 최소 입력 ──
  for (let i = 27; i >= 1; i--) {
    store.upsertDailyInput("E-Woosung", shiftDate(TODAY, -i), {
      internal_load: { rpe: 6, duration_min: 55 },
    });
  }

  // ── 선수 F (T1) acwr_caution — 최근 2주 완만 상승 → ACWR 1.3~1.5 구간 ──
  store.upsertPlayerConfig("F-Minsoo", {
    periodization_model: "TP",
    wearable_source: "whoop",
  });
  for (let i = 27; i >= 14; i--) {
    store.upsertDailyInput("F-Minsoo", shiftDate(TODAY, -i), {
      internal_load: { rpe: 5, duration_min: 50 },
      external_load: { acd_load: 1200 },
      whoop: { day_strain: 10, hrv_rmssd_ms: 44 + (i % 2), resting_hr_bpm: 55 },
    });
  }
  for (let i = 13; i >= 1; i--) {
    store.upsertDailyInput("F-Minsoo", shiftDate(TODAY, -i), {
      internal_load: { rpe: 8, duration_min: 80 },
      external_load: { acd_load: 2800 },
      whoop: { day_strain: 15, hrv_rmssd_ms: 44 + (i % 2), resting_hr_bpm: 56 }, // HRV 는 그대로 — ACWR 분기만 보여주는 예시
    });
  }

  // ── 선수 G (T2) acwr_under_training — 부상 복귀, 최근 부하 매우 낮음 ──
  store.upsertPlayerConfig("G-Taewoong", {
    wearable_source: "garmin",
  });
  for (let i = 27; i >= 10; i--) {
    store.upsertDailyInput("G-Taewoong", shiftDate(TODAY, -i), {
      internal_load: { rpe: 7, duration_min: 70 },
      whoop: { day_strain: 13, hrv_rmssd_ms: 45, resting_hr_bpm: 55 },
    });
  }
  // 최근 10일 저부하 (ACWR < 0.8 로)
  for (let i = 9; i >= 1; i--) {
    store.upsertDailyInput("G-Taewoong", shiftDate(TODAY, -i), {
      internal_load: { rpe: 3, duration_min: 30 },
      whoop: { day_strain: 7, hrv_rmssd_ms: 48, resting_hr_bpm: 53 },
    });
  }

  // ── 선수 H (T2) flags_ge_2 — 플래그 복합, medical 아님 ──
  store.upsertPlayerConfig("H-Seungwoo", {
    wearable_source: "whoop",
  });
  for (let i = 27; i >= 4; i--) {
    store.upsertDailyInput("H-Seungwoo", shiftDate(TODAY, -i), {
      internal_load: { rpe: 6, duration_min: 60 },
      whoop: {
        day_strain: 12,
        hrv_rmssd_ms: 45,
        sleep_performance: 80,
        resting_hr_bpm: 55,
      },
    });
  }
  // 최근 3일 HRV drop + sleep drop (2+ flags)
  for (let i = 3; i >= 1; i--) {
    store.upsertDailyInput("H-Seungwoo", shiftDate(TODAY, -i), {
      internal_load: { rpe: 7, duration_min: 70 },
      whoop: {
        day_strain: 13,
        hrv_rmssd_ms: 28,       // HRV low 유발
        sleep_performance: 58,  // sleep_low 유발 (<70, 2일+)
        resting_hr_bpm: 56,
      },
    });
  }

  // ── 선수 I (T1) test_day — 오늘 피지컬 테스트 당일 ──
  store.upsertPlayerConfig("I-Hyunwoo", {
    wearable_source: "whoop",
  });
  for (let i = 27; i >= 1; i--) {
    store.upsertDailyInput("I-Hyunwoo", shiftDate(TODAY, -i), {
      internal_load: { rpe: 6, duration_min: 55 },
      external_load: { acd_load: 1800 },
      whoop: { day_strain: 12, hrv_rmssd_ms: 46, resting_hr_bpm: 54 },
    });
  }

  // ── 선수 J (T1) injury_mild_recovery — ACWR sweet + 오늘 통증 (완만 recovery) ──
  // HRV 는 살짝 변동 (상수면 FP 노이즈로 hrv_low 발동 가능 → flags.length > 0 되면 mild 분기 깨짐)
  store.upsertPlayerConfig("J-Donghyun", {
    wearable_source: "whoop",
  });
  for (let i = 27; i >= 1; i--) {
    // HRV 급격 상승 추세 → 최근일수록 HRV 높음 → hrv_low persistent 미발동
    store.upsertDailyInput("J-Donghyun", shiftDate(TODAY, -i), {
      internal_load: { rpe: 6, duration_min: 60 + (i % 3) * 5 },
      external_load: { acd_load: 1900 + (i % 3) * 100 },
      whoop: {
        day_strain: 12,
        hrv_rmssd_ms: 40 + (28 - i),  // 41 → 67 급격 상승
        resting_hr_bpm: 55,
      },
    });
  }

  // ── 선수 K (T2) medical_plus_flags_ge_2 — 의료 트리거 + 활성 플래그 2+ ──
  // baseline(과거 14일 안정) → 최근 14일 급격 drop → hrv_low + sleep_low + resting_hr_high 3개 모두 발동
  store.upsertPlayerConfig("K-Sungmin", {
    wearable_source: "whoop",
  });
  for (let i = 27; i >= 15; i--) {
    store.upsertDailyInput("K-Sungmin", shiftDate(TODAY, -i), {
      internal_load: { rpe: 7, duration_min: 70 },
      whoop: {
        day_strain: 14,
        hrv_rmssd_ms: 45 + (i % 2),
        sleep_performance: 82,
        resting_hr_bpm: 54,
      },
    });
  }
  for (let i = 14; i >= 1; i--) {
    store.upsertDailyInput("K-Sungmin", shiftDate(TODAY, -i), {
      internal_load: { rpe: 8, duration_min: 85 },
      whoop: {
        day_strain: 16,
        hrv_rmssd_ms: 22 + (i % 2),        // 급격 drop → persistent hrv_low
        sleep_performance: 48,              // <70, 2일+ 지속 → sleep_low
        resting_hr_bpm: 62,                 // baseline 54 +7=61 초과 → resting_hr_high
      },
    });
  }

  return store;
}

// 최근 N일 각 날짜마다 pipeline 호출해 report 저장 (ACWR/Monotony 추세용).
// 저장된 daily_record 는 그대로 쓰되, 그 데이터로 당일 시점 분석을 재계산.
function runWindowedPipelines(
  store: InMemoryPlayerDataStore,
  playerId: string,
  windowDays: number,
): void {
  for (let i = windowDays - 1; i >= 1; i--) {
    const date = shiftDate(TODAY, -i);
    const rec = store.getDailyInput(playerId, date);
    if (rec == null) continue;
    // 저장된 raw payload 를 pipeline 입력으로 재사용 (upsert + pull + compute + save)
    runDailyPipeline(store, playerId, date, {
      internal_load: rec.internal_load,
      external_load: rec.external_load,
      whoop: rec.whoop,
      wellness_self_report: rec.wellness_self_report,
      injury_reported: rec.injury_reported,
      nordic_imbalance_pct: rec.nordic_imbalance_pct,
      is_test_day: rec.is_test_day,
    });
  }
}

// 오늘 하루의 각 선수 입력 — 데모 시나리오 (B 급증 / C HRV drop / D 통증)
const TODAY_INPUTS: Record<string, DailyInputPayload> = {
  "A-Minjun": {
    internal_load: { rpe: 7, duration_min: 70, session_type: "field" },
    external_load: { acd_load: 2000, hsr_distance_m: 420 },
    whoop: { day_strain: 13, hrv_rmssd_ms: 42, resting_hr_bpm: 55 },
  },
  "B-Chanhee": {
    internal_load: { rpe: 9, duration_min: 95, session_type: "match" },
    external_load: { acd_load: 3500 },
    whoop: { day_strain: 17, hrv_rmssd_ms: 35, resting_hr_bpm: 58 },
  },
  "C-Jihoo": {
    internal_load: { rpe: 7, duration_min: 70 },
    whoop: { day_strain: 13, hrv_rmssd_ms: 28, resting_hr_bpm: 60 },
  },
  "D-Mongyu": {
    internal_load: { rpe: 6, duration_min: 60 },
    wellness_self_report: {
      sleep_hours: 6.5,
      mood: 3,
      muscle_soreness: 4,
      stress: 3,
      injury_areas: ["햄스트링"],
    },
    injury_reported: true,
  },
  "E-Woosung": {
    internal_load: { rpe: 6, duration_min: 55 },
  },
  // F — ACWR caution (1.3~1.5 구간) → technical
  "F-Minsoo": {
    internal_load: { rpe: 7, duration_min: 75, session_type: "field" },
    external_load: { acd_load: 2400 },
    whoop: { day_strain: 14, hrv_rmssd_ms: 44, resting_hr_bpm: 55 },
  },
  // G — ACWR under_training → regular + 점진 증가 메모
  "G-Taewoong": {
    internal_load: { rpe: 3, duration_min: 30 },
    whoop: { day_strain: 7, hrv_rmssd_ms: 48, resting_hr_bpm: 53 },
  },
  // H — flags_ge_2 (HRV 3일 + sleep 2일), medical 없음
  "H-Seungwoo": {
    internal_load: { rpe: 7, duration_min: 70 },
    whoop: {
      day_strain: 13,
      hrv_rmssd_ms: 28,
      sleep_performance: 58,
      resting_hr_bpm: 56,
    },
  },
  // I — 테스트 당일 → off_day (최우선)
  "I-Hyunwoo": {
    internal_load: { rpe: 3, duration_min: 20, session_type: "technical" },
    whoop: { day_strain: 7, hrv_rmssd_ms: 46, resting_hr_bpm: 54 },
    is_test_day: true,
  },
  // J — injury_mild_recovery (ACWR sweet + injury 단독)
  // Tier T4 로 판정되도록 오늘 wearable/GPS 블록 제거 → wearable 플래그 Tier 레벨에서 자동 비활성
  "J-Donghyun": {
    internal_load: { rpe: 6, duration_min: 60, session_type: "field" },
    injury_reported: true,
  },
  // K — medical_plus_flags_ge_2 (HRV + sleep flags + injury)
  "K-Sungmin": {
    internal_load: { rpe: 8, duration_min: 85 },
    whoop: {
      day_strain: 16,
      hrv_rmssd_ms: 26,
      sleep_performance: 55,
      resting_hr_bpm: 58,
    },
    injury_reported: true,
  },
};

const PLAYER_IDS = [
  "A-Minjun", "B-Chanhee", "C-Jihoo", "D-Mongyu", "E-Woosung",
  "F-Minsoo", "G-Taewoong", "H-Seungwoo", "I-Hyunwoo", "J-Donghyun", "K-Sungmin",
];

export function runDemo(): TeamOverview {
  const store = buildDemoStore();
  const reports: FullReportResult[] = [];

  for (const pid of PLAYER_IDS) {
    // 최근 13일 각 날짜도 pipeline 돌려 report 저장 (ACWR/Monotony timeseries 용)
    runWindowedPipelines(store, pid, 14);
    // 오늘 — 데모 시나리오 입력
    reports.push(runDailyPipeline(store, pid, TODAY, TODAY_INPUTS[pid]!));
  }

  return computeTeamOverview(reports, {
    team_id: "FC Strive",
    date: TODAY,
  });
}

// 대시보드 UI용: timeseries 포함 전체 데이터.
export function runDemoWithTimeseries(): CoachDashboardData {
  const store = buildDemoStore();
  for (const pid of PLAYER_IDS) {
    runWindowedPipelines(store, pid, 14);
    runDailyPipeline(store, pid, TODAY, TODAY_INPUTS[pid]!);
  }
  return buildCoachDashboard(store, PLAYER_IDS, TODAY, {
    team_id: "FC Strive",
    window_days: 14,
  });
}

function dot(color: string): string {
  const map: Record<string, string> = {
    red: "🔴", orange: "🟠", yellow: "🟡", green: "🟢", grey: "⚪",
  };
  return map[color] ?? "·";
}

function formatOverview(overview: TeamOverview): string {
  const lines: string[] = [];
  lines.push(`\n━━━ FC Strive · ${overview.date} · 선수 ${overview.player_count}명 ━━━\n`);
  lines.push("[Tier 분포]");
  Object.entries(overview.tier_distribution).forEach(([t, n]) => {
    if (n > 0) lines.push(`  ${t}: ${n}명`);
  });
  lines.push("");
  lines.push("[처방 상태]");
  Object.entries(overview.prescription_distribution).forEach(([s, n]) => {
    if (n > 0) lines.push(`  ${s}: ${n}명`);
  });
  if (overview.medical_consult_count > 0) {
    lines.push(`\n⚠ 의료진 상담 권고: ${overview.medical_consult_count}명`);
  }
  lines.push("");
  lines.push("[활성 플래그 집계]");
  const flags = Object.entries(overview.flag_distribution).sort(
    (a, b) => b[1] - a[1],
  );
  if (flags.length === 0) lines.push("  (없음)");
  for (const [name, n] of flags) lines.push(`  ${name}: ${n}명`);

  lines.push("\n[선수 리스트]");
  lines.push("  상태  선수           Tier  신뢰도    ACWR    처방         플래그");
  for (const p of overview.players) {
    const name = p.player_id.padEnd(14);
    const tier = p.tier.padEnd(4);
    const conf = (p.confidence ?? "—").padEnd(9);
    const acwr =
      p.acwr == null ? "   —".padEnd(7) : p.acwr.toFixed(2).padStart(6) + " ";
    const rx = p.prescription_state.padEnd(12);
    const flagText =
      p.active_flag_count === 0 ? "" : p.flag_types.join(", ");
    lines.push(`  ${dot(p.status_color)}   ${name} ${tier} ${conf} ${acwr} ${rx} ${flagText}`);
  }
  lines.push("");
  return lines.join("\n");
}

// Node 로 직접 실행될 때
// Node 22+ `node --experimental-strip-types demo/run-demo.ts` 또는
// 번들러 없이 vitest 로 import 하는 시나리오에서는 아래 가드가 동작하지 않음 — 그때는 export 만 사용.
const isMain =
  typeof process !== "undefined" &&
  typeof process.argv !== "undefined" &&
  process.argv[1]?.endsWith("run-demo.ts");
if (isMain) {
  const overview = runDemo();
  // eslint-disable-next-line no-console
  console.log(formatOverview(overview));
}

export { formatOverview };
