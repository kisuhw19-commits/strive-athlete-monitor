import { expect, test } from "bun:test";
import { isServerCaller, requestedPlayers } from "../_shared/cron-auth.ts";

const supa = { rpc: async (_f: string, a: Record<string, unknown>) => ({ data: a.p_secret === "good", error: null }) };
const req = (headers: Record<string, string>) => new Request("https://x.test", { method: "POST", headers });

test("service_role 키와 예약 비밀값만 통과한다", async () => {
  expect(await isServerCaller(req({ authorization: "Bearer svc" }), supa, "svc")).toBe(true);
  expect(await isServerCaller(req({ "x-cron-secret": "good" }), supa, "svc")).toBe(true);
});
test("공개 키·틀린 값·빈 값은 막는다", async () => {
  expect(await isServerCaller(req({ authorization: "Bearer anon" }), supa, "svc")).toBe(false);
  expect(await isServerCaller(req({ "x-cron-secret": "bad" }), supa, "svc")).toBe(false);
  expect(await isServerCaller(req({}), supa, "")).toBe(false);
  const broken = { rpc: async () => ({ data: true, error: { message: "x" } }) };
  expect(await isServerCaller(req({ "x-cron-secret": "good" }), broken, "svc")).toBe(false);
});
test("빈 명단은 전체로 바뀌지 않는다", () => {
  expect(requestedPlayers({ player_ids: ["a", 1] })).toEqual(["a"]);
  expect(requestedPlayers({ player_ids: [] })).toEqual([]);
  expect(requestedPlayers({})).toBeNull();
});
