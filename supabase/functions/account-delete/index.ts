// Strive Monitor — account-delete Edge Function
//
//   POST { "password": "..." }  (Authorization: Bearer <로그인 토큰>)
//     로그인한 본인의 계정과 모든 기록을 지운다. 되돌릴 수 없다. 선수 번호는 받지 않는다.
//
// 지우는 순서는 steps.ts, 지우는 표는 supabase/account-delete.sql. 비밀번호·선수 번호·이름은 로그에 남기지 않는다.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.46.1";
import { type Answer, deleteAccount, type Plan, type WhoopToken } from "./steps.ts";

const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey",
};

async function revokeWhoop(t: WhoopToken): Promise<boolean> {
  let access = t.access_token;
  if (new Date(t.token_expires_at).getTime() - Date.now() < 60_000) {
    const r = await fetch("https://api.prod.whoop.com/oauth/oauth2/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token", refresh_token: t.refresh_token, scope: "offline",
        client_id: Deno.env.get("WHOOP_CLIENT_ID") ?? "", client_secret: Deno.env.get("WHOOP_CLIENT_SECRET") ?? "",
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return false;
    access = (await r.json()).access_token;
  }
  const r = await fetch("https://api.prod.whoop.com/developer/v2/user/access", {
    method: "DELETE", headers: { authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(8000),
  });
  return r.ok;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const reply = (body: Answer, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...HEADERS } });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
  if (req.method !== "POST") return reply({ ok: false, error: "method_not_allowed", message: "잘못된 요청입니다." }, 405);

  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY"), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return reply({ ok: false, error: "missing_env", message: "서버 설정 오류입니다." }, 500);

  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(url, service, options);
  const { data: who } = await admin.auth.getUser(jwt);
  const me = who?.user;
  if (!me?.email) return reply({ ok: false, error: "not_logged_in", message: "로그인이 만료됐습니다. 다시 로그인해 주세요." }, 401);

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const call = async <T>(name: string): Promise<T | null> => {
    const { data, error } = await admin.rpc(name, { p_user: me.id });
    if (error) console.error(name, error.code);
    return error ? null : data as T;
  };

  const { status, body: answer } = await deleteAccount(body?.password, {
    checkPassword: async (password) => {
      const { data, error } = await createClient(url, anon, options).auth.signInWithPassword({ email: me.email!, password });
      if (error || !data.session) return error?.status === 400 ? "wrong" : "error";
      await admin.auth.admin.signOut(data.session.access_token, "local");   // 확인하느라 생긴 로그인 정리
      return data.user?.id === me.id ? "ok" : "wrong";
    },
    plan: () => call<Plan>("account_delete_plan"),
    removeFiles: async (bucket, paths) => !(await admin.storage.from(bucket).remove(paths)).error,
    deleteRecords: () => call<Answer>("delete_player_account"),
    revokeWhoop,
    log: (text) => console.error("account-delete:", text),
  });
  return reply(answer, status);
});
