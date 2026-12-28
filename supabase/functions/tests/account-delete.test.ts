import { expect, test } from "bun:test";
import { deleteAccount, type Deps, type Plan } from "../account-delete/steps.ts";

const token = { access_token: "a", refresh_token: "r", token_expires_at: "2026-01-01T00:00:00Z" };
const files = Array.from({ length: 150 }, (_, i) => ({ bucket: "gps-screenshots", path: `p/${i}.jpg` }));
function run(over: Partial<Deps> = {}, plan: Plan | null = { ok: true, files, whoop: [token] }, password: unknown = "right") {
  const did: string[] = [], logs: string[] = [];
  const note = <A extends unknown[], R>(name: string, f: (...a: A) => R) => (...a: A) => { did.push(name); return f(...a); };
  const d: Deps = {
    checkPassword: async (p) => p === "right" ? "ok" : "wrong", plan: async () => plan, removeFiles: async () => true,
    deleteRecords: async () => ({ ok: true }), revokeWhoop: async () => true, log: () => {}, ...over,
  };
  const deps: Deps = {
    checkPassword: note("password", d.checkPassword), plan: note("plan", d.plan), removeFiles: note("files", d.removeFiles),
    deleteRecords: note("records", d.deleteRecords), revokeWhoop: note("whoop", d.revokeWhoop), log: (t) => { logs.push(t); },
  };
  return deleteAccount(password, deps).then((r) => ({ ...r, did, logs }));
}

test("비밀번호 → 파일 → 기록 → WHOOP 순서로 지운다", async () => {
  const r = await run();
  expect(r.body).toEqual({ ok: true });
  expect(r.did).toEqual(["password", "plan", "files", "files", "records", "whoop"]);
});
test("비밀번호가 없거나 틀리면 아무것도 하지 않는다", async () => {
  for (const p of ["", null, 1]) expect((await run({}, undefined, p)).did).toEqual([]);
  const r = await run({}, undefined, "bad");
  expect([r.body.error, r.did]).toEqual(["wrong_password", ["password"]]);
  expect((await run({ checkPassword: async () => "error" })).did).toEqual(["password"]);
});
test("스태프 계정은 안내만 하고 멈춘다", async () => {
  const r = await run({}, { ok: false, error: "staff_account", message: "관리자에게" });
  expect([r.status, r.body.message, r.did]).toEqual([403, "관리자에게", ["password", "plan"]]);
});
test("파일이나 기록에서 실패하면 멈추고 다시 시도하게 한다", async () => {
  const f = await run({ removeFiles: async () => false });
  expect([f.body.ok, f.did]).toEqual([false, ["password", "plan", "files"]]);
  const d = await run({ deleteRecords: async () => null });
  expect([d.body.ok, d.did.includes("whoop"), d.body.message!.includes("그대로")]).toEqual([false, false, true]);
  expect((await run({}, null)).did).toEqual(["password", "plan"]);
});
test("WHOOP 해제가 안 돼도 삭제는 끝난 것으로 답한다", async () => {
  for (const revokeWhoop of [async () => false, async () => { throw new Error("x"); }]) {
    const r = await run({ revokeWhoop });
    expect([r.body.ok, r.logs]).toEqual([true, ["whoop revoke failed"]]);
  }
});
