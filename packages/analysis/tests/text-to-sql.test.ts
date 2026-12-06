import { describe, expect, it, vi } from "vitest";
import {
  SupabasePlayerDataStore,
  dispatchTool,
  preValidateSql,
  runAiQuery,
  SEMANTIC_TOOLS,
  TEXT_TO_SQL_TOOL,
} from "../src/index.js";
import type { ClaudeContentBlock, FetchLike } from "../src/index.js";

// =========================================================================
// preValidateSql — 클라이언트 1차 가드
// =========================================================================
describe("preValidateSql", () => {
  it("빈 문자열 → empty_query", () => {
    expect(preValidateSql("")).toMatchObject({ ok: false, error: "empty_query" });
    expect(preValidateSql("   ")).toMatchObject({ ok: false, error: "empty_query" });
  });

  it("2000자 초과 → query_too_long", () => {
    const sql = `select 1 ${"a".repeat(2000)}`;
    expect(preValidateSql(sql)).toMatchObject({
      ok: false,
      error: "query_too_long",
    });
  });

  it("SELECT 가 아님 → only_select_allowed", () => {
    expect(preValidateSql("drop table players")).toMatchObject({
      ok: false,
      error: "only_select_allowed",
    });
    expect(preValidateSql("show tables")).toMatchObject({
      ok: false,
      error: "only_select_allowed",
    });
  });

  it("다중 문 → multiple_statements", () => {
    expect(preValidateSql("select 1; select 2")).toMatchObject({
      ok: false,
      error: "multiple_statements",
    });
  });

  it("DML/DDL 키워드 → forbidden_keyword", () => {
    expect(
      preValidateSql("select * from players where 1=1; delete from players"),
    ).toMatchObject({ ok: false }); // 다중 문 or forbidden
    expect(
      preValidateSql(
        "with x as (insert into players values ('x','y','z','a') returning *) select * from x",
      ),
    ).toMatchObject({ ok: false, error: "forbidden_keyword" });
  });

  it("시스템 스키마 → forbidden_schema", () => {
    expect(preValidateSql("select * from auth.users")).toMatchObject({
      ok: false,
      error: "forbidden_schema",
    });
    expect(
      preValidateSql("select * from pg_catalog.pg_tables"),
    ).toMatchObject({ ok: false, error: "forbidden_schema" });
    expect(
      preValidateSql("select * from information_schema.tables"),
    ).toMatchObject({ ok: false, error: "forbidden_schema" });
    expect(preValidateSql("select pg_sleep(5)")).toMatchObject({
      ok: false,
      error: "forbidden_schema",
    });
  });

  it("정상 SELECT → ok", () => {
    expect(preValidateSql("select * from daily_inputs limit 10")).toEqual({
      ok: true,
    });
    expect(
      preValidateSql(
        "with d as (select date from daily_inputs where player_id = 'A') select count(*) from d",
      ),
    ).toEqual({ ok: true });
  });

  it("세미콜론 끝 1개는 허용", () => {
    expect(preValidateSql("select 1;")).toEqual({ ok: true });
    expect(preValidateSql("select 1 ;")).toEqual({ ok: true });
  });
});

// =========================================================================
// dispatchTool: exec_readonly_sql
// =========================================================================
describe("dispatchTool · exec_readonly_sql", () => {
  it("1차 가드 실패 → client_guard 단계에서 is_error (store 호출 안 됨)", async () => {
    const store = {
      execReadonlySql: vi.fn(),
    } as unknown as SupabasePlayerDataStore;
    const r = await dispatchTool(
      "exec_readonly_sql",
      { sql: "drop table players" },
      { store },
    );
    expect(r.is_error).toBe(true);
    const parsed = JSON.parse(r.content);
    expect(parsed.error).toBe("only_select_allowed");
    expect(parsed.stage).toBe("client_guard");
    expect(store.execReadonlySql).not.toHaveBeenCalled();
  });

  it("정상 쿼리 → store 로 포워딩 + ok:true 응답 반환", async () => {
    const store = {
      execReadonlySql: vi.fn().mockResolvedValue({
        ok: true,
        rows: [{ player_id: "A-Minjun", srpe_au: 490 }],
        row_count: 1,
      }),
    } as unknown as SupabasePlayerDataStore;
    const r = await dispatchTool(
      "exec_readonly_sql",
      {
        sql: "select player_id, srpe_au from daily_inputs where player_id = 'A-Minjun' limit 1",
      },
      { store },
    );
    expect(r.is_error).toBe(false);
    const parsed = JSON.parse(r.content);
    expect(parsed.ok).toBe(true);
    expect(parsed.row_count).toBe(1);
    expect(store.execReadonlySql).toHaveBeenCalledOnce();
  });

  it("DB 측 에러 ({error, message}) → is_error=true 로 Claude 에 전달", async () => {
    const store = {
      execReadonlySql: vi.fn().mockResolvedValue({
        error: "forbidden_schema",
        message: "auth 스키마 접근 금지",
      }),
    } as unknown as SupabasePlayerDataStore;
    const r = await dispatchTool(
      "exec_readonly_sql",
      { sql: "select 1 from daily_inputs" }, // 클라 가드 통과
      { store },
    );
    expect(r.is_error).toBe(true);
    expect(JSON.parse(r.content).error).toBe("forbidden_schema");
  });
});

