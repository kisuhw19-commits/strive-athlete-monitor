// 샘플 TeamOverview JSON 을 dashboard HTML 에 inline 으로 inject.
// 사용법: node frontend/build-dashboard.js
//
// 플로우:
//   1) packages/analysis vitest 실행 → tests/export-sample.test.ts 가 sample-overview.json 갱신
//   2) 이 스크립트가 HTML 의 __OVERVIEW_JSON__ placeholder 를 최신 JSON 으로 치환
//
// 이 스크립트는 파일을 "덮어쓰기" 하므로 HTML 에 수동 수정이 있다면 __OVERVIEW_JSON__ 자리에
// 다시 placeholder 를 넣어둬야 한다. 안전하게 하려면 템플릿을 분리하는 게 좋지만, 지금은
// 단일 파일 간결성 유지 — JSON 데이터 블록 자체를 정규식으로 교체한다.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const HTML_PATH = path.join(ROOT, 'frontend/coach-dashboard.html');
const JSON_PATH = path.join(ROOT, 'frontend/data/sample-overview.json');

const html = fs.readFileSync(HTML_PATH, 'utf8');
const json = fs.readFileSync(JSON_PATH, 'utf8').trim();

// <script id="sample-overview-data" ...>…</script> 블록 내부를 통째로 교체
const re = /(<script id="sample-overview-data"[^>]*>)([\s\S]*?)(<\/script>)/;
if (!re.test(html)) {
  console.error('ERROR: sample-overview-data script tag not found.');
  process.exit(1);
}
const out = html.replace(re, (_, open, _old, close) => `${open}\n${json}\n${close}`);
fs.writeFileSync(HTML_PATH, out);
console.log(`[build-dashboard] injected ${json.length} bytes into coach-dashboard.html`);
