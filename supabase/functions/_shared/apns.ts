// iPhone 화면 알림 (APNs). workout-push 가 쓴다.
// send-push 와 morning-sync-push 에는 같은 코드가 따로 있다. 그 함수를 고칠 때 이 파일로 합친다.
import type { FcmResult } from "./fcm.ts";

const b64url = (x: ArrayBuffer | string) => btoa(Array.from(typeof x === "string" ? new TextEncoder().encode(x) : new Uint8Array(x), (b) => String.fromCharCode(b)).join("")).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
export type ApnsSend = (token: string, bundle: string | null, title: string, body: string, data?: Record<string, string>) => Promise<FcmResult>;

/** 한 번 서명하고, 휴대폰 하나에 보내는 함수를 돌려준다. 실패해도 던지지 않는다 */
export async function apnsSender(env: (k: string) => string | undefined): Promise<ApnsSend> {
  const never = (reason: string): ApnsSend => () => Promise.resolve({ ok: false, reason });
  const team = env("APNS_TEAM_ID"), kid = env("APNS_KEY_ID"), p8 = env("APNS_P8_KEY"), host = env("APNS_HOST") ?? "api.push.apple.com";
  if (!team || !kid || !p8) return never("missing_apns_env");
  let jwt: string;
  try {
    const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(p8.replace(/-----[A-Z ]+-----|\\n|\s+/g, "")), (c) => c.charCodeAt(0)), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    const head = `${b64url(JSON.stringify({ alg: "ES256", kid, typ: "JWT" }))}.${b64url(JSON.stringify({ iss: team, iat: Math.floor(Date.now() / 1000) }))}`;
    jwt = `${head}.${b64url(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(head)))}`;
  } catch {
    return never("apns_key");
  }
  return async (token, bundle, title, body, data = { type: "workout" }) => {
    try {
      const r = await fetch(`https://${host}/3/device/${token}`, {
        method: "POST",
        headers: { authorization: `bearer ${jwt}`, "apns-topic": bundle ?? env("APNS_BUNDLE_ID") ?? "com.sitng13.StriveSync2026", "apns-push-type": "alert", "apns-priority": "10", "content-type": "application/json" },
        body: JSON.stringify({ aps: { alert: { title, body }, sound: "default" }, data }),
      });
      if (r.ok) { await r.body?.cancel(); return { ok: true, status: r.status }; }
      return { ok: false, status: r.status, reason: `apns ${(await r.json().catch(() => ({}))).reason ?? r.status}` };
    } catch {
      return { ok: false, reason: "apns_network" };
    }
  };
}
