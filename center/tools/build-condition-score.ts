// 회원 앱과 같은 컨디션 점수를 코치 화면에서도 계산하려고, 서버 함수의 score.ts 를 묶어 파일로 둔다.
//   bun center/tools/build-condition-score.ts
// supabase/functions/my-condition/score.ts 를 고치면 다시 실행한다. 어긋나면 center/tests 가 실패한다.
import { resolve } from "node:path";
const root = resolve(import.meta.dir, "../..");
export async function bundle(): Promise<string> {
  const out = await Bun.build({
    entrypoints: [resolve(root, "supabase/functions/my-condition/score.ts")], target: "browser", format: "esm",
    // morning-check.js 는 화면이 먼저 불러온 것을 쓴다. 두 번 넣지 않는다
    plugins: [{ name: "loaded", setup(b) { b.onLoad({ filter: /morning-check\.js$/ }, () => ({ contents: "", loader: "js" })); } }],
  });
  if (!out.success) throw new AggregateError(out.logs, "묶기 실패");
  const code = (await out.outputs[0]!.text()).replace(/^\/\/ .*\.(ts|js)\n/gm, "").replace(/export \{[^}]*\};\s*$/, "window.CenterScore = { conditionScore };\n");
  if (!code.includes("window.CenterScore")) throw new Error("내보내기를 찾지 못함");
  return `// 자동 생성 — 직접 고치지 않는다. center/tools/build-condition-score.ts 참고\n(function () {\n${code}})();\n`;
}
if (import.meta.main) { await Bun.write(resolve(root, "center/condition-score.js"), await bundle()); console.log("center/condition-score.js 생성"); }
