// 실행: bun test ./frontend/tests/medical.test.ts
import { expect, test } from "bun:test";
import "../medical.js";
const M = (globalThis as any).StriveMedical;
const inj = (stage: string, o: object = {}) => ({ stage, rank: M.STAGES.findIndex((s: string[]) => s[0] === stage) + 1, occurred_on: "2030-01-01", ...o });
const P = (o: object = {}) => ({ pending: null, watch: null, injuries: [], ...o });
const pain = { reported_at: "2030-01-05T00:00:00+09:00" };

test("네 칸의 합은 선수 수와 같다", () => {
  const all = [P(), P({ watch: {} }), P({ pending: pain }), P({ injuries: [inj("treatment")] }), P({ injuries: [inj("field_rehab")], pending: pain }), P({ injuries: [inj("partial")] }), P({ injuries: [inj("full")] }), P({ injuries: [inj("full")], pending: pain })];
  const c = M.summary(all);
  expect(c).toEqual({ total: 8, fit: 3, partial: 1, rehab: 2, pending: 2, watch: 1, reports: 3 });
  expect(c.fit + c.partial + c.rehab + c.pending).toBe(c.total);
});
test("재활 중 다른 부위 신고는 단계로 세고 신고 목록에도 나온다", () => {
  const p = P({ injuries: [inj("indoor_rehab")], pending: pain });
  expect([M.bucket(p), M.lists([p]).pending.length, M.lists([p]).injured.length]).toEqual(["rehab", 1, 1]);
});
test("열린 부상 여러 개는 치료에 가까운 단계부터", () => {
  const l = M.lists([P({ id: "a", injuries: [inj("partial")] }), P({ id: "b", injuries: [inj("treatment"), inj("full")] })]).injured;
  expect(l.map((x: any) => x.i.stage)).toEqual(["treatment", "partial", "full"]);
});
test("예상 복귀일 문구와 며칠째", () => {
  const t = (d: string | null) => M.returnText({ expected_return: d }, "2030-01-10");
  expect([t(null), t("2030-01-13"), t("2030-01-10"), t("2030-01-09")]).toEqual(["예상 복귀일 미정", "예상 복귀 1/13 (3일 뒤)", "예상 복귀 1/10 (오늘)", "예상 복귀 1/9 · 예상일 지남"]);
  expect([M.nth("2030-01-10", "2030-01-10"), M.nth("2030-01-08", "2030-01-10")]).toEqual([1, 3]);
});
