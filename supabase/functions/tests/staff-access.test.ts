import { afterEach, expect, test } from "bun:test";
import { EdgeSupabaseStore } from "../_shared/store.ts";

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });
// get_my_role · current_user_is_coach_of · is_admin 응답 흉내
const access = (me: object, coachOf: string[], teamId?: string, admin = false) => {
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const fn = String(url).split("/rpc/")[1], body = JSON.parse(String(init.body));
    return Response.json(fn === "get_my_role" ? me : fn === "is_admin" ? admin : coachOf.includes(body._team_id));
  }) as typeof fetch;
  return new EdgeSupabaseStore({ url: "https://db.test", anonKey: "a", jwt: "j" }).getStaffAccess(teamId);
};

test("AI 질문: 선수와 코치는 되고 구단 관계자·의무 트레이너는 안 된다", async () => {
  expect(await access({ role: "player", player_id: "P" }, [])).toEqual({ allowed: true });
  expect(await access({ role: "coach" }, ["vt"], "vt")).toEqual({ allowed: true });
  expect(await access({ role: "coach" }, ["personal"], "personal_all")).toEqual({ allowed: true });
  for (const me of [{ role: "official" }, { role: "medical", player_id: null }, { ok: false }]) {
    expect(await access(me, [], "vt")).toEqual({ allowed: false });
    expect(await access(me, [])).toEqual({ allowed: false });
  }
  expect(await access({ ok: false }, [], undefined, true)).toEqual({ allowed: true }); // 관리자
});

test("다른 팀 코치라도 질문한 팀에서 구단 관계자면 안 된다", async () => {
  expect(await access({ role: "coach" }, ["other"], "vt")).toEqual({ allowed: false });
});
