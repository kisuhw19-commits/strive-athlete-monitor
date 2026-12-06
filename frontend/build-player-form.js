// sample-overview.json 에서 선수 메타 (id/tier/wearable_source) 추출 → player-form.html 주입.
// 사용법: node frontend/build-player-form.js

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const HTML_PATH = path.join(ROOT, 'frontend/player-form.html');
const JSON_PATH = path.join(ROOT, 'frontend/data/sample-overview.json');

const data = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
const players = data.players
  .map((p) => ({
    player_id: p.player_id,
    tier: p.tier,
    wearable_source: p.wearable_source,
  }))
  // 선수 이름 사전순 (A-E)
  .sort((a, b) => a.player_id.localeCompare(b.player_id));

const playersJson = JSON.stringify(players, null, 2);

const html = fs.readFileSync(HTML_PATH, 'utf8');
const re = /(<script id="players-data"[^>]*>)([\s\S]*?)(<\/script>)/;
if (!re.test(html)) {
  console.error('ERROR: players-data script tag not found.');
  process.exit(1);
}
const out = html.replace(re, (_, open, _old, close) => `${open}\n${playersJson}\n${close}`);
fs.writeFileSync(HTML_PATH, out);
console.log(`[build-player-form] injected ${playersJson.length} bytes (${players.length} players)`);
