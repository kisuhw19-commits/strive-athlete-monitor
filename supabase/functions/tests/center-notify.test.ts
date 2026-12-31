// 실행: bun test supabase/functions/tests/center-notify.test.ts
import { describe, expect, it } from "bun:test";
import { b64, encrypt, newVapid, okEndpoint, un64, vapidHeader } from "../center-notify/webpush.ts";

describe("코치 휴대폰 알림", () => {
  it("암호화가 표준 문서(RFC 8291 부록 A)의 예시와 똑같다", async () => {
    // 표준 문서에 공개된 시험용 열쇠다. 실제로 쓰는 값이 아니다
    const pub = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8", raw = un64(pub), d = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
    const jwk = { kty: "EC", crv: "P-256", d, x: b64(raw.slice(1, 33)), y: b64(raw.slice(33)), ext: true }, EC = { name: "ECDH", namedCurve: "P-256" };
    const keys = { privateKey: await crypto.subtle.importKey("jwk", jwk, EC, true, ["deriveBits"]), publicKey: await crypto.subtle.importKey("raw", raw, EC, true, []) } as CryptoKeyPair;
    const out = await encrypt("When I grow up, I want to be a watermelon", { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" }, { keys, salt: un64("DGv6ra1nlYgDCS1FRnbzlw") });
    expect(b64(out)).toBe("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
  });
  it("서명은 공개 열쇠로 확인되고, 받는 서버와 12시간 기한이 들어간다", async () => {
    const v = await newVapid(), h = await vapidHeader("https://web.push.apple.com/abc", v, 1_800_000_000_000), [, a, b, s, k] = h.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/)!;
    expect(k).toBe(v.public_key); expect(JSON.parse(new TextDecoder().decode(un64(b)))).toMatchObject({ aud: "https://web.push.apple.com", exp: 1_800_000_000 + 43200 });
    const key = await crypto.subtle.importKey("raw", un64(k), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, un64(s), new TextEncoder().encode(`${a}.${b}`))).toBe(true);
  });
  it("정해진 알림 서버로만 보낸다", () => {
    for (const x of ["https://web.push.apple.com/a", "https://fcm.googleapis.com/fcm/send/a", "https://updates.push.services.mozilla.com/a", "https://wns2-x.notify.windows.com/w/a"]) expect(okEndpoint(x)).toBe(true);
    for (const x of ["http://web.push.apple.com/a", "https://evil.example/a", "https://web.push.apple.com.evil.example/a", "https://a@web.push.apple.com/", "https://127.0.0.1/", "https://evilpush.apple.com.x/", "x"]) expect(okEndpoint(x)).toBe(false);
  });
  it("알림에 회원이 적은 내용을 넣지 않고, 기록에 회원을 남기지 않는다", async () => {
    const s = await Bun.file(`${import.meta.dir}/../center-notify/index.ts`).text(); expect(s).not.toMatch(/data\.body|console\.\w+\([^)]*(name|endpoint|player)/);
  });
});
