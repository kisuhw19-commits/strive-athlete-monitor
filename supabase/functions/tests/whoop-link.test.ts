import { expect, test } from "bun:test";
import { isLinkState } from "../whoop-oauth-callback/state.ts";

test("일회용 번호와 로그인 값(JWT)을 구분한다", () => {
  expect(isLinkState("0123456789abcdef".repeat(4))).toBe(true);
  expect(isLinkState("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln")).toBe(false);
  expect(isLinkState("a".repeat(63))).toBe(false);
  expect(isLinkState("A".repeat(64))).toBe(false);
});
