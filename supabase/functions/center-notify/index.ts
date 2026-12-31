// Strive Monitor 센터용: 회원이 운동을 요청하면 코치 휴대폰에 알린다 (센터용 프로젝트 sh-center 에만 배포한다)
//
//   DB 가 부름 (x-cron-secret)  { request_id }  → 그 센터 코치의 등록된 기기로 알림
//   코치 화면 (로그인)          { action: "key" }  → 알림 등록에 쓰는 공개 열쇠
//                               { action: "test" } → 내 기기에 시험 알림
//
// 알림에는 회원 이름만 넣고, 적은 내용과 건강 정보는 넣지 않는다(잠금 화면에 보인다). 로그에 회원과 기기 주소를 남기지 않는다.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.46.1";
import { isServerCaller } from "../_shared/cron-auth.ts";
import { newVapid, send, type Sub, type Vapid } from "./webpush.ts";

const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, apikey, content-type", "access-control-allow-methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const fail = (status: number, message: string) => reply({ ok: false, message }, status);

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return fail(405, "잘못된 요청입니다.");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, db: any = createClient(Deno.env.get("SUPABASE_URL")!, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const body = await req.json().catch(() => ({}));

  async function vapid(): Promise<Vapid> {
    const read = async () => (await db.from("push_vapid").select("public_key, private_jwk").maybeSingle()).data as Vapid | null;
    const have = await read(); if (have) return have;
    await db.from("push_vapid").upsert({ id: true, ...(await newVapid()) }, { onConflict: "id", ignoreDuplicates: true }); // 동시에 두 번 만들어도 먼저 것 하나만 남는다
    const made = await read(); if (!made) throw new Error("vapid"); return made;
  }
  async function toAll(list: Sub[], message: unknown) {
    const v = await vapid(), r = await Promise.all(list.map((s) => send(s, message, v))), gone = list.filter((_, i) => r[i] === "gone").map((s) => s.endpoint);
    if (gone.length) await db.from("coach_push_subscriptions").delete().in("endpoint", gone);
    return r.filter((x) => x === "ok").length;
  }

  try {
    if (await isServerCaller(req, db, service)) {
      const { data, error } = await db.rpc("center_notify_targets", { p_request: body.request_id });
      if (error) throw new Error("targets");
      if (!data) return reply({ ok: true, sent: 0 });
      return reply({ ok: true, sent: await toAll(data.to, { title: "운동 요청", body: `${data.name ?? "회원"} 님이 운동을 요청했습니다.`, player: data.player_id, tag: `request-${data.player_id}` }) });
    }
    const { data: who } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
    if (!who?.user) return fail(401, "로그인이 만료됐습니다. 다시 로그인해 주세요.");
    const { count } = await db.from("team_members").select("*", { count: "exact", head: true }).eq("user_id", who.user.id).eq("role", "coach");
    if (!count) return fail(403, "코치만 알림을 받을 수 있습니다.");
    if (body.action === "key") return reply({ ok: true, key: (await vapid()).public_key });
    if (body.action === "test") {
      const { data } = await db.from("coach_push_subscriptions").select("endpoint, p256dh, auth").eq("user_id", who.user.id);
      const sent = await toAll(data ?? [], { title: "SH 센터", body: "알림이 잘 옵니다. 회원이 운동을 요청하면 이렇게 알려 드립니다.", tag: "test" });
      return sent ? reply({ ok: true, sent }) : fail(502, "알림을 보내지 못했습니다. 알림을 껐다가 다시 켜 주세요.");
    }
    return fail(400, "잘못된 요청입니다.");
  } catch (e) { console.error("notify", (e as Error).message); return fail(500, "알림을 처리하지 못했습니다. 잠시 뒤 다시 해 주세요."); }
});
