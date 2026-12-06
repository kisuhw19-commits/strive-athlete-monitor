// 배포된 Supabase Edge Function 실 연결 테스트.
// env SUPABASE_URL + SUPABASE_ANON_KEY 있을 때만 실행 (CI/로컬 둘 다 안전).

import { describe, expect, it } from "vitest";

const url = process.env.SUPABASE_URL;
const anon = process.env.SUPABASE_ANON_KEY;
const hasEnv = !!url && !!anon;
const describeIf = hasEnv ? describe : describe.skip;

const endpoint = hasEnv ? `${url}/functions/v1/ai-query` : "";

async function post(path: string, body?: unknown) {
  const resp = await fetch(`${endpoint}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      apikey: anon!,
      Authorization: `Bearer ${anon!}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await resp.text();
  return { status: resp.status, body: JSON.parse(text) };
}

describeIf("Edge Function — 실 배포 e2e", () => {
  it("/health → ok + hasAnthropicKey=true", async () => {
    const r = await post("/health");
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect(r.body.hasAnthropicKey).toBe(true);
  }, 15_000);

  it("/tools → SEMANTIC_TOOLS 2개 + TEXT_TO_SQL_TOOL", async () => {
    const r = await post("/tools");
    expect(r.status).toBe(200);
    const names = r.body.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("get_distance_stats");
    expect(names).toContain("get_hrv_on_days_before_matches");
    expect(names).toContain("exec_readonly_sql");
  }, 15_000);

  it("POST 질문 (anon key only) → 401 auth_required (Phase 7-2차-δ-2)", async () => {
    // δ-2 부터 service_role fallback 제거. anon key 로는 거부.
    // 실제 질문 응답 테스트는 브라우저 로그인 상태에서 수동 검증 (JWT 획득 복잡).
    const r = await post("", {
      question: "A-Minjun 지난 7일 이동거리 알려줘",
      playerId: "A-Minjun",
      role: "coach",
    });
    expect(r.status).toBe(401);
    expect(r.body.ok).toBe(false);
    expect(r.body.error).toBe("auth_required");
  }, 15_000);

  it("/feedback (anon key only) → 401 auth_required", async () => {
    const resp = await fetch(`${endpoint}/feedback`, {
      method: "POST",
      headers: {
        apikey: anon!,
        Authorization: `Bearer ${anon!}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ queryId: "00000000-0000-0000-0000-000000000000" }),
    });
    expect(resp.status).toBe(401);
  }, 15_000);

  it("/history (anon key only) → 401 auth_required", async () => {
    const resp = await fetch(`${endpoint}/history?limit=5`, {
      headers: { apikey: anon!, Authorization: `Bearer ${anon!}` },
    });
    expect(resp.status).toBe(401);
  }, 15_000);

  it("CORS preflight → 204 + Allow-Origin", async () => {
    const resp = await fetch(endpoint, {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:8000" },
    });
    expect(resp.status).toBe(204);
    expect(resp.headers.get("access-control-allow-methods")).toContain("POST");
  }, 15_000);
});

if (!hasEnv) {
  describe("Edge Function — 실 배포 e2e (환경변수 미설정 skip)", () => {
    it("SUPABASE_URL / SUPABASE_ANON_KEY 를 설정하면 실행됨", () => {
      expect(true).toBe(true);
    });
  });
}
