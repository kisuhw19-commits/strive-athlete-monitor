import { expect, test } from "bun:test";
import { isAdminCaller } from "../_shared/admin-auth.ts";

const ADMIN = "admin@example.test";
const req = (token?: string) =>
  new Request("https://x.test", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} });

// 인증 서버 흉내: 알고 있는 토큰만 사용자 정보를 돌려준다
const users: Record<string, unknown> = {
  admin: { email: "Admin@Example.test", email_confirmed_at: "2026-01-01" },
  coach: { email: "coach@example.test", email_confirmed_at: "2026-01-01" },
  unconfirmed: { email: ADMIN, email_confirmed_at: null },
};
const server = {
  url: "https://auth.test",
  anonKey: "anon",
  fetch: async (_url: string, init: RequestInit) => {
    const token = new Headers(init.headers).get("authorization")!.replace("Bearer ", "");
    return users[token] ? Response.json(users[token]) : new Response("{}", { status: 401 });
  },
};

test("인증 서버가 확인한 관리자만 통과한다", async () => {
  expect(await isAdminCaller(req("admin"), ADMIN, server)).toBe(true);
  expect(await isAdminCaller(req("coach"), ADMIN, server)).toBe(false);
  expect(await isAdminCaller(req("unconfirmed"), ADMIN, server)).toBe(false);
});

test("관리자 이메일만 적어 꾸민 토큰은 막는다", async () => {
  const fake = [{ alg: "none" }, { email: ADMIN }].map((x) => btoa(JSON.stringify(x))).join(".") + ".x";
  expect(await isAdminCaller(req(fake), ADMIN, server)).toBe(false);
  expect(await isAdminCaller(req(), ADMIN, server)).toBe(false);
});

test("인증 서버에 물어볼 수 없으면 막는다", async () => {
  const down = { ...server, fetch: async () => { throw new Error("down"); } };
  expect(await isAdminCaller(req("admin"), ADMIN, down)).toBe(false);
  expect(await isAdminCaller(req("admin"), ADMIN, { ...server, url: "" })).toBe(false);
});
