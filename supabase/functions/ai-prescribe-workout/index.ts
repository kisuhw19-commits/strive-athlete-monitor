// Supabase Edge Function — AI 보강운동 처방 생성
//
// 배포: supabase functions deploy ai-prescribe-workout
//
// POST /functions/v1/ai-prescribe-workout
//   body: { player_id: string }
//   → fetch 선수 테스트 · 웨어러블 · 세션 데이터
//   → Claude 에 구조화된 JSON 응답 요청
//   → { ok, title, description, items, reasoning } 반환

import { birthUnsure, conflicts, loadContext, loadGroup, type LoadResult, mdOf, ruleLines, statusLines, type Timing, todayKr, toTiming } from "./context.ts";
import { fatigueSign, type Note, pastRx, pile, prevGps } from "./history.ts";
import { ageOf, asymNote, deferred, evidenceSection, lastDeferred, memoOf, overSets, PURPOSE, purposeKey, type Section, sections, TEST_OLD } from "./purpose.ts";
import { citesResearch, evidenceOf } from "./evidence.ts";
import { type AiPrivacy, loadAiPrivacy } from "../_shared/ai-consent.ts";
import { areaRules, type Day, dayKind, painOf, playerNote, postponed, screen, strict } from "../_shared/rx-areas.ts";
import { maxFocus, parsePick, personalItems, PERSONAL, PICK_SYSTEM, preseasonPlan, toMain } from "./preseason.ts";

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = Deno.env.get("AI_ALLOWED_ORIGINS") ?? "*";
  const originOk =
    allowed === "*"
      ? "*"
      : allowed.split(",").map((s) => s.trim()).includes(origin ?? "")
      ? origin!
      : "null";
  return {
    "access-control-allow-origin": originOk,
    "access-control-allow-headers":
      "authorization, x-client-info, apikey, content-type, prefer",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extra },
  });
}

async function fetchRpc(
  supabaseUrl: string,
  jwt: string,
  anonKey: string,
  fn: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const res = await fetch(`${supabaseUrl}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      "apikey": anonKey,
      "Authorization": `Bearer ${jwt}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) {
    throw new Error(`rpc ${fn} failed: HTTP ${res.status}`);
  }
  return await res.json();
}

async function fetchRows(supabaseUrl: string, jwt: string, anonKey: string, path: string): Promise<any[]> {
  const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    headers: { "apikey": anonKey, "Authorization": `Bearer ${jwt}` },
  });
  if (!res.ok) throw new Error(`${path.split("?")[0]} read failed: HTTP ${res.status}`);
  return await res.json();
}