// =========================================================================
// runAiQuery · enableTextToSql flag
// =========================================================================
describe("runAiQuery · enableTextToSql", () => {
  function claudeMock(stopReason: "end_turn", text: string): FetchLike {
    return async () =>
      new Response(
        JSON.stringify({
          id: "m",
          type: "message",
          role: "assistant",
          model: "mock",
          content: [{ type: "text", text }],
          stop_reason: stopReason,
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 5 },
        }),
        { status: 200 },
      );
  }

  function capturingClaudeMock(
    blocks: ClaudeContentBlock[],
    stop: "end_turn" | "tool_use",
  ) {
    const calls: Array<{ tools: unknown[] }> = [];
    const fn: FetchLike = async (_url, init) => {
      const body = JSON.parse((init as RequestInit).body as string);
      calls.push({ tools: body.tools });
      return new Response(
        JSON.stringify({
          id: "m",
          type: "message",
          role: "assistant",
          model: "mock",
          content: blocks,
          stop_reason: stop,
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 5 },
        }),
        { status: 200 },
      );
    };
    return { fetch: fn, calls };
  }

  function makeStore(f: FetchLike = async () => new Response("[]")) {
    return new SupabasePlayerDataStore({
      url: "https://x.supabase.co",
      anonKey: "anon",
      fetchImpl: f,
    });
  }

  it("default (enableTextToSql 미지정) → tool list 에 TEXT_TO_SQL_TOOL 없음", async () => {
    const c = capturingClaudeMock([{ type: "text", text: "ok" }], "end_turn");
    await runAiQuery("질문", {
      claude: { apiKey: "sk", fetchImpl: c.fetch },
      store: makeStore(),
      todayIso: "2026-11-24",
    });
    const sentToolNames = (c.calls[0]!.tools as Array<{ name: string }>).map(
      (t) => t.name,
    );
    expect(sentToolNames).toEqual(SEMANTIC_TOOLS.map((t) => t.name));
    expect(sentToolNames).not.toContain("exec_readonly_sql");
  });

  it("enableTextToSql=true → TEXT_TO_SQL_TOOL 가 tool list 끝에 추가", async () => {
    const c = capturingClaudeMock([{ type: "text", text: "ok" }], "end_turn");
    await runAiQuery("질문", {
      claude: { apiKey: "sk", fetchImpl: c.fetch },
      store: makeStore(),
      todayIso: "2026-11-24",
      enableTextToSql: true,
    });
    const sentToolNames = (c.calls[0]!.tools as Array<{ name: string }>).map(
      (t) => t.name,
    );
    expect(sentToolNames).toContain(TEXT_TO_SQL_TOOL.name);
    expect(sentToolNames[sentToolNames.length - 1]).toBe("exec_readonly_sql");
  });

  it("enableTextToSql=false → 명시 비활성화도 없음", async () => {
    const c = capturingClaudeMock([{ type: "text", text: "ok" }], "end_turn");
    await runAiQuery("질문", {
      claude: { apiKey: "sk", fetchImpl: c.fetch },
      store: makeStore(),
      todayIso: "2026-11-24",
      enableTextToSql: false,
    });
    const sentToolNames = (c.calls[0]!.tools as Array<{ name: string }>).map(
      (t) => t.name,
    );
    expect(sentToolNames).not.toContain("exec_readonly_sql");
  });
});

// =========================================================================
// TEXT_TO_SQL_TOOL 스키마 검증
// =========================================================================
describe("TEXT_TO_SQL_TOOL", () => {
  it("name·description·input_schema.required 포함", () => {
    expect(TEXT_TO_SQL_TOOL.name).toBe("exec_readonly_sql");
    expect(TEXT_TO_SQL_TOOL.input_schema.required).toEqual(["sql"]);
    expect(TEXT_TO_SQL_TOOL.description).toMatch(/SELECT|WITH/);
    expect(TEXT_TO_SQL_TOOL.description).toContain("daily_inputs");
  });
});
