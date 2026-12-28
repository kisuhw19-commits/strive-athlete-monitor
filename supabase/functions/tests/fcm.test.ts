import { afterEach, expect, test } from "bun:test";
import { fcmSender } from "../_shared/fcm.ts";

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });
async function account(): Promise<string> {
  const k = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const der = Buffer.from(await crypto.subtle.exportKey("pkcs8", k.privateKey)).toString("base64").replace(/(.{64})/g, "$1\n");
  return JSON.stringify({ project_id: "demo", client_email: "x@demo", private_key: `-----BEGIN PRIVATE KEY-----\n${der}\n-----END PRIVATE KEY-----\n` });
}

test("한 번 로그인하고 휴대폰마다 화면 알림을 보낸다", async () => {
  const calls: { url: string; body: string }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), body: String(init.body) });
    return String(url).includes("oauth2") ? Response.json({ access_token: "tok" }) : new Response("{}", { status: String(init.body).includes("dead") ? 404 : 200 });
  }) as typeof fetch;
  const send = await fcmSender(await account());
  expect(await send("phone1", "제목", "내용")).toEqual({ ok: true, status: 200 });
  expect(await send("dead", "제목", "내용")).toEqual({ ok: false, status: 404, reason: "fcm 404" });
  expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/token", "/v1/projects/demo/messages:send", "/v1/projects/demo/messages:send"]);
  expect(JSON.parse(calls[1].body).message.notification).toEqual({ title: "제목", body: "내용" });
});
test("설정이 없거나 틀리면 이유만 돌려주고 멈추지 않는다", async () => {
  expect((await (await fcmSender(undefined))("t", "a", "b")).reason).toBe("missing_fcm_env");
  expect((await (await fcmSender("{"))("t", "a", "b")).reason).toBe("fcm_login");
  globalThis.fetch = (async () => new Response("", { status: 401 })) as unknown as typeof fetch;
  expect((await (await fcmSender(await account()))("t", "a", "b")).reason).toBe("fcm_login 401");
});