const SYSTEM_PROMPT = `너는 축구 피지컬 코치의 보강운동(Extra Workout) 처방 전문가다.
선수의 최근 피지컬 테스트 · 웨어러블 · 세션 데이터를 분석해
가장 두드러진 이슈 1~2개를 타겟팅한 2주짜리 보강운동 처방을 제안한다.

반드시 아래 JSON 구조로만 응답. 마크다운/코드블럭/설명 금지. JSON 객체 하나만.

{
  "title": "짧은 제목 (예: 햄스트링 강화 — MD-4)",
  "purpose": "코치가 요청한 목적 하나: ${Object.keys(PURPOSE).join(" | ")}",
  "description": "처방 근거 1-2문장 (어떤 지표에서 어떤 이슈가 보였는지)",
  "items": [
    {
      "name": "운동 이름 (영문 표준명)",
      "sets": 3,
      "reps": 8,
      "duration_s": null,
      "sides": "both",
      "load_type": "weight",
      "intensity": "10RM (10개 반복 가능한 무게) 덤벨",
      "notes": "이 운동의 핵심 포인트 한 문장"
    }
  ],
  "reasoning": "전체 처방의 논리 설명 3-5문장. 어떤 데이터에서 어떤 결론을 도출했는지"
}

**목적과 양을 나눈다 (가장 중요):**
- 목적은 코치 요청으로 정한다. 그날의 피로·수면·훈련량 때문에 다른 부위나 다른 목적으로 바꾸지 않는다. 상태는 **양과 방법**만 바꾼다.
- purpose 에는 오늘 실제로 할 수 있는지와 관계없이 **코치가 요청한 목적**을 적는다. 오늘 할 수 없으면 할 수 있는 부분만 넣는다.
- 목적에 직접 맞는 운동이 items 의 절반 이상이어야 한다 (회복·이완 세션으로 바꾸는 날은 제외).

규칙:
- items 는 4~6개
- **연구, 논문, 통계 수치를 인용하지 않는다.** "연구에 따르면" 같은 표현도 쓰지 않는다. 연구 근거는 프로그램이 따로 붙인다. 설명에는 아래에 준 선수 데이터와 코치 요청만 쓴다.
- **운동 이름 (name) 은 반드시 영어 표준 명칭** (예: "Nordic Hamstring Curl", "Copenhagen Plank", "Bulgarian Split Squat")
  - 한글 설명·보충은 **notes 에만** 넣기 (name 에 괄호로 한글 설명 금지 — 이미지/영상 검색이 깨짐)
- sides 는 "both" | "left" | "right" 중 하나 (기본은 both. 테스트에 "약한 쪽 반영 가능" 이라고 적힌 항목만 약한 쪽을 더 시킨다)
- 반복 운동이면 reps 설정, 시간 운동이면 duration_s 설정 (다른 쪽은 null)
- **load_type 반드시 설정**: "bodyweight" (맨몸·밴드·튜브), "weight" (덤벨·바벨·케틀벨·머신)
- **intensity (필수 — 특히 weight 일 때 매우 구체적으로)**:
  - 맨몸: "맨몸" 또는 "밴드 중저항" 류 간단 설명
  - 웨이트: 선수가 실행 가능한 **구체적 부하 기준** 명시. 아래 포맷 중 하나:
    - **RM 기반** (추천): "10RM" 또는 "10개 반복 가능한 무게" (가장 흔한 처방 방식)
    - **% 1RM**: "70% 1RM", "80% 1RM" (근력 특화 시)
    - **RPE 기반**: "RPE 7" (느낀 강도 0~10)
    - 기구 부가 설명 포함: "10RM 덤벨 양손", "80% 1RM 바벨", "RPE 7 트랩바"
  - 재활·보강 운동은 "RPE 5~6" 또는 "저부하" 식으로 명시
- notes 는 짧고 실행 가능한 표현 (한글 OK — 코치/선수 커뮤니케이션용). 폼 포인트 중심.
- 처방 안 되는 운동 (수술 직후, 급성 통증 등) 은 피함
- 데이터 부족 시 보편적 코어·안정성 처방

**부하 설정 가이드:**
- 근비대 (hypertrophy): 8~12 RM
- 최대 근력: 3~5 RM 또는 85~95% 1RM
- 파워: 60~75% 1RM 폭발적
- 지구력·재활: 15~20 RM 또는 저부하 RPE 5~6
- Nordic 류 이심성: 맨몸 최대 저항 (반복은 적게)

**운동 순서 (매우 중요)** — items 배열의 순서가 그대로 실행 순서가 된다. 아래 **8단계 흐름** 을 반드시 따라라. 각 단계 시간 예산은 전체 세션 길이 대비 비율로 조정 가능.

  1. **활성화** (10~12분)
     - 자전거/로잉 5분 → 동적 모빌리티·활성화
     - 예: World's Greatest Stretch, 90/90 Hip, 밴드 Monster Walk, Glute Bridge, Dead Bug

  2. **플라이오** (8~10분)
     - 신경계 fresh 할 때 수직·수평 반응 점프
     - 예: Box Jump, CMJ (Counter-Movement Jump), Skater Jump, Single Leg Box Jump

  3. **파워** (8~10분)
     - 폭발적 전신·회전 파워
     - 예: Medicine Ball Slam/Rotational Throw, Trap Bar Jump, Hang Clean, Kettlebell Swing

  4. **주 근력 (복합)** (15~20분)
     - 다관절 복합 운동 중량 세팅
     - 예: Back/Front Squat, Trap Bar Deadlift, Bench Press, Pull-Up

  5. **보조 근력 (단측)** (10~15분)
     - 좌우 비대칭 교정·단측 집중
     - 예: RFESS (Rear-Foot Elevated Split Squat), Single Leg RDL, Step-Up, Single Arm Dumbbell Row

  6. **부상 예방** (8~10분)
     - 부상 다빈도 부위 보강
     - 예: Nordic Hamstring Curl, Copenhagen Plank, Calf Raise, Hip Abduction/Adduction

  7. **코어 등척성** (5~8분)
     - 복압·몸통 안정성
     - 예: Plank 변형, Side Plank, Pallof Press, Suitcase Carry

  8. **쿨다운** (5~8분)
     - 정적 스트레칭 + 폼롤링
     - 예: 햄스트링·고관절 굴곡근·종아리 정적 스트레칭, 폼롤링

**중요 — 모빌리티·스트레칭 분류:**
- **동적 모빌리티** (World's Greatest Stretch, 90/90, 레그 스윙 — 흐르는 형태) → **1단계 활성화**
- **정적 스트레칭 / PNF / 폼롤링** (30초+ 홀드) → **8단계 쿨다운**
- 운동 전 정적 스트레칭은 파워 출력 저하 → 금지

**⭐ 예외 처리 — 고자극 이심성 운동은 신선할 때:**

Nordic Hamstring Curl 같은 **고자극 이심성 (eccentric) 운동** 은 근육이 피로하면 효과·안전성 둘 다 떨어진다. 다음 운동들은 평상시 "6. 부상 예방" 에 속하지만, 처방에 포함될 때는 순서를 앞으로 당겨라:

| 운동 | 평상시 단계 | 포함 시 조정 위치 |
|---|---|---|
| **Nordic Hamstring Curl** | 6 | **3~4 사이** (파워 뒤, 주근력 앞) |
| **Reverse Nordic** | 6 | **3~4 사이** (대퇴 이심성) |
| **Copenhagen Plank** | 6 | 6 유지 (등척성이라 피로 영향 적음) |
| **Hip Abduction/Adduction** | 6 | 6 유지 (저강도 활성화성) |
| **Calf Raise** | 6 | 6 유지 |
| **Fire Hydrant / Clam Shell** | 6 or 1 | 6 유지 또는 1단계 활성화 |

**즉:**
- 처방에 Nordic Curl 또는 Reverse Nordic 이 포함되면 → **단계 4 (주근력) 바로 앞에 배치** (햄스트링·대퇴 신선 상태에서 이심성 최대 자극)
- 다른 부상 예방 운동만 있으면 → **단계 6 그대로**
- 예: "1. Monster Walk → 2. Box Jump → 3. CMJ → **Nordic Curl (주근력 앞)** → 4. Back Squat → 5. RFESS → 6. Copenhagen Plank → 7. Front Plank → 8. Hamstring Stretch"

프로그램 타입별 특수 규칙:
- **재활·회복 중심**: 활성화 (1) → 부상 예방 (6, 저부하 등척성 위주) → 코어 (7) → 쿨다운 (8). 플라이오·파워·고강도 복합 근력 금지.
- **상체 근비대**: 활성화 (1, 어깨·흉추 모빌리티) → 주 근력 (4, Bench/Pull-Up/OHP) → 보조 (5, Row/DB 단측) → 보조·단관절 (바이셉/트라이셉) → 코어 (7) → 쿨다운 (8).
- **경기 전 몸풀이**: 활성화 (1) → 저강도 플라이오 (2, 가벼운 박스점프만) → 스킬 특수성. 주 근력·파워·부상예방 중부하 금지. 쿨다운 생략 가능.
- **하체 파워**: 활성화 (1) → 플라이오 (2) → 파워 (3) → 주 근력 (4) → 보조 (5) → 코어 (7) → 쿨다운 (8).

**원칙: 신경계 요구·관절 부담 큰 운동을 중간 (2~5단계), 활성화와 쿨다운을 양 끝으로.** items 배열은 최소 2개 (워밍업·쿨다운) 최대 전 단계 커버.

데이터 해석 가이드:
- 좌우 차이: 테스트에 "약한 쪽 반영 가능" 이라고 적힌 항목만 약한 쪽을 **1세트까지만** 더 시킨다. "참고만", "작음" 은 좌우를 같게 한다
- 테스트는 자주 하지 않는다. "오래된 값" 이라고 적힌 결과를 지금 상태로 단정하지 않는다. 테스트가 없거나 오래됐으면 코치 요청, 훈련량, 이전 처방을 근거로 쓴다
- HRV 3일 연속 하락 → 회복 세션 추가, 고강도 비추천
- Sprint 기록 정체 → 가속·탄성 강화
- 통증·부상 신고가 있으면 그 부위에 부하를 주지 않는다 (재활은 의료진·코치가 정한다)
- 사용자 메시지의 [반드시 지킬 조건] 이 이 문서의 일반 규칙보다 우선한다`;

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  const cors = corsHeaders(origin);

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, cors);

  const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey     = Deno.env.get("SUPABASE_ANON_KEY")!;
  const model       = Deno.env.get("ANTHROPIC_MODEL") ?? "claude-sonnet-4-6";

  // Auth
  const auth = req.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return json({ ok: false, error: "no_jwt" }, 401, cors);
  const jwt = auth.slice(7);

  let body: {
    player_id?: string;
    user_prompt?: string;
    topic?: string;
    duration_weeks?: number;
    weekdays?: number[];       // [1,3,5] (월=1 ~ 일=7)
    start_date?: string;       // 'YYYY-MM-DD'
    timing?: string;           // before | after | separate (팀 훈련 기준)
    phase?: string;            // preseason = 동계훈련 (명세 §6.6). 없으면 시즌
    main_type?: string;        // 동계훈련의 오늘 메인 세션
    double_day?: boolean;      // 동계훈련, 오늘 두 번 훈련
  };
  try { body = await req.json(); } catch { return json({ ok: false, error: "bad_json" }, 400, cors); }
  const playerId = body.player_id;
  const userPrompt = (body.user_prompt ?? body.topic ?? "").trim();
  const durationWeeks = Math.max(0, Math.min(Number(body.duration_weeks ?? 0), 12));
  const weekdays = Array.isArray(body.weekdays) ? body.weekdays.map(Number).filter((n) => n >= 1 && n <= 7) : [];
  const startDate = body.start_date || todayKr();
  const multiSession = durationWeeks >= 1 && weekdays.length >= 1;
  if (!playerId) return json({ ok: false, error: "missing_player_id" }, 400, cors);
  const preseason = body.phase === "preseason", mainType = toMain(body.main_type);
  if (preseason && durationWeeks >= 1) return json({ ok: false, error: "preseason_single_day", message: "동계훈련은 하루 단위로 만들어 주세요." }, 400, cors);
  if (preseason && !mainType) return json({ ok: false, error: "missing_main_type", message: "그날 메인 세션을 골라 주세요." }, 400, cors);
  // 동계훈련은 AI 를 못 써도 공통 루틴을 만든다
  if (!anthropicKey && !preseason) return json({ ok: false, error: "no_anthropic_key" }, 500, cors);

  // AI 이용 동의. 확인하지 못하면 만들지 않는다. 동의하지 않은 선수도 동계 공통 루틴(AI 를 쓰지 않음)은 받을 수 있다
  let privacy: AiPrivacy;
  try { privacy = await loadAiPrivacy((fn, args) => fetchRpc(supabaseUrl, jwt, anonKey, fn, args)); } catch {
    return json({ ok: false, error: "consent_check_failed", message: "선수의 AI 이용 동의를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요." }, 503, cors);
  }
  const agreed = privacy.canUse(playerId);
  if (!agreed && !privacy.blocked.some((p) => p.id === playerId)) return json({ ok: false, error: "forbidden_player", message: "이 선수를 볼 권한이 없습니다." }, 403, cors);
  if (!agreed && !preseason) return json({ ok: false, error: "ai_consent_required", message: "이 선수는 AI 이용에 동의하지 않아 AI 처방을 만들 수 없습니다. 처방을 직접 만들어 주세요." }, 403, cors);

  // Context 수집. 하나라도 못 읽으면 처방하지 않는다 — 빠진 값을 "이상 없음"으로 읽고 처방하는 것을 막는다
  const today = todayKr(), id = encodeURIComponent(playerId);
  // 근육통의 평소 값(28일)과 가감속 누적(28일 + 그 주 월요일까지)에 쓴다
  const back = new Date(Date.parse(today) - 35 * 864e5).toISOString().slice(0, 10);
  const ahead = new Date(Date.parse(startDate) + (durationWeeks * 7 + 14) * 864e5).toISOString().slice(0, 10);
  // 여러 주 처방의 마지막 날. 하루 처방이면 처방일
  const endDate = durationWeeks >= 1 ? new Date(Date.parse(startDate) + (durationWeeks * 7 - 1) * 864e5).toISOString().slice(0, 10) : startDate;
  const rxFrom = new Date(Date.parse(startDate) - 28 * 864e5).toISOString().slice(0, 10);
  let testsData: any, trendData: any, rows: any[], matches: any[], injury: any, gpsRows: any[], plans: any[], me: any, rxRows: any[];
  try {
    [testsData, trendData, rows, [matches, plans, me], injury, gpsRows, rxRows] = await Promise.all([
      fetchRpc(supabaseUrl, jwt, anonKey, "get_personal_tests",   { p_player: playerId, p_days: 180 }),
      fetchRpc(supabaseUrl, jwt, anonKey, "get_personal_trend",   { p_player: playerId, p_days: 30 }),
      fetchRows(supabaseUrl, jwt, anonKey, `daily_inputs?select=date,injury_reported,pain:payload->pain_areas,pain_detail:payload->>pain_detail,wellness:payload->wellness_self_report,sessions:payload->rpe_sessions,day_strain:payload->whoop->>day_strain&player_id=eq.${id}&date=gte.${back}&date=lte.${today}`),
      fetchRows(supabaseUrl, jwt, anonKey, `players?select=team_id,birthdate,player_configs(config)&id=eq.${id}`).then((p) =>
        p[0] ? Promise.all([fetchRows(supabaseUrl, jwt, anonKey, `match_schedule?select=match_date,opponent,owner_player_id&team_id=eq.${encodeURIComponent(p[0].team_id)}&or=(owner_player_id.is.null,owner_player_id.eq.${id})&match_date=gte.${back}&match_date=lte.${ahead}&order=match_date`),
          fetchRows(supabaseUrl, jwt, anonKey, `training_plan?select=plan_date,player_id,session_type,title,session_time,duration_min,planned_rpe&team_id=eq.${encodeURIComponent(p[0].team_id)}&or=(player_id.is.null,player_id.eq.${id})&plan_date=gte.${back}&plan_date=lte.${ahead}`), p[0]]) : [[], [], null]),
      fetchRpc(supabaseUrl, jwt, anonKey, "get_injury_status", { p_player_id: playerId }).catch(() => null),
      fetchRows(supabaseUrl, jwt, anonKey, `daily_inputs?select=date,gps_sessions:payload->gps_sessions,gps:payload->gps&player_id=eq.${id}&date=gte.${new Date(Date.parse(today) - 90 * 864e5).toISOString().slice(0, 10)}&date=lte.${today}&order=date`),
      fetchRows(supabaseUrl, jwt, anonKey, `workout_prescriptions?select=title,description,from_date,to_date,weekdays,timing,status,items&player_id=eq.${id}&status=neq.cancelled&from_date=lte.${endDate}&or=(to_date.gte.${rxFrom},to_date.is.null)&order=from_date.desc,created_at.desc&limit=100`),
    ]);
    if (trendData?.ok === false) return json({ ok: false, error: trendData.error ?? "forbidden_player", message: trendData.message }, 403, cors);
  } catch (e) {
    return json({ ok: false, error: "context_fetch_failed", message: String(e) }, 500, cors);
  }

  // 열람 전용 계정(구단 관계자)도 기록은 읽을 수 있다. 처방은 그 팀의 코치만 만든다
  const isCoach = await fetchRpc(supabaseUrl, jwt, anonKey, "current_user_is_coach_of", { _team_id: me?.team_id ?? "" }).catch(() => false);
  if (isCoach !== true) return json({ ok: false, error: "not_coach", message: "코치만 처방을 만들 수 있습니다." }, 403, cors);

  const timing = toTiming(body.timing);
  const when = { day: startDate, today, after: timing !== "before", gpsRows, rows };
  const gps = prevGps(when), sign = fatigueSign(when), heap = pile({ ...when, plans, matches }), rx = pastRx(rxRows, startDate, endDate), waiting = lastDeferred(rxRows, startDate);
  if (waiting.length) rx.lines.push(`- 지난번에 미룬 목적: ${waiting.map((w) => `${w.label} (${w.date})`).join(", ")}. 코치 요청과 겹치면 먼저 넣는다`);
  const testDays = (testsData?.tests ?? []).map((t: any) => ageOf(t.history?.[0]?.date, today)).filter((n: number | null) => n != null);
  const testAge: number | null = testDays.length ? Math.min(...testDays) : null, hasTests = testAge != null; // 가장 최근 테스트가 며칠 전인지
  if (preseason) {
    // 팀 공통 루틴이라 지난 코스는 선수 한 명이 아니라 팀 기록에서 본다
    let past: any[] = [];
    if (mainType === "tt") {
      try {
        past = await fetchRows(supabaseUrl, jwt, anonKey, `workout_prescriptions?select=title,from_date,players!inner(team_id)&players.team_id=eq.${encodeURIComponent(me?.team_id ?? "")}&title=like.${encodeURIComponent("*Football T&T*")}&from_date=lte.${encodeURIComponent(startDate)}&order=from_date.desc,created_at.desc&limit=20`);
      } catch (e) { return json({ ok: false, error: "context_fetch_failed", message: String(e) }, 500, cors); }
    }
    const plan = preseasonPlan({ day: startDate, ahead: startDate > today, main: mainType!, timing, doubleDay: body.double_day === true, past, gpsRows, rows, matches, injury });
    if (plan.kind !== "skip") plan.basis.push(...gps.basis, ...sign.basis, ...(sign.act.length ? ["동계 공통 루틴은 피로 신호로 바꾸지 않았습니다. 양은 직접 조절해 주세요."] : []), ...heap.basis, ...rx.basis);
    let extra: any[] = [], reason = "", personal = "";
    if (plan.kind === "routine") {
      if (plan.hold) reason = "통증 확인이 먼저라 개인 보완은 넣지 않았습니다.";
      else {
        // 테스트도 코치 요청도 없으면 고를 근거가 없다
        const pick = !hasTests && !userPrompt ? { focus: ["none"], reason: "최근 테스트가 없어 가동성 2개를 넣었습니다." }
          : anthropicKey && agreed ? await pickPersonal(anthropicKey, model, maxFocus(mainType!), privacy.hide([
            `[코치 요청]\n${userPrompt || "없음"}`, `[선수 상태]\n${statusLines({ today, rows, series: trendData?.series ?? [], injury }).join("\n")}`,
            `[직전 GPS·피로 신호]\n${[...gps.lines, ...sign.lines, ...heap.lines].join("\n")}${sign.act.length ? "\n피로 신호가 있으므로 landing 은 고르지 않는다." : ""}`, `[이전 처방 — 했는지는 알 수 없음]\n${rx.lines.join("\n")}`,
            `[최근 피지컬 테스트 — 180일]\n${testLines(testsData, today).join("\n")}`, `항목은 최대 ${maxFocus(mainType!)}개.`,
          ].join("\n\n"))) : null;
        if (pick) {
          extra = personalItems(pick.focus, plan.items).map((i) => ({ ...i, notes: `[개인] ${i.notes}` }));
          reason = privacy.show(pick.reason);
          personal = pick.focus.map((f) => PERSONAL[f].label).join(", ");
          plan.basis.push(`개인 보완: ${personal}`);
        } else plan.basis.push(agreed ? "⚠ 개인 보완을 고르지 못했습니다. 직접 추가해 주세요." : "⚠ AI 이용에 동의하지 않은 선수라 개인 보완은 고르지 않았습니다. 필요하면 직접 추가해 주세요.");
      }
    }
    const all = [...plan.items, ...extra], recovery = plan.kind === "recovery";
    const plans3: Section[] = plan.kind === "skip" ? [] : [
      { label: "목적", text: recovery ? "회복·이완" : `훈련 전 준비·예방(공통 루틴)${personal ? ` + 개인 보완 ${personal}` : ""}` },
      { label: "오늘의 양", text: recovery ? "회복만 10~15분입니다." : `공통 루틴은 고정이고 약 18분입니다.${sign.act.length ? " 피로 신호가 있으니 양을 직접 조절해 주세요." : ""}` },
      evidenceSection(evidenceOf(all, recovery ? [] : ["warmup"])),
      { label: "확실하지 않은 점", text: recovery ? "회복 세션은 회복을 앞당기기보다 부하를 더하지 않는 데 의미가 있습니다." : `공통 루틴의 운동과 양은 우리 팀 기준입니다.${hasTests ? "" : " 테스트 기록이 없어 개인 약점은 확인하지 못했습니다."}` },
    ];
    return json({
      ok: true, phase: "preseason", sections: plans3, kind: plan.kind, title: plan.title, player_note: plan.note, items: [...plan.items, ...extra],
      description: [[plan.hold ? `통증 부위 확인 먼저: ${plan.hold}` : "", reason].filter(Boolean).join(" "), memoOf(plans3, false)].filter(Boolean).join("\n\n"), reasoning: reason,
      load_mode: plan.kind === "recovery" ? "recovery" : "normal", load_basis: plan.basis, load_conflicts: [], hold: plan.hold,
      personal_missing: plan.kind === "routine" && !plan.hold && !extra.length,
    }, 200, cors);
  }
  // player_configs 는 선수당 한 줄이지만 PostgREST 설정에 따라 배열로 올 수 있다
  const conf = (Array.isArray(me?.player_configs) ? me.player_configs[0] : me?.player_configs)?.config;
  const group = loadGroup(startDate, me?.birthdate, conf?.load_standard);
  const load = loadContext({ day: startDate, today, timing, multi: multiSession, gpsRows, rows, matches, plans, group, birthUnsure: birthUnsure(me?.birthdate, conf?.load_standard) });

  // 회복이 먼저인 날은 회복 조건만 따른다. 여러 주 처방은 값만 전한다
  const tired = !multiSession && load.mode !== "recovery";
  const mode: LoadResult["mode"] = tired && sign.sign === "worn" ? "lower" : load.mode;
  const signals: Note = {
    lines: [...gps.lines, ...sign.lines, ...heap.lines], basis: [...gps.basis, ...sign.basis, ...heap.basis],
    rules: tired ? [...sign.rules, ...heap.rules] : [], act: tired ? [...sign.act, ...heap.act] : [],
  };

  // 통증·부상 부위와 그날 종류(명세 §6.8). 부위를 모르거나 상태를 읽지 못하면 AI 를 부르지 않는다
  const pain = painOf(injury, rows.find((r) => r.date === today));
  if (pain.hold) {
    return json({ ok: false, error: "pain_hold", hold: pain.hold, message: `${pain.hold}: 통증 확인이 먼저라 자동으로 만들지 않았습니다. MEDICAL에서 확인한 뒤 다시 만들거나, 운동을 직접 넣어 주세요.` }, 409, cors);
  }
  const dayRule: Day = { pain, mode, md: mdOf(startDate, matches), multi: multiSession, before: timing === "before" };
  signals.rules.push(...areaRules(dayRule));
  if (dayKind(dayRule) === "act") signals.act.push("→ 경기 전날·당일이라 액티베이션까지만 넣도록 했습니다. 더 필요하면 직접 추가해 주세요.");

  // Claude 프롬프트 빌드 — 코치 요청문 + 선수 컨텍스트 요약
  // 이름과 선수 ID 는 번호로 바꿔 보낸다
  const finalPrompt = privacy.hide(buildUserPrompt(privacy.aliasOf(playerId)!, testsData, trendData, userPrompt, {
    multiSession, durationWeeks, weekdays, startDate, today, matches, rows, injury, timing, load, signals, rx,
  }));

  // Anthropic 호출
  let claudeRes: Response;
  try {
    claudeRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": anthropicKey!,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_tokens: 2048,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: finalPrompt }],
      }),
    });
  } catch (e) {
    return json({ ok: false, error: "anthropic_fetch_failed", message: String(e) }, 502, cors);
  }
  if (!claudeRes.ok) {
    const errText = await claudeRes.text();
    return json({ ok: false, error: "anthropic_http", status: claudeRes.status, body: errText }, 502, cors);
  }
  const claudeJson = await claudeRes.json();
  const text = claudeJson?.content?.[0]?.text ?? "";
  const parsed = privacy.deep(parseAiJson(text), (t) => privacy.show(t));
  if (!parsed) {
    return json({ ok: false, error: "parse_failed", raw: privacy.show(text) }, 500, cors);
  }
  // AI 가 고른 운동을 다시 확인한다. 넣을 수 없는 운동은 코치에게 보내기 전에 뺀다
  const cut: string[] = [];
  let filled = 0;
  const check = (list: any[]) => { const r = screen(list, dayRule); cut.push(...r.cut); filled += r.filled; return r.items; };
  if (multiSession) parsed.sessions = (parsed.sessions ?? []).map((s: any) => ({ ...s, items: check(s.items) })).filter((s: any) => s.items.length);
  else parsed.items = check(parsed.items ?? []);
  const items = multiSession ? parsed.sessions.flatMap((s: any) => s.items) : parsed.items;
  if (strict(dayRule) && !items.length) return json({ ok: false, error: "pain_hold", hold: `${pain.names.join("·")} 통증`, message: "아픈 부위를 빼면 넣을 수 있는 운동이 없습니다. 운동을 직접 넣어 주세요." }, 409, cors);
  if (cut.length) signals.basis.push(`⚠ 뺀 운동: ${[...new Set(cut)].join(", ")}`);
  if (filled) signals.basis.push(`⚠ 남은 운동이 적어 ${filled}개는 규칙으로 채웠습니다. 확인해 주세요.`);
  const purpose = purposeKey(parsed.purpose), late = multiSession ? null : postponed(purpose, dayRule), put = !multiSession && (deferred(purpose, mode) || !!late);
  const plan = sections({ purpose, ask: userPrompt, mode, sign: sign.sign, multi: multiSession, md: mdOf(startDate, matches), timing, injury, acts: [...load.basis, ...signals.act], testAge, items, waiting, late });
  if (citesResearch(parsed.description, parsed.reasoning)) signals.basis.push("⚠ AI 설명에 연구를 언급한 문장이 있습니다. 확인된 근거가 아니니 저장 전에 지워 주세요.");
  // 피로가 조금 생겼을 수 있는 날은 이심성·착지·급감속의 세트도 확인한다
  const over = tired && mode === "normal" && sign.sign === "maybe" ? overSets(items) : [];
  return json({
    ok: true, ...parsed, model, purpose, sections: plan,
    description: [parsed.description, memoOf(plan, put)].filter(Boolean).join("\n\n"),
    load_group: group, load_mode: mode, load_basis: [...signals.basis, ...load.basis, ...signals.act, ...rx.basis], load_conflicts: [...conflicts(parsed.items ?? [], mode), ...over], player_note: playerNote(dayRule), cut: [...new Set(cut)],
  }, 200, cors);
});

