// 안드로이드 화면 알림 (FCM HTTP v1). send-push 가 쓴다.
// morning-sync-push 에는 같은 인증 코드가 따로 있다. 그 함수를 고칠 때 이 파일로 합친다.

const b64url = (input: ArrayBuffer | string): string => {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join("")).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
};

export interface FcmResult { ok: boolean; status?: number; reason?: string }
export type FcmSend = (token: string, title: string, body: string, data?: Record<string, string>) => Promise<FcmResult>;

/** 서비스 계정으로 한 번 로그인하고, 휴대폰 하나에 보내는 함수를 돌려준다. 실패해도 던지지 않는다 */
export async function fcmSender(serviceAccountJson: string | undefined): Promise<FcmSend> {
  const never = (reason: string): FcmSend => () => Promise.resolve({ ok: false, reason });
  if (!serviceAccountJson) return never("missing_fcm_env");
  let access: string, project: string;
  try {
    const sa = JSON.parse(serviceAccountJson);
    project = sa.project_id;
    const uri = sa.token_uri ?? "https://oauth2.googleapis.com/token", now = Math.floor(Date.now() / 1000);
    const pem = atob(sa.private_key.replace(/-----[A-Z ]+-----|\s+/g, ""));
    const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(pem, (c) => c.charCodeAt(0)), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    const head = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({
      iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: uri, iat: now, exp: now + 3600 }))}`;
    const jwt = `${head}.${b64url(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(head)))}`;
    const r = await fetch(uri, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
    });
    if (!r.ok) return never(`fcm_login ${r.status}`);
    access = (await r.json()).access_token;
  } catch {
    return never("fcm_login");
  }
  return async (token, title, body, data = { kind: "coach_message" }) => {
    try {
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, {
        method: "POST", headers: { authorization: `Bearer ${access}`, "content-type": "application/json" },
        body: JSON.stringify({ message: { token, notification: { title, body }, data, android: { priority: "HIGH" } } }),
      });
      return r.ok ? { ok: true, status: r.status } : { ok: false, status: r.status, reason: `fcm ${r.status}` };
    } catch {
      return { ok: false, reason: "fcm_network" };
    }
  };
}
