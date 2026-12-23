import { expect, test } from "bun:test";
import { passwordProblem, temporaryPassword } from "../account-password/password.ts";

test("새 비밀번호 규칙", () => {
  expect(passwordProblem("abcd123")).toContain("8자");
  expect(passwordProblem(null)).toContain("8자");
  expect(passwordProblem("aaaaaaaa")).toContain("반복");
  expect(passwordProblem(" abcd1234")).toContain("빈칸");
  expect(passwordProblem("a".repeat(40) + "b".repeat(40))).toContain("72자");
  expect(passwordProblem("same-pass1", "same-pass1")).toContain("다른");
  expect(passwordProblem("축구선수비밀번호1")).toBeNull();
  expect(passwordProblem("abcd1234", "old-pass1")).toBeNull();
});
test("임시 비밀번호는 매번 다르고 규칙을 통과한다", () => {
  const all = Array.from({ length: 500 }, temporaryPassword);
  expect(new Set(all).size).toBe(500);
  for (const p of all) expect(p).toMatch(/^[a-hjkmnp-z2-9]{5}-[a-hjkmnp-z2-9]{5}$/);
  expect(passwordProblem(all[0])).toBeNull();
});