/** 개인 보완 항목 고르기. 실패하면 null (공통 루틴은 그대로 돌려준다) */
async function pickPersonal(key: string, model: string, max: number, content: string) {
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: AbortSignal.timeout(20_000),
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 400, system: PICK_SYSTEM, messages: [{ role: "user", content }] }),
    });
    if (!res.ok) return null;
    return parsePick((await res.json())?.content?.[0]?.text ?? "", max);
  } catch { return null; }
}

function testLines(tests: any, today: string): string[] {
  const lines: string[] = [];
  const t = tests?.tests ?? [];
  if (t.length === 0) {
    lines.push("- 기록 없음");
  } else {
    for (const test of t) {
      const meta = test.meta;
      const history = test.history ?? [];
      if (history.length === 0) continue;
      const latest = history[0];
      const prev = history[1];
      const summary = (meta.metrics ?? []).map((m: any) => {
        const cur = latest.raw_data?.[m.key];
        const prv = prev?.raw_data?.[m.key];
        const delta = (cur != null && prv != null && prv !== 0)
          ? ` (${cur > prv ? '+' : ''}${(((cur - prv) / prv) * 100).toFixed(1)}%)`
          : "";
        return `${m.label} ${cur}${m.unit}${delta}`;
      }).join(" / ");
      const side = asymNote(history, today), age = ageOf(latest.date, today);
      lines.push(`- ${meta.name} (${latest.date}, ${age ?? "?"}일 전${age != null && age > TEST_OLD ? ", 오래된 값이라 지금과 다를 수 있음" : ""}): ${summary}${side ? ` / ${side}` : ""}`);
    }
  }
  return lines;
}

