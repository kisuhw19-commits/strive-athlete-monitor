// Strive Monitor — run-daily-analysis Edge Function
//
// 기록이 바뀐 선수의 어제·오늘 분석(daily_reports)을 다시 계산한다. 선수 입력 원본은 바꾸지 않는다.
// DB 예약(analysis-schedule.sql)이 5분마다 바뀐 선수를 골라 호출한다.
//
// 호출:
//   POST /functions/v1/run-daily-analysis
//   x-cron-secret: <DB 예약 비밀값>  또는  Authorization: Bearer <service_role_key>
//   body: { "day": "2026-12-24", "items": [{ "player_id": "...", "hash": "..." }] }
//
// 응답에는 선수 ID 와 기록 내용을 넣지 않는다. 합계와 오류 종류만.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.46.1";
import { isServerCaller } from "../_shared/cron-auth.ts";
// @ts-ignore 자동 생성 파일이라 타입이 없다
import { shiftDate, SupabasePlayerDataStore, TeamPipelineRunner } from "./analysis.bundle.js";

const PARALLEL = 5;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

// 요청 종류와 상태 코드만 남긴다. 나머지는 개인정보가 섞일 수 있다.
function safeError(message: string): string {
  const m = /^supabase (GET|POST|PATCH) (\/rest\/v1\/[a-z0-9_/]+) → (\d{3})/.exec(message);
  if (m) return `${m[1]} ${m[2]} ${m[3]}`;
  const f = /^(compute[A-Za-z]+|resolve[A-Za-z]+):/.exec(message);
  return f ? `${f[1]} 오류` : "기타 오류";
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ ok: false, error: "missing_supabase_env" }, 500);

  const supa = createClient(url, serviceKey, { auth: { persistSession: false } });
  if (!await isServerCaller(req, supa, serviceKey)) return json({ ok: false, error: "forbidden" }, 403);

  const body = await req.json().catch(() => ({}));
  const day = String(body?.day ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return json({ ok: false, error: "invalid_day" }, 400);
  const items = (Array.isArray(body?.items) ? body.items : [])
    .filter((x: any) => typeof x?.player_id === "string" && typeof x?.hash === "string") as { player_id: string; hash: string }[];

  const store = new SupabasePlayerDataStore({ url, anonKey: serviceKey, serviceKey });
  const errors = new Set<string>();
  let analyzed = 0, skipped = 0, failed = 0;

  const one = async (it: { player_id: string; hash: string }): Promise<void> => {
    // 선수 한 명만 돌리도록 명단만 바꾼 저장소
    const only = Object.create(store, { listPlayersInTeam: { value: async () => [it.player_id] } });
    const runner = new TeamPipelineRunner(only);
    // 오래된 날짜부터 — 오늘 분석이 어제 결과(HRV 지속일 등)를 참조한다
    for (const date of [shiftDate(day, -1), day]) {
      const s = await runner.runForDate(null, date);
      analyzed += s.succeeded;
      skipped += s.skipped;
      if (s.failed > 0) {
        for (const r of s.results) if (r.status === "failed") errors.add(safeError(r.error));
        failed++;
        return; // 끝났다고 표시하지 않으면 예약이 다시 시도한다
      }
    }
    const { error } = await supa.rpc("mark_analysis_done", { p_player_id: it.player_id, p_hash: it.hash });
    if (error) { failed++; errors.add("mark_analysis_done"); }
  };

  for (let i = 0; i < items.length; i += PARALLEL) {
    await Promise.all(items.slice(i, i + PARALLEL).map((it) =>
      one(it).catch((e) => { failed++; errors.add(safeError(e instanceof Error ? e.message : String(e))); })
    ));
  }
  return json({ ok: failed === 0, players: items.length, analyzed, skipped, failed, errors: [...errors] }, 200);
});
