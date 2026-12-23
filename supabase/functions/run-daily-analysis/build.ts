// 분석 코드(packages/)를 Edge Function 이 읽을 수 있는 파일 하나로 묶는다.
// packages/analysis 나 packages/formulas 를 고치면 다시 실행하고 함수를 배포한다:
//   bun supabase/functions/run-daily-analysis/build.ts
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../../..");

export async function bundle(): Promise<string> {
  const out = await Bun.build({
    entrypoints: [resolve(import.meta.dir, "entry.ts")],
    target: "browser",
    format: "esm",
    plugins: [{
      name: "strive-packages",
      setup(b) {
        b.onResolve({ filter: /^@strive\/formulas$/ }, () => ({ path: resolve(root, "packages/formulas/src/index.ts") }));
      },
    }],
  });
  if (!out.success) throw new AggregateError(out.logs, "묶기 실패");
  // 경로 주석은 실행한 폴더에 따라 달라지므로 뺀다
  const code = (await out.outputs[0]!.text()).replace(/^\/\/ .*\.ts\n/gm, "");
  return `// 자동 생성 — 직접 고치지 않는다. build.ts 참고\n// deno-lint-ignore-file\n${code}`;
}

if (import.meta.main) {
  await Bun.write(resolve(import.meta.dir, "analysis.bundle.js"), await bundle());
  console.log("analysis.bundle.js 생성");
}
