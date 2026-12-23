// Claude Tool 정의 + 클라이언트 측 Text-to-SQL 가드.
// packages/analysis/src/ai/claude-tool-use.ts 의 SEMANTIC_TOOLS / TEXT_TO_SQL_TOOL / preValidateSql 와 내용 동일.
// Deno 런타임 import 전용 복제본.

export type ToolSchema = {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required: string[];
  };
};

export const SEMANTIC_TOOLS: ToolSchema[] = [
  {
    name: "get_metric_ranking",
    description:
      "선수의 지난 N일 중 특정 metric 상위/하위 K일 — 결정적 랭킹. " +
      "자연어 예시: '지난 10일 sleep_performance 가장 낮은 3일', 'srpe_au 상위 5일'. " +
      "whitelist metric: srpe_au, wellness_score, injury_reported, rpe, duration_min, " +
      "total_distance_m, hsr_distance_m, sprint_distance_m, acd_load, hrv_value_ms, resting_hr_bpm, " +
      "recovery_score, sleep_performance, sleep_hours, mood, muscle_soreness, stress, whoop_day_strain_load.",
    input_schema: {
      type: "object",
      properties: {
        player_id: { type: "string" },
        metric: { type: "string" },
        days: { type: "integer", description: "1-90 (기본 7)" },
        direction: { type: "string", description: "'asc' or 'desc' (기본 desc)" },
        limit: { type: "integer", description: "1-30 (기본 3)" },
      },
      required: ["player_id", "metric"],
    },
  },
  {
    name: "get_player_full_context",
    description:
      "선수 **복합 처방 질문** 용 풍부한 context — 오늘 + 지난 7/14일 요약 + 최근 처방 이력 + 지난 30일 부상 이력 + 테스트 스냅샷 + config. " +
      "자연어 예시: '보강운동 뭐 좋을까?', '내일 훈련 설계', '전반적 상태 분석'.",
    input_schema: {
      type: "object",
      properties: {
        player_id: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD (기본 오늘)" },
      },
      required: ["player_id"],
    },
  },
  {
    name: "get_morning_readiness",
    description:
      "선수별 기상 지표 (HRV, RHR, sleep_performance, recovery_score, 자가 wellness) + 7일 baseline 편차. " +
      "자연어 예시: '오늘 컨디션 안 좋은 선수', '기상 후 상태', '피곤해 보이는 선수들'. " +
      "복합 readiness 점수는 미제공 — raw signals + delta 로 해석. team_id 생략 가능.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD" },
        team_id: { type: "string" },
      },
      required: ["date"],
    },
  },
  {
    name: "get_metrics_before_matches",
    description:
      "한 선수의 최근 N경기 전 D일 날짜의 **전체 지표** (HRV/GPS/내부부하/wellness/부상) jsonb. " +
      "자연어 예시: '경기 3일전 GPS', '경기 전날 수면'. HRV 만 알고 싶으면 get_hrv_on_days_before_matches.",
    input_schema: {
      type: "object",
      properties: {
        player_id: { type: "string" },
        days_before: { type: "integer", description: "0-14 (기본 2)" },
        last_n_matches: { type: "integer", description: "1-20 (기본 3)" },
      },
      required: ["player_id"],
    },
  },
  {
    name: "get_team_day_summary",
    description:
      "팀 전체 선수의 특정 날짜 요약 — 선수별 세션/RPE/통증/부상/sRPE/wellness/이동거리 한 번에. " +
      "자연어 예시: '선수별로 오늘 세션 비교', '오늘 팀 전체 어땠어', '선수별 오늘 통증 현황'. " +
      "선수 ID 명시 없이 비교/목록 요청일 때 반드시 이 tool 을 사용 (되묻지 말 것). team_id 생략 가능.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD" },
        team_id: { type: "string", description: "선택" },
      },
      required: ["date"],
    },
  },
  {
    name: "get_day_activity",
    description:
      "선수의 특정 날짜 활동 전체 요약: 세션 종류(session_type), RPE, 지속시간, sRPE, 통증 부위, 부상 신고, 웰니스 점수, WHOOP 스트레인/회복/HRV/RHR, GPS 이동거리/HSR/스프린트 등을 평탄화해서 한 번에 반환. " +
      "자연어 예시: '오늘 뭐 했어', 'X 선수 어제 훈련 어땠어', '방금 입력한 세션 요약'. " +
      "has_data=false 면 해당 날짜 입력 없음.",
    input_schema: {
      type: "object",
      properties: {
        player_id: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD. '오늘' 은 system todayIso 로." },
      },
      required: ["player_id", "date"],
    },
  },
  {
    name: "get_distance_stats",
    description:
      "선수의 지정 기간 내 총 이동거리(total_distance_m) 통계: 평균·표준편차·최소·최대·p25·p75·합계·샘플 수·누락 일수. " +
      "자연어 예시: '지난 7일 평균 이동거리', '11월 동안 뛴 거리 편차', '원정 주간 min/max'.",
    input_schema: {
      type: "object",
      properties: {
        player_id: { type: "string", description: "선수 ID (예: A-Minjun)." },
        start_date: { type: "string", description: "YYYY-MM-DD" },
        end_date: { type: "string", description: "YYYY-MM-DD" },
      },
      required: ["player_id", "start_date", "end_date"],
    },
  },
  {
    name: "get_hrv_on_days_before_matches",
    description:
      "최근 N경기 기준, 각 경기 D일 전의 HRV(ms) 값 배열. session_type='match' 기준. " +
      "자연어 예시: '지난 3경기 2일전 HRV', '다음 경기 준비 주 HRV 추이'.",
    input_schema: {
      type: "object",
      properties: {
        player_id: { type: "string" },
        days_before: { type: "integer", description: "0-14, 기본 2" },
        last_n_matches: { type: "integer", description: "1-20, 기본 3" },
      },
      required: ["player_id"],
    },
  },
  {
    name: "get_upcoming_schedule",
    description:
      "**특정 선수** 의 앞으로 N일간 일정 조회. 다음 경기, 훈련 계획, 개별 보강 세션, 보강 처방 등 포함. " +
      "자연어 예시: '김솔로 다음 일정 뭐야?', 'A-Minjun 이번 주 뭐 하나?'. " +
      "반환: next_match {date, opponent, home_away, venue, kickoff, days_away}, " +
      "team_sessions [{date, session_type, title}], individual_sessions [{date, title}], " +
      "active_prescriptions [{title, from_date, to_date, weekdays, timing}]. " +
      "weekdays 는 1=월 ~ 7=일이며 그 요일에만 하는 처방, null 이면 기간 안의 매일. timing 은 팀 훈련 before(전)/after(후)/separate(따로). " +
      "**팀 전체 일정** (특정 선수 지정 없음) 질문일 때는 get_team_upcoming_schedule 을 쓰세요.",
    input_schema: {
      type: "object",
      properties: {
        player_id: { type: "string" },
        days: { type: "integer", description: "앞으로 몇일간 조회, 기본 14 (최대 60)" },
      },
      required: ["player_id"],
    },
  },
  {
    name: "get_team_upcoming_schedule",
    description:
      "**팀 전체** 의 앞으로 N일간 일정 — 다음 경기 + 팀 훈련 계획. 선수 지정 없는 팀-레벨 질문용. " +
      "자연어 예시: '다음 경기 언제야?', '이번 주 훈련 뭐 있어?', '다음 경기 어디랑?'. " +
      "현재 선택된 team_id 를 쓰세요 (시스템 프롬프트에 명시됨). " +
      "반환: next_match {date, opponent, home_away, venue, kickoff, days_away}, " +
      "team_sessions [{date, session_type, title, duration_min, planned_rpe}].",
    input_schema: {
      type: "object",
      properties: {
        team_id: { type: "string", description: "팀 ID. 시스템 프롬프트의 '현재 팀' 값을 그대로." },
        days: { type: "integer", description: "앞으로 몇일간 조회, 기본 14 (최대 60)" },
      },
      required: ["team_id"],
    },
  },
];

