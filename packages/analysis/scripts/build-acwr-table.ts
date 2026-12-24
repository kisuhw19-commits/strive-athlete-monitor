// frontend 는 빌드가 없으므로, 분석 코드 중 ACWR 표에 필요한 부분만 묶어 파일로 둔다.
//   bun packages/analysis/scripts/build-acwr-table.ts
// acwr-table.ts, acwr-series.ts, packages/formulas 를 고치면 다시 실행한다. 어긋나면 frontend/tests/acwr-table.test.ts 가 실패한다.
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../../..");

export async function bundle(): Promise<string> {
  const out = await Bun.build({
    entrypoints: [resolve(root, "packages/analysis/src/acwr-table.ts")],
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
  const code = (await out.outputs[0]!.text()).replace(/^\/\/ .*\.ts\n/gm, "")
    .replace(/export \{[^}]*\};\s*$/, "window.StriveAcwr = { acwrTable, historyFrom, MIN_DAYS };\n");
  if (!code.includes("window.StriveAcwr")) throw new Error("내보내기를 찾지 못함");
  return `// 자동 생성 — 직접 고치지 않는다. packages/analysis/scripts/build-acwr-table.ts 참고\n(function () {\n${code}})();\n`;
}

if (import.meta.main) {
  await Bun.write(resolve(root, "frontend/acwr-table.js"), await bundle());
  console.log("frontend/acwr-table.js 생성");
}
