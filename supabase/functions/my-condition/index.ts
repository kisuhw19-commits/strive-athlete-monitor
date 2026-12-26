// Strive Monitor — my-condition Edge Function (선수 본인 전용)
//
//   POST {}  → 오늘 컨디션 점수. 계산 기준은 score.ts (명세 §6.2.2)
//     { ok: true, state: "no_answer" | "pain" | "collecting" | "score", ..., sessions: 오늘 넣은 RPE }
//
// 읽기만 한다. 로그인한 계정에 연결된 선수 한 명의 기록만 읽으며, 요청으로 다른 선수를 고를 수 없다.
// 통증 부위, 부상 이름, 코치 화면 등급은 돌려주지 않는다. 로그에 선수를 남기지 않는다.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.46.1";
import { conditionScore, type Row, todaySessions } from "./score.ts";

const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

Deno.serve(async (req: Request): Promise<Response> => {
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  const fail = (error: string, message: string, status: number) => reply({ ok: false, error, message }, status);
  if (req.method !== "POST") return fail("method_not_allowed", "잘못된 요청입니다.", 405);

  const url = Deno.env.get("SUPABASE_URL"), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return fail("missing_env", "서버 설정 오류입니다.", 500);
  const db = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: who } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
  if (!who?.user) return fail("not_logged_in", "로그인이 만료됐습니다. 다시 로그인해 주세요.", 401);

  // 이 계정의 선수. 승인 전이면 보여주지 않는다
  const { data: me, error: e1 } = await db.from("team_members")
    .select("player_id, players!inner(pending_approval, player_configs(config))")
    .eq("user_id", who.user.id).eq("role", "player").not("player_id", "is", null).limit(1).maybeSingle();
  if (e1) { console.error("member", e1.code); return fail("server", "컨디션 점수를 불러오지 못했어요.", 500); }
  // deno-lint-ignore no-explicit-any
  const p = (Array.isArray((me as any)?.players) ? (me as any).players[0] : (me as any)?.players) as any;
  if (!me || p?.pending_approval === true) return fail("no_player", "선수 계정이 아니에요.", 403);
  const cfg = (Array.isArray(p.player_configs) ? p.player_configs[0] : p.player_configs)?.config ?? {};

  const now = new Date(), from = new Date(now.getTime() - 37 * 86400000).toISOString().slice(0, 10);
  const until = new Date(now.getTime() + 86400000).toISOString().slice(0, 10); // 현지 날짜가 앞서는 선수까지
  const [rows, med] = await Promise.all([
    db.from("daily_inputs").select(
      "date,injury:injury_reported,wellness:payload->wellness_self_report,whoop:payload->whoop,apple_health:payload->apple_health,"
        + "samsung_health:payload->samsung_health,garmin:payload->garmin,pain:payload->pain_areas,pain_detail:payload->pain_detail,sessions:payload->rpe_sessions",
    ).eq("player_id", me.player_id).gte("date", from).lte("date", until).order("date"),
    db.rpc("medical_state", { p_player_id: me.player_id, p_date: until }),
  ]);
  // 부상 상태를 못 읽으면 통증을 놓칠 수 있으므로 점수를 내지 않는다
  if (rows.error || med.error) {
    console.error("read", rows.error?.code, med.error?.code);
    return fail("server", "컨디션 점수를 불러오지 못했어요.", 500);
  }
  const list = rows.data as unknown as Row[];
  return reply({ ok: true, ...conditionScore(list, now, cfg.timezone, med.data ?? null), sessions: todaySessions(list, now, cfg.timezone) });
});