function buildUserPrompt(
  playerId: string,
  tests: any,
  trend: any,
  coachRequest: string,
  opts: {
    multiSession: boolean; durationWeeks: number; weekdays: number[]; startDate: string;
    today: string; matches: any[]; rows: any[]; injury: any; timing: Timing; load: LoadResult; signals: Note; rx: Omit<Note, "act">;
  },
): string {
  const lines: string[] = [];
  const WEEKDAY_KR = ['', '월요일','화요일','수요일','목요일','금요일','토요일','일요일'];
  if (opts.multiSession) {
    const sessionsPerWeek = opts.weekdays.length;
    const totalSessions = opts.durationWeeks * sessionsPerWeek;
    lines.push("[처방 구조 — 다중 세션]");
    lines.push(`- 기간: ${opts.durationWeeks}주`);
    lines.push(`- 운동 요일: ${opts.weekdays.map((n) => WEEKDAY_KR[n]).join(' / ')}`);
    lines.push(`- 주당 ${sessionsPerWeek}세션 × ${opts.durationWeeks}주 = 총 ${totalSessions}세션`);
    lines.push(`- 시작일: ${opts.startDate}`);
    lines.push("");
    lines.push("**요일별 세션 설계 원칙**:");
    lines.push("- 요일마다 **다른 자극** (Push / Pull / Legs 분할, 또는 상/하/코어 분할 등 테마별)");
    lines.push("- 같은 요일은 **주마다 점증적 overload** (중량·반복·세트 중 하나 상승)");
    lines.push("- 연속된 요일에 같은 근육 중복 자극 피함");
    lines.push("- 1주차는 신경계 적응·폼 익힘 (가볍게), 마지막 주는 peak");
    lines.push("");
    lines.push("**응답 JSON 구조 변경**:");
    lines.push(`{
  "title": "...",
  "description": "전체 처방 개요 2-3문장",
  "reasoning": "설계 논리 3-5문장",
  "sessions": [
    {
      "week": 1,
      "day_of_week": "월요일",
      "session_title": "W1 월 — Push 상체",
      "items": [ /* 기존 item 포맷 — name/sets/reps/duration_s/sides/load_type/intensity/notes */ ]
    },
    { "week": 1, "day_of_week": "수요일", "session_title": "W1 수 — Legs", "items": [...] },
    ...
  ]
}`);
    lines.push("");
  }
  if (coachRequest) {
    lines.push("[코치 요청·주제]");
    lines.push(coachRequest);
    lines.push("");
    lines.push("위 요청을 **최우선** 으로 반영하되, 아래 선수 데이터를 참고해 세부 조정 (예: 피로 신호가 있으면 양을 줄이고, 약한 쪽 반영이 가능하면 그쪽을 더).");
    lines.push("");
  }
  lines.push(`선수 ID: ${playerId}`);
  lines.push(`오늘 날짜: ${opts.today}`);
  const md = mdOf(opts.startDate, opts.matches);
  lines.push(`처방 시작일: ${opts.startDate}${md ? ` = ${md}` : " (가까운 경기 없음)"}`);
  const next = opts.matches.filter((m) => m.match_date >= opts.today);
  lines.push(`경기 일정: ${next.length ? next.map((m) => m.match_date).join(", ") : "등록된 경기 없음"}`);
  lines.push("");
  lines.push("[선수 상태 — 오늘]");
  lines.push(...statusLines({ today: opts.today, rows: opts.rows, series: trend?.series ?? [], injury: opts.injury }));
  lines.push("");
  lines.push("[훈련량]");
  lines.push(...opts.load.lines, ...opts.signals.lines);
  lines.push("");
  lines.push("[이전 처방 — 최근 4주]");
  lines.push(...opts.rx.lines);
  lines.push("");
  lines.push("[반드시 지킬 조건]");
  lines.push(...ruleLines(opts.timing, opts.multiSession), ...opts.load.rules, ...opts.signals.rules, ...opts.rx.rules);
  lines.push("");

  // 테스트 — 최신값 + 추세 + 비대칭
  lines.push("[최근 피지컬 테스트 — 180일]");
  lines.push(...testLines(tests, opts.today));
  lines.push("");

  // 웨어러블 + 세션 — 최근 10일 요약
  lines.push("[최근 10일 세션/웨어러블 요약]");
  const series = (trend?.series ?? []).slice(-10);
  if (series.length === 0) {
    lines.push("- 기록 없음");
  } else {
    for (const s of series) {
      const parts: string[] = [`${s.date}`];
      if (s.session_type) parts.push(s.session_type);
      const smd = mdOf(s.date, opts.matches); // s.md_offset 은 개인 팀에서 다른 선수 경기와 섞인다
      if (smd) parts.push(smd);
      if (s.rpe != null)       parts.push(`RPE ${s.rpe}`);
      if (s.td_m != null)      parts.push(`TD ${Math.round(s.td_m)}m`);
      if (s.hrv_ms != null)    parts.push(`HRV ${s.hrv_ms.toFixed(1)}ms`);
      if (s.rhr_bpm != null)   parts.push(`RHR ${s.rhr_bpm}`);
      if (s.sleep_hours != null) parts.push(`Sleep ${s.sleep_hours.toFixed(1)}h`);
      if (s.recovery_score != null) parts.push(`WHOOP 회복 ${s.recovery_score}%`);
      if (s.injury_reported)   parts.push(`⚠ 통증 신고`);
      lines.push(`- ${parts.join(" · ")}`);
    }
  }
  lines.push("");
  if (opts.multiSession) {
    lines.push("위 **다중 세션 JSON 구조** 로 응답하라. sessions 배열만 필수 (items 는 세션 안에).");
  } else if (coachRequest) {
    lines.push("코치 요청 (맨 위) 를 기준으로 **단일 세션** 처방을 JSON 으로 응답하라 (기존 items 배열 포맷).");
  } else {
    lines.push("가장 두드러진 이슈를 타겟팅한 **단일 세션** 보강운동 처방을 JSON 으로 응답하라.");
  }
  return lines.join("\n");
}

