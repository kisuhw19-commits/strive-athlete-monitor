// Strive Monitor: 운동 요청과 운동 도착 알림 (2027-01-01, 성환). 구단용과 센터용 프로젝트에 똑같이 배포한다.
//
//   DB 가 부름 (x-cron-secret, supabase/workout-requests.sql)
//     { request_id }  선수가 운동을 요청함 → 그 팀 코치가 알림을 켠 기기로
//     { player_id }   코치가 운동을 보냄   → 그 선수의 휴대폰으로 (iPhone, 안드로이드)
//     { player_id, kind: "training", date }  코치가 GPS 를 올림 (supabase/training-data.sql) → 그 선수의 휴대폰으로
//   코치 화면이 부름 (로그인)
//     { action: "key" }  → 알림 등록에 쓰는 공개 열쇠
//     { action: "test" } → 내 기기에 시험 알림
//
// 알림에는 선수 이름만 넣고, 요청 글·운동 내용·건강 정보는 넣지 않는다(잠금 화면에 보인다). 로그에 선수와 기기 주소를 남기지 않는다.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.46.1";
import { isServerCaller } from "../_shared/cron-auth.ts";
import { apnsSender } from "../_shared/apns.ts";
import { fcmSender } from "../_shared/fcm.ts";
import { newVapid, send, type Sub, type Vapid } from "./webpush.ts";

const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, apikey, content-type", "access-control-allow-methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const SENT = ["운동이 도착했어요", "코치가 보낸 운동을 앱에서 확인해 주세요."];
const TRAINING = ["SH PERFORMANCE LAB", "훈련 데이터가 업로드 되었습니다"]; // 숫자와 이름은 넣지 않는다 (2027-01-02, 성환)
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

  async function toPlayer(player: string, kind?: string, date?: string) {
    const training = kind === "training" && /^\d{4}-\d{2}-\d{2}$/.test(date ?? ""), [title, text] = training ? TRAINING : SENT;
    const { data, error } = await db.rpc("workout_player_devices", { p_player: player }); if (error) throw new Error("devices");
    const list = data as { type: string; token: string; bundle: string | null }[]; if (!list.length) return 0;
    const env = (k: string) => Deno.env.get(k), [ios, android] = await Promise.all([apnsSender(env), fcmSender(env("FCM_SERVICE_ACCOUNT_JSON"))]);
    const r = await Promise.all(list.map((d) => d.type === "android" ? android(d.token, title, text, training ? { kind: "training", date: date! } : undefined) : ios(d.token, d.bundle, title, text, training ? { type: "training", date: date! } : undefined)));
    const why = [...new Set(r.filter((x) => !x.ok).map((x) => x.reason))]; if (why.length) console.warn("workout-push", why.join(", ")); // 까닭만 남긴다
    return r.filter((x) => x.ok).length;
  }

  try {
    if (await isServerCaller(req, db, service)) {
      if (body.player_id) return reply({ ok: true, sent: await toPlayer(body.player_id, body.kind, body.date) });
      const { data, error } = await db.rpc("workout_request_targets", { p_request: body.request_id });
      if (error) throw new Error("targets");
      if (!data) return reply({ ok: true, sent: 0 });
      return reply({ ok: true, sent: await toAll(data.to, { title: "운동 요청", body: `${data.name ?? "선수"} 님이 운동을 요청했습니다.`, player: data.player_id, team: data.team_id, tag: `request-${data.player_id}` }) });
    }
    const { data: who } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
    if (!who?.user) return fail(401, "로그인이 만료됐습니다. 다시 로그인해 주세요.");
    const { count } = await db.from("team_members").select("*", { count: "exact", head: true }).eq("user_id", who.user.id).eq("role", "coach");
    if (!count) return fail(403, "코치만 알림을 받을 수 있습니다.");
    if (body.action === "key") return reply({ ok: true, key: (await vapid()).public_key });
    if (body.action === "test") {
      const { data } = await db.from("coach_push_subscriptions").select("endpoint, p256dh, auth").eq("user_id", who.user.id);
      const sent = await toAll(data ?? [], { title: "운동 요청 알림", body: "알림이 잘 옵니다. 앱에서 운동을 요청하면 이렇게 알려 드립니다.", tag: "test" });
      return sent ? reply({ ok: true, sent }) : fail(502, "알림을 보내지 못했습니다. 알림을 껐다가 다시 켜 주세요.");
    }
    return fail(400, "잘못된 요청입니다.");
  } catch (e) { console.error("workout-push", (e as Error).message); return fail(500, "알림을 처리하지 못했습니다. 잠시 뒤 다시 해 주세요."); }
});
