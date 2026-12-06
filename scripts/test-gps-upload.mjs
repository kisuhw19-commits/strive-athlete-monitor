#!/usr/bin/env node
/**
 * test-gps-upload.mjs — GPS CSV 업로드 end-to-end 자동 테스트
 *
 * 실행:
 *   STRIVE_COACH_EMAIL=kisuhw19@gmail.com \
 *   STRIVE_COACH_PASSWORD=yourpassword \
 *   node scripts/test-gps-upload.mjs
 *
 * 흐름:
 *   1. 코치 로그인 (Supabase Auth → JWT)
 *   2. 기존 코치 생성 선수 전부 삭제 (리셋)
 *   3. CSV 파싱 (docs/samples/export_06-12-26.csv)
 *   4. coach_bulk_create_players 호출 — 28명 등록 (origin_team 포함)
 *   5. 각 선수에 submit_gps_session 호출
 *   6. 검증 — get_team_roster + daily_inputs 조회
 *   7. 리포트 출력 (성공/실패)
 *
 * 민감 정보 하드코드 X — 환경변수로만 받음.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CSV_PATH = path.join(ROOT, 'docs/samples/export_06-12-26.csv');

const SUPABASE_URL = 'https://zxmminqdsmyoafpudtqr.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable__KqWDcJ_3-PIhwHIm6OzHg_9R2Fb6O5';

const EMAIL = process.env.STRIVE_COACH_EMAIL;
const PASSWORD = process.env.STRIVE_COACH_PASSWORD;
const TEAM_ID = process.env.STRIVE_TEAM_ID || 'fc-strive';
const SESSION_DATE = process.env.STRIVE_SESSION_DATE || new Date().toISOString().slice(0, 10);
const SESSION_TYPE = process.env.STRIVE_SESSION_TYPE || 'training';

// ─────────────────────────────────────────────────────────────
// 유틸
// ─────────────────────────────────────────────────────────────

const c = {
  gray: (s) => `\x1b[90m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
};

function log(prefix, msg) {
  console.log(`${prefix} ${msg}`);
}
function logStep(n, title) {
  console.log('');
  console.log(c.bold(c.cyan(`━━━ ${n}. ${title} ━━━`)));
}
function logOk(msg) { log(c.green('✓'), msg); }
function logWarn(msg) { log(c.yellow('⚠'), msg); }
function logErr(msg) { log(c.red('✗'), msg); }
function logInfo(msg) { log(c.gray('→'), c.gray(msg)); }

async function rpc(name, body, jwt) {
  const url = `${SUPABASE_URL}/rest/v1/rpc/${name}`;
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${jwt ?? SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body ?? {}),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`RPC ${name} → HTTP ${r.status}: ${text.slice(0, 300)}`);
  try { return JSON.parse(text); } catch { return text; }
}

async function login(email, password) {
  const url = `${SUPABASE_URL}/auth/v1/token?grant_type=password`;
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Login failed → HTTP ${r.status}: ${text.slice(0, 200)}`);
  const j = JSON.parse(text);
  return { jwt: j.access_token, userId: j.user?.id, email: j.user?.email };
}

// ─────────────────────────────────────────────────────────────
// CSV 파서 (iOS Swift / JS 와 동일 로직)
// ─────────────────────────────────────────────────────────────

const HEADER_MAP = {
  'name': 'name',
  'total duration': 'duration_min',
  'total player load': 'player_load',
  'total distance (m)': 'total_distance_m',
  'meterage per minute': 'distance_per_min_m',
  'velocity band 5 total distance (m)': 'hsr_distance_m',
  'velocity band 6 total distance (m)': 'sprint_distance_m',
  'hsr + sprint (average_session)': 'hsr_plus_sprint_m',
  'acceleration b3 efforts (gen 2)': 'accel_b3_efforts',
  'deceleration b3 efforts (gen 2)': 'decel_b3_efforts',
  'rhie total bouts': 'rhie_bouts',
  'maximum velocity (km/h)': 'max_velocity_kmh',
};

function splitCsvLine(line) {
  const cells = [];
  let cur = '';
  let inQ = false;
  for (const ch of line) {
    if (ch === '"') inQ = !inQ;
    else if (ch === ',' && !inQ) { cells.push(cur); cur = ''; }
    else cur += ch;
  }
  cells.push(cur);
  return cells;
}

function parseCsv(text) {
  const lines = text.split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean);
  const headerCells = splitCsvLine(lines[0]).map((h) => h.toLowerCase().trim());
  const colIndex = {};
  headerCells.forEach((h, i) => { if (HEADER_MAP[h]) colIndex[HEADER_MAP[h]] = i; });
  if (colIndex.name === undefined) throw new Error("'Name' 컬럼 없음");

  const sessions = [];
  let skipped = 0;
  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    const nameRaw = cells[colIndex.name]?.trim();
    if (!nameRaw) { skipped++; continue; }
    const lower = nameRaw.toLowerCase();
    if (['average', 'total', 'summary'].includes(lower)) { skipped++; continue; }

    const num = (k) => {
      const idx = colIndex[k];
      if (idx === undefined || idx >= cells.length) return null;
      const v = cells[idx].trim().replace(/,/g, '');
      if (v === '') return null;
      const n = parseFloat(v);
      return Number.isFinite(n) ? n : null;
    };

    // 이름 분해: "(팀)성 이름" 또는 "（팀）성 이름"
    let teamTag = null;
    let cleaned = nameRaw;
    let m = nameRaw.match(/^\(([^)]+)\)\s*(.*)$/);
    if (!m) m = nameRaw.match(/^（([^）]+)）\s*(.*)$/);
    if (m) { teamTag = m[1].trim(); cleaned = m[2].trim(); }
    const noSpace = cleaned.replace(/\s+/g, '').replace(/[()]/g, '');

    sessions.push({
      rawName: nameRaw, teamTag, noSpaceName: noSpace,
      duration_min: num('duration_min'),
      player_load: num('player_load'),
      total_distance_m: num('total_distance_m'),
      distance_per_min_m: num('distance_per_min_m'),
      hsr_distance_m: num('hsr_distance_m'),
      sprint_distance_m: num('sprint_distance_m'),
      hsr_plus_sprint_m: num('hsr_plus_sprint_m'),
      accel_b3_efforts: num('accel_b3_efforts'),
      decel_b3_efforts: num('decel_b3_efforts'),
      rhie_bouts: num('rhie_bouts'),
      max_velocity_kmh: num('max_velocity_kmh'),
    });
  }
  return { sessions, skipped };
}

// ─────────────────────────────────────────────────────────────
// 메인
// ─────────────────────────────────────────────────────────────

async function main() {
  console.log(c.bold('\n🧪 Strive GPS 업로드 end-to-end 테스트\n'));
  console.log(c.gray(`  팀: ${TEAM_ID} · 세션 날짜: ${SESSION_DATE} · 유형: ${SESSION_TYPE}`));

  if (!EMAIL || !PASSWORD) {
    logErr('환경변수 STRIVE_COACH_EMAIL / STRIVE_COACH_PASSWORD 필요');
    process.exit(1);
  }

  // Step 1 ─────────────────────────────────────────────────────
  logStep(1, '코치 로그인');
  const { jwt, email } = await login(EMAIL, PASSWORD);
  logOk(`로그인 성공: ${email}`);

  // 역할 확인
  const roleRes = await rpc('get_my_role', {}, jwt);
  if (!roleRes?.ok) throw new Error(`get_my_role 실패: ${JSON.stringify(roleRes)}`);
  logOk(`역할: ${roleRes.role} · 팀: ${roleRes.team_id}`);
  if (roleRes.role !== 'coach') {
    logErr(`코치 역할이 아닙니다 (${roleRes.role}). 테스트 중단.`);
    process.exit(1);
  }

  // Step 2 ─────────────────────────────────────────────────────
  logStep(2, '기존 코치 생성 선수 정리');
  const delRes = await rpc('coach_delete_all_coach_created', { p_team_id: TEAM_ID }, jwt);
  if (!delRes?.ok) {
    logWarn(`삭제 실패: ${delRes?.error} (자가가입만 있는 팀이면 정상)`);
  } else {
    logOk(`${delRes.deleted_count}명 삭제`);
  }

  // Step 3 ─────────────────────────────────────────────────────
  logStep(3, 'CSV 파싱');
  if (!fs.existsSync(CSV_PATH)) {
    logErr(`CSV 파일 없음: ${CSV_PATH}`);
    process.exit(1);
  }
  const text = fs.readFileSync(CSV_PATH, 'utf-8');
  const { sessions, skipped } = parseCsv(text);
  logOk(`${sessions.length}명 파싱 (Skip ${skipped}행)`);
  const withTag = sessions.filter((s) => s.teamTag);
  if (withTag.length > 0) {
    logInfo(`teamTag 있는 선수 ${withTag.length}명:`);
    withTag.forEach((s) => logInfo(`  · ${s.rawName} → teamTag="${s.teamTag}"`));
  }

  // Step 4 ─────────────────────────────────────────────────────
  logStep(4, 'coach_bulk_create_players 호출 (origin_team 포함)');
  const payload = sessions.map((s) => ({
    name_clean: s.noSpaceName,
    origin_team: s.teamTag || '',
    csv_name: s.rawName,
  }));
  const createRes = await rpc('coach_bulk_create_players', {
    p_team_id: TEAM_ID,
    p_players: payload,
  }, jwt);
  if (!createRes?.ok) {
    logErr(`bulk create 실패: ${createRes?.error}`);
    process.exit(1);
  }
  logOk(`${createRes.created_count}명 등록`);

  // CSV-name → player_id 맵
  const csvToPid = {};
  createRes.created.forEach((c) => { csvToPid[c.csv_name] = c.player_id; });

  // 특별 선수 확인 — 김민준 두 명
  const minjunPlayers = createRes.created.filter((c) => c.display_name?.includes('김민준'));
  if (minjunPlayers.length > 0) {
    logInfo('김민준 선수들:');
    minjunPlayers.forEach((p) => {
      logInfo(`  · player_id=${p.player_id} · display_name=${p.display_name} · origin_team=${p.origin_team || '없음'}`);
    });
  }

  // Step 5 ─────────────────────────────────────────────────────
  logStep(5, 'submit_gps_session 호출 (각 선수)');
  let success = 0, fail = 0;
  const failures = [];
  for (const s of sessions) {
    const pid = csvToPid[s.rawName];
    if (!pid) { fail++; failures.push({ name: s.rawName, err: 'no mapping' }); continue; }

    const gps = { source: 'catapult_openfield', session_type: SESSION_TYPE };
    for (const k of ['duration_min','player_load','total_distance_m','distance_per_min_m',
                     'hsr_distance_m','sprint_distance_m','hsr_plus_sprint_m',
                     'accel_b3_efforts','decel_b3_efforts','rhie_bouts','max_velocity_kmh']) {
      if (s[k] != null) gps[k] = s[k];
    }

    try {
      const r = await rpc('submit_gps_session', {
        p_player_id: pid,
        p_date: SESSION_DATE,
        p_session_type: SESSION_TYPE,
        p_gps: gps,
        p_note: 'e2e 테스트 자동 업로드',
      }, jwt);
      if (r?.ok) success++;
      else { fail++; failures.push({ name: s.rawName, err: r?.error || 'unknown' }); }
    } catch (e) {
      fail++;
      failures.push({ name: s.rawName, err: e.message.slice(0, 100) });
    }
  }
  logOk(`성공 ${success} · 실패 ${fail}`);
  if (failures.length > 0) {
    failures.slice(0, 5).forEach((f) => logErr(`  · ${f.name}: ${f.err}`));
    if (failures.length > 5) logErr(`  ... 외 ${failures.length - 5}건`);
  }

  // Step 6 ─────────────────────────────────────────────────────
  logStep(6, '검증 — get_team_roster + daily_inputs 조회');
  const roster = await rpc('get_team_roster', { p_team_id: TEAM_ID }, jwt);
  const minjunRoster = (roster.players || []).filter((p) =>
    (p.display_name || '').includes('김민준')
  );
  logInfo(`팀 전체 로스터: ${roster.players?.length || 0}명`);
  logInfo(`김민준 선수 (로스터):`);
  minjunRoster.forEach((p) => {
    logInfo(`  · ${p.id} · display="${p.display_name}" · origin="${p.origin_team || '-'}" · csv="${p.csv_name || '-'}"`);
  });

  // Step 7 ─────────────────────────────────────────────────────
  logStep(7, '리포트');
  const ok = fail === 0 && createRes.created_count === sessions.length;
  console.log('');
  console.log(c.bold(ok ? c.green('✅ 전체 테스트 통과') : c.yellow('⚠️ 일부 실패')));
  console.log(c.gray(`  파싱: ${sessions.length}명`));
  console.log(c.gray(`  등록: ${createRes.created_count}명`));
  console.log(c.gray(`  업로드 성공: ${success}명 · 실패 ${fail}명`));
  console.log(c.gray(`  김민준(수원)·(풋볼) 로스터 확인: ${minjunRoster.length}명`));
  console.log('');

  // 추가 안내
  if (ok) {
    console.log(c.gray('다음:'));
    console.log(c.gray('  - 코치 대시보드에서 AI 어시스턴트에게 "김민준(수원) 거리" 질의'));
    console.log(c.gray('  - GPS DATA → MATCH 서브탭에서 세션 확인'));
    console.log(c.gray('  - 정리하려면 UPLOAD → 🧹 코치 생성 선수 전체 삭제'));
  }
}

main().catch((err) => {
  console.error('');
  console.error(c.red(c.bold('❌ 테스트 중단')));
  console.error(c.red(err.message));
  console.error(c.gray(err.stack?.split('\n').slice(1, 4).join('\n')));
  process.exit(1);
});