export const TEXT_TO_SQL_TOOL: ToolSchema = {
  name: "exec_readonly_sql",
  description:
    "⚠️ Fallback 전용 — 사전 정의 tool 로 답할 수 없는 자유 문법 질문일 때만 사용하세요. " +
    "SELECT 또는 WITH 로 시작하는 단일 statement 만 허용, 1000행 cap, 3초 timeout, " +
    "DML/DDL/EXECUTE/시스템 스키마(auth, pg_catalog, information_schema) 접근 금지. " +
    "스키마:\n" +
    "  daily_inputs(player_id text, date date, payload jsonb, srpe_au numeric, " +
    "whoop_day_strain_load numeric, wellness_score numeric, injury_reported bool, " +
    "nordic_imbalance_pct numeric, is_test_day bool, submitted_at timestamptz)\n" +
    "  daily_reports(player_id, date, report jsonb, tier text, confidence text, " +
    "prescription_state text, medical_consult_recommended bool, acwr_rolling numeric, " +
    "monotony_7d numeric, hrv_vs_baseline_delta numeric, session_wellness_score numeric, has_danger_flag bool)\n" +
    "  test_events(id uuid, player_id, date, test_type text, raw_data jsonb, latest_value numeric)\n" +
    "  players(id text pk, display_name text, team_id text, birthdate date, position text)\n" +
    "  player_configs(player_id pk, config jsonb)\n" +
    "jsonb 필드는 ->, ->>, @>, jsonb_array_elements 로 접근. " +
    "쿼리는 player_id 를 WHERE 로 반드시 바인딩하고 ORDER BY date DESC + LIMIT 을 쓰세요.",
  input_schema: {
    type: "object",
    properties: {
      sql: {
        type: "string",
        description: "SELECT/WITH 쿼리. 세미콜론 없이, 최대 2000자. player_id 는 WHERE 로 필터.",
      },
      rationale: {
        type: "string",
        description: "왜 사전 정의 tool 로 안 되는지 1문장 (선택).",
      },
    },
    required: ["sql"],
  },
};

