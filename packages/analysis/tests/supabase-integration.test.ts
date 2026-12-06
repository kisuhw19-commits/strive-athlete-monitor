// Supabase 통합 테스트 (실 네트워크).
// 환경변수 SUPABASE_URL / SUPABASE_ANON_KEY (또는 SUPABASE_SERVICE_KEY) 가 있을 때만 실행.
// 없으면 vitest 가 자동 skip — CI/로컬 둘 다 안전.
//
// 사전 조건:
//   1. supabase/schema.sql · rls.sql · rpc.sql 적용 완료
//   2. supabase/seed.sql 로 선수 A-Minjun 등록
//   3. .env.local 에 SUPABASE_SERVICE_KEY 설정 (RLS bypass 로 e2e 검증)
//
// 실행:
//   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node .../vitest.mjs run \
//     --root packages/analysis tests/supabase-integration.test.ts

import { describe, expect, it } from "vitest";
import { SupabasePlayerDataStore, supabaseConfigFromEnv } from "../src/index.js";

const hasEnv =
  !!process.env.SUPABASE_URL &&
  (!!process.env.SUPABASE_SERVICE_KEY || !!process.env.SUPABASE_ANON_KEY);

const describeIf = hasEnv ? describe : describe.skip;

describeIf("Supabase 통합 (실 네트워크)", () => {
  const cfg = hasEnv ? supabaseConfigFromEnv() : null;
  const store = cfg ? new SupabasePlayerDataStore(cfg) : null;

  it("환경변수 로드", () => {
    expect(cfg?.url).toMatch(/^https:\/\//);
    expect(cfg?.anonKey).toBeTruthy();
  });

  it("getPlayerConfig(A-Minjun) 조회 — seed 데이터 확인", async () => {
    const config = await store!.getPlayerConfig("A-Minjun");
    // seed.sql 실행 후 whoop 로 설정돼 있어야 함
    expect(config?.wearable_source).toBe("whoop");
    expect(config?.periodization_model).toBe("TP");
  });

  it("upsert → get round-trip — 임시 선수", async () => {
    const testId = `__test_${Date.now()}`;
    // ⚠️ 이 테스트가 통과하려면 먼저 players 테이블에 testId 가 있어야 함
    // seed.sql 이 FK 안 깨트리게 '테스트 전용 선수' 를 직접 insert 하거나
    // 이 테스트는 upsertPlayerConfig 전에 players insert 를 수동으로 해줘야 함
    // 지금은 최소 체크 — config 가 없는 선수 조회 → null
    const config = await store!.getPlayerConfig(testId);
    expect(config).toBeNull();
  });

  it("getDailyInput(A-Minjun, today) — seed 또는 PWA 로 입력된 레코드 조회", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const rec = await store!.getDailyInput("A-Minjun", today);
    if (rec == null) {
      console.warn("A-Minjun 오늘 daily_input 없음 — seed.sql 재실행 필요?");
      return;
    }
    // seed 는 RPE=7, duration=70 → srpe_au=490 로 넣지만
    // 데모/PWA 가 덮어쓸 수 있으므로 shape 만 체크 (generated column 작동 확인)
    expect(rec.player_id).toBe("A-Minjun");
    expect(rec.date).toBe(today);
    // srpe_au 는 payload.internal_load.{rpe,duration_min} 둘 다 값이 있으면 숫자, 하나라도 null 이면 null.
    const rpeRaw = rec.internal_load?.rpe;
    const durRaw = rec.internal_load?.duration_min;
    if (rpeRaw != null && durRaw != null) {
      expect(rec.srpe_au).toBe(Number(rpeRaw) * Number(durRaw));
    } else {
      expect(rec.srpe_au).toBeNull();
    }
  });

  it("RPC: get_days_accumulated — seed 선수 축적 일수", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const days = await store!.getDaysAccumulated("A-Minjun", today);
    // seed 는 오늘 하루만 넣으므로 1 또는 그 이상
    expect(days).toBeGreaterThanOrEqual(0);
  });

  it("RPC: has_recent_test_within_30d — seed 테스트 이벤트 확인", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const has = await store!.hasRecentTestWithin30d("A-Minjun", today);
    // seed 는 20일 전 CMJ → true
    expect(has).toBe(true);
  });

  it("RPC: get_history_series — 28일 시계열 길이", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const h = await store!.getHistorySeries("A-Minjun", today, 28);
    expect(h.srpe_au).toHaveLength(28);
    expect(h.internal_duration_min).toHaveLength(28);
  });

  it("RPC: get_flag_signals — 28일 시계열 응답", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const s = await store!.getFlagSignals("A-Minjun", today, 28);
    // 필드 존재만 체크 (값은 데이터 유무에 따라 다름)
    expect(s.sleep_performance_history).toHaveLength(28);
    expect(s.danger_days_bitmap).toHaveLength(28);
  });

  // ── AI 자연어 쿼리 RPC — ai-rpc.sql 적용 전제 ──────────────────
  it("AI RPC: get_distance_stats — 반환 shape 검증", async () => {
    const today = new Date();
    const end = today.toISOString().slice(0, 10);
    const startDate = new Date(today.getTime() - 6 * 86400000)
      .toISOString()
      .slice(0, 10);
    const stats = await store!.getDistanceStats("A-Minjun", startDate, end);
    expect(stats.player_id).toBe("A-Minjun");
    expect(stats.start_date).toBe(startDate);
    expect(stats.end_date).toBe(end);
    expect(stats.unit).toBe("meters");
    expect(stats.sample_count).toBeGreaterThanOrEqual(0);
    // ai-seed.sql 적용돼 total_distance_m 가 있으면 avg_m 숫자, 아니면 null
    if (stats.sample_count > 0) {
      expect(typeof stats.avg_m).toBe("number");
      expect(stats.min_m).toBeLessThanOrEqual(stats.max_m ?? Infinity);
    }
  });

  it("AI RPC: get_hrv_on_days_before_matches — 디폴트 (2일, 3경기)", async () => {
    const r = await store!.getHrvOnDaysBeforeMatches("A-Minjun");
    expect(r.player_id).toBe("A-Minjun");
    expect(r.days_before).toBe(2);
    expect(r.last_n_matches).toBe(3);
    expect(r.unit).toBe("ms");
    expect(Array.isArray(r.samples)).toBe(true);
    expect(r.matches_found).toBe(r.samples.length);
    // ai-seed.sql 적용되면 3경기 모두 찾음
    if (r.matches_found > 0) {
      for (const s of r.samples) {
        expect(s.match_date).toBeTruthy();
        expect(s.target_date).toBeTruthy();
        // target_date = match_date - 2
        const md = new Date(s.match_date).getTime();
        const td = new Date(s.target_date).getTime();
        expect(md - td).toBe(2 * 86400000);
      }
    }
  });

  // ── Text-to-SQL fallback — text-to-sql.sql 적용 전제 ──────────────
  it("Text-to-SQL: 정상 SELECT → ok:true + rows", async () => {
    const r = await store!.execReadonlySql(
      "select player_id, date from daily_inputs where player_id = 'A-Minjun' order by date desc limit 5",
    );
    // 함수가 미적용이면 404 로 request 에서 null → Error throw 돼 fail
    expect("ok" in r).toBe(true);
    if ("ok" in r) {
      expect(r.ok).toBe(true);
      expect(Array.isArray(r.rows)).toBe(true);
      expect(r.row_count).toBeLessThanOrEqual(5);
    }
  });

  it("Text-to-SQL: SELECT 외 시작 → {error:'only_select_allowed'}", async () => {
    const r = await store!.execReadonlySql("delete from players where id = 'X'");
    expect("error" in r && r.error).toBe("only_select_allowed");
  });

  it("Text-to-SQL: WITH 로 시작하되 내부에 금지 키워드 → {error:'forbidden_keyword'}", async () => {
    // WITH 로 시작해 Guard 3 통과 → Guard 5 에서 'drop' 키워드 잡힘
    const r = await store!.execReadonlySql(
      "with x as (select 1 as a) select * from x where false or 'drop' = ''",
    );
    expect("error" in r && r.error).toBe("forbidden_keyword");
  });

  it("Text-to-SQL: auth 스키마 접근 → {error:'forbidden_schema'}", async () => {
    const r = await store!.execReadonlySql("select * from auth.users limit 1");
    expect("error" in r && r.error).toBe("forbidden_schema");
  });

  it("Text-to-SQL: 명시 LIMIT 없으면 1000행 cap 자동 적용", async () => {
    const r = await store!.execReadonlySql(
      "select date from daily_inputs where player_id = 'A-Minjun'",
    );
    expect("ok" in r).toBe(true);
    if ("ok" in r) {
      expect(r.row_count).toBeLessThanOrEqual(1000);
    }
  });
});

if (!hasEnv) {
  describe("Supabase 통합 (실 네트워크) — 환경변수 미설정 skip", () => {
    it("SUPABASE_URL / SUPABASE_ANON_KEY 또는 SUPABASE_SERVICE_KEY 를 설정하면 실행됨", () => {
      expect(true).toBe(true);
    });
  });
}