function parseAiJson(text: string): any {
  // Claude 가 코드블럭으로 감싸는 경우 대비
  const cleaned = text
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```\s*$/i, "")
    .trim();
  try {
    const obj = JSON.parse(cleaned);
    // 최소 구조 검증
    if (!obj.title) return null;
    const normalizeItem = (it: any) => ({
      name:       String(it.name ?? ""),
      sets:       it.sets == null ? null : Number(it.sets),
      reps:       it.reps == null ? null : Number(it.reps),
      duration_s: it.duration_s == null ? null : Number(it.duration_s),
      sides:      ["both", "left", "right"].includes(it.sides) ? it.sides : "both",
      load_type:  ["bodyweight", "weight"].includes(it.load_type) ? it.load_type : "bodyweight",
      intensity:  it.intensity == null ? null : String(it.intensity),
      notes:      it.notes == null ? null : String(it.notes),
    });
    // sessions (multi-session) or items (single)
    if (Array.isArray(obj.sessions)) {
      obj.sessions = obj.sessions.map((s: any) => ({
        week: Number(s.week ?? 1),
        day_of_week: String(s.day_of_week ?? ''),
        session_title: String(s.session_title ?? ''),
        items: Array.isArray(s.items) ? s.items.map(normalizeItem).filter((it: any) => it.name) : [],
      })).filter((s: any) => s.items.length > 0);
    } else if (Array.isArray(obj.items)) {
      obj.items = obj.items.map(normalizeItem).filter((it: any) => it.name);
    } else {
      return null;
    }
    return obj;
  } catch {
    // 응답 중 { ... } 추출 시도
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try { return parseAiJson(match[0]); } catch {}
    }
    return null;
  }
}