export function preValidateSql(sql: string): { ok: true } | {
  ok: false;
  error: string;
  message: string;
} {
  if (typeof sql !== "string") {
    return { ok: false, error: "invalid_type", message: "sql must be string" };
  }
  const trimmed = sql.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: "empty_query", message: "SQL is empty" };
  }
  if (trimmed.length > 2000) {
    return {
      ok: false,
      error: "query_too_long",
      message: `max 2000 chars (got ${trimmed.length})`,
    };
  }
  if (!/^(select|with)\s/i.test(trimmed)) {
    return {
      ok: false,
      error: "only_select_allowed",
      message: "SQL must start with SELECT or WITH",
    };
  }
  const semiStripped = trimmed.replace(/;\s*$/, "");
  if (semiStripped.includes(";")) {
    return {
      ok: false,
      error: "multiple_statements",
      message: "multiple statements not allowed",
    };
  }
  if (
    /\b(insert|update|delete|drop|truncate|create|alter|grant|revoke|copy|vacuum|analyze|execute|call|do|listen|notify|lock|reindex|cluster|comment)\b/i.test(
      semiStripped,
    )
  ) {
    return { ok: false, error: "forbidden_keyword", message: "DML/DDL keyword detected" };
  }
  if (
    /\b(pg_catalog|information_schema|pg_sleep|pg_read_file|pg_ls_dir|current_setting|set_config)\b/i.test(
      semiStripped,
    ) ||
    /\bauth\./i.test(semiStripped)
  ) {
    return {
      ok: false,
      error: "forbidden_schema",
      message: "system schema access denied",
    };
  }
  return { ok: true };
}
