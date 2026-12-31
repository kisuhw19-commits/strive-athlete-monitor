// 웹 알림 보내기: 내용 암호화(RFC 8291 aes128gcm)와 서명(RFC 8292 VAPID). 외부 라이브러리를 쓰지 않는다.
// 시험: bun test supabase/functions/tests/center-notify.test.ts (표준 문서의 예시 값과 비교)
export type Sub = { endpoint: string; p256dh: string; auth: string };
export type Vapid = { public_key: string; private_jwk: JsonWebKey };
type Bytes = Uint8Array<ArrayBuffer>;
const enc = (s: string) => new TextEncoder().encode(s) as Bytes;
export const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const un64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)) as Bytes;
const join = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o as Bytes; };
const EC = { name: "ECDH", namedCurve: "P-256" };
async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, len: number) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8)) as Bytes;
}
/** fixed 는 시험에서만 쓴다 */
export async function encrypt(text: string, sub: Pick<Sub, "p256dh" | "auth">, fixed?: { keys: CryptoKeyPair; salt: Bytes }): Promise<Bytes> {
  const keys = fixed?.keys ?? await crypto.subtle.generateKey(EC, true, ["deriveBits"]) as CryptoKeyPair, salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16)) as Bytes;
  const mine = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)) as Bytes, theirs = un64(sub.p256dh);
  const peer = await crypto.subtle.importKey("raw", theirs, EC, false, []), shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, keys.privateKey, 256)) as Bytes;
  const ikm = await hkdf(un64(sub.auth), shared, join(enc("WebPush: info\0"), theirs, mine), 32);
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, enc("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]), iv = await hkdf(salt, ikm, enc("Content-Encoding: nonce\0"), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, join(enc(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, mine.length]), mine, body);
}
export async function newVapid(): Promise<Vapid> {
  const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  return { public_key: b64(await crypto.subtle.exportKey("raw", k.publicKey)), private_jwk: await crypto.subtle.exportKey("jwk", k.privateKey) };
}
export async function vapidHeader(endpoint: string, v: Vapid, now = Date.now()): Promise<string> {
  const part = (o: unknown) => b64(enc(JSON.stringify(o)));
  const head = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: "https://kisuhw19-commits.github.io/strive-athlete-monitor/center/" })}`;
  const key = await crypto.subtle.importKey("jwk", { ...v.private_jwk, key_ops: ["sign"] }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return `vapid t=${head}.${b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc(head)))}, k=${v.public_key}`;
}
// 정해진 알림 서버로만 보낸다 (06-requests.sql 의 확인과 같다)
const HOST = /^([a-z0-9-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
export const okEndpoint = (s: string) => { try { const u = new URL(s); return u.protocol === "https:" && !u.username && !u.port && HOST.test(u.hostname); } catch { return false; } };
/** gone: 휴대폰에서 알림을 껐거나 앱을 지운 등록. 지워야 한다 */
export async function send(sub: Sub, message: unknown, v: Vapid): Promise<"ok" | "gone" | "failed"> {
  if (!okEndpoint(sub.endpoint)) return "gone";
  try {
    const r = await fetch(sub.endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000), headers: { authorization: await vapidHeader(sub.endpoint, v), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "86400", urgency: "high" }, body: await encrypt(JSON.stringify(message), sub) });
    await r.body?.cancel();
    if (!r.ok) console.error("push", r.status);
    return r.ok ? "ok" : r.status === 404 || r.status === 410 ? "gone" : "failed";
  } catch (e) { console.error("push", (e as Error).name); return "failed"; }
}
