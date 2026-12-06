// Node dev 서버 — Web API 핸들러를 http.Server 로 래핑.
// 실행:   SUPABASE_URL=... SUPABASE_ANON_KEY=... node (built)/ai/node-server.js
// 또는:   pnpm --filter @strive/analysis dev:ai
//
// 환경변수:
//   SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_KEY  — 필수 (Supabase 어댑터)
//   ANTHROPIC_API_KEY                                        — 있으면 실 Claude, 없으면 Mock
//   AI_SERVER_PORT                                           — 기본 5173
//   AI_ALLOWED_ORIGINS                                       — CORS, 기본 '*'

import { createServer } from "node:http";
import { handleAiQuery, handleAiToolsCatalog, depsFromEnv } from "./http-handler.js";
import { handlePipelineRun, pipelineDepsFromEnv } from "./pipeline-handler.js";

const PORT = Number(process.env.AI_SERVER_PORT ?? 5173);

// deps 는 1회 초기화 (store 재사용)
const deps = depsFromEnv();
const pipelineDeps = pipelineDepsFromEnv();
const mode = deps.claudeApiKey ? "claude" : "mock";

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

  // Node IncomingMessage → Web Request 변환
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const bodyBuf = Buffer.concat(chunks);
  const webReq = new Request(url.toString(), {
    method: req.method ?? "GET",
    headers: req.headers as Record<string, string>,
    body: bodyBuf.length > 0 ? bodyBuf : undefined,
  });

  let webResp: Response;
  if (url.pathname === "/ai/query") {
    webResp = await handleAiQuery(webReq, deps);
  } else if (url.pathname === "/ai/tools") {
    webResp = handleAiToolsCatalog(webReq, deps);
  } else if (url.pathname === "/pipeline/run") {
    webResp = await handlePipelineRun(webReq, pipelineDeps);
  } else if (url.pathname === "/health") {
    webResp = new Response(JSON.stringify({ ok: true, mode }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } else {
    webResp = new Response(
      JSON.stringify({ ok: false, error: "not_found", path: url.pathname }),
      { status: 404, headers: { "Content-Type": "application/json" } },
    );
  }

  res.statusCode = webResp.status;
  webResp.headers.forEach((v, k) => res.setHeader(k, v));
  const bodyText = await webResp.text();
  res.end(bodyText);
});

server.listen(PORT, () => {
  console.log(
    `[strive-ai] Node dev server on http://localhost:${PORT} · mode=${mode} · endpoints: POST /ai/query · GET /ai/tools · POST /pipeline/run · GET /health`,
  );
});
