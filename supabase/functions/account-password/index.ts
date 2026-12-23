// Strive Monitor — account-password Edge Function
//
//   POST { "action": "change", "current_password": "...", "new_password": "..." }
//     본인 비밀번호 변경. 임시 비밀번호로 로그인한 상태면 current_password 없이 바꾼다. 다른 기기는 로그아웃된다.
//   POST { "action": "reset_player", "player_id": "..." }
//     코치가 자기 팀 선수에게 임시 비밀번호 발급. 권한 확인과 기록은 begin_player_password_reset (password-reset.sql).
//     선수는 임시 비밀번호로 로그인한 뒤 새 비밀번호를 정해야 한다 (app_metadata.must_change_password).
//
// 비밀번호는 로그·DB 에 남기지 않는다. 임시 비밀번호는 응답으로 한 번만 돌려준다.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.46.1";
import { passwordProblem, temporaryPassword } from "./password.ts";

function cors(req: Request): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": req.headers.get("origin") ?? "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey",
    Vary: "Origin",
  };
}

Deno.serve(async (req: Request): Promise<Response> => {
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors(req) },
    });
  const fail = (error: string, message: string, status = 400) => reply({ ok: false, error, message }, status);

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return fail("method_not_allowed", "잘못된 요청입니다.", 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return fail("missing_env", "서버 설정 오류입니다.", 500);

  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(url, service, options);
  const { data: who } = await admin.auth.getUser(jwt);
  const me = who?.user;
  if (!me) return fail("not_logged_in", "로그인이 만료됐습니다. 다시 로그인해 주세요.", 401);

  // 비밀번호가 맞는지 확인하고, 확인하느라 생긴 로그인을 정리한다
  const signIn = async (email: string, password: string, scope: "local" | "global"): Promise<"ok" | "wrong" | "error"> => {
    const { data, error } = await createClient(url, anon, options).auth.signInWithPassword({ email, password });
    if (error || !data.session) return error?.status === 400 ? "wrong" : "error";
    await admin.auth.admin.signOut(data.session.access_token, scope);
    return "ok";
  };

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;

  if (body?.action === "change") {
    const temporary = me.app_metadata?.must_change_password === true;
    const current = typeof body.current_password === "string" ? body.current_password : "";
    if (!temporary) {
      if (!current) return fail("current_required", "현재 비밀번호를 입력해 주세요.");
      const checked = await signIn(me.email ?? "", current, "local");
      if (checked === "wrong") return fail("wrong_password", "현재 비밀번호가 맞지 않습니다.");
      if (checked === "error") return fail("try_later", "잠시 뒤 다시 시도해 주세요.", 503);
    }
    const problem = passwordProblem(body.new_password, current);
    if (problem) return fail("weak_password", problem);
    // 임시 비밀번호를 그대로 다시 정하지 못하게 한다
    if (temporary && await signIn(me.email ?? "", body.new_password as string, "local") === "ok") {
      return fail("weak_password", "임시 비밀번호와 다른 비밀번호를 입력해 주세요.");
    }

    const { error } = await admin.auth.admin.updateUserById(me.id, {
      password: body.new_password as string,
      app_metadata: { must_change_password: false },
    });
    if (error) {
      console.error("change failed", error.status, error.code);
      return error.code === "weak_password"
        ? fail("weak_password", "너무 쉬운 비밀번호입니다. 다른 비밀번호를 입력해 주세요.")
        : fail("update_failed", "비밀번호를 바꾸지 못했습니다. 다시 시도해 주세요.", 500);
    }
    await admin.auth.admin.signOut(jwt, "others");
    return reply({ ok: true });
  }

  if (body?.action === "reset_player") {
    if (typeof body.player_id !== "string") return fail("invalid", "선수를 선택해 주세요.");
    const asMe = createClient(url, anon, { ...options, global: { headers: { Authorization: `Bearer ${jwt}` } } });
    const { data: gate, error: gateError } = await asMe.rpc("begin_player_password_reset", { p_player_id: body.player_id });
    if (gateError) return fail("server", "권한을 확인하지 못했습니다. 다시 시도해 주세요.", 500);
    if (!gate?.ok) return fail(gate?.error ?? "not_allowed", gate?.message ?? "초기화할 수 없습니다.", 403);

    const password = temporaryPassword();
    const { data: updated, error } = await admin.auth.admin.updateUserById(gate.user_id, {
      password,
      app_metadata: { must_change_password: true },
    });
    if (error) {
      console.error("reset failed", error.status, error.code);
      return fail("update_failed", "비밀번호를 초기화하지 못했습니다. 다시 시도해 주세요.", 500);
    }
    const email = updated.user?.email ?? "";
    await signIn(email, password, "global"); // 이 선수로 로그인돼 있던 기기를 모두 로그아웃
    return reply({ ok: true, email, temporary_password: password });
  }

  return fail("invalid", "잘못된 요청입니다.");
});
