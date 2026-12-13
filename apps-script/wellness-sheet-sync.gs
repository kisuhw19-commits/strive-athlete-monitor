/**
 * Strive Athlete Monitor — 모닝 웰니스 시트 → Supabase 자동 연동
 *
 * Google Apps Script. 기존 웹앱 (Cards/Setup/Stats/Code_1/Estimate_1 .gs) 와 공존.
 * - 기존 상수 (COL · LOG_SHEET · ITEMS · HEADERS · TZ) 재사용.
 * - 기존 함수 (submitWellness · setup · onOpen · ...) 건드리지 않음.
 * - 전역 네임스페이스 충돌 없음 (모두 `strive*` prefix).
 *
 * ──────────────────────────────────────────────────────────────────
 * 셋업 절차 (1회):
 * 1) 모닝 웰니스 Google Sheet 열기 → 확장 프로그램 → Apps Script.
 * 2) 좌측 📄 "파일 + 아이콘" → 스크립트 → 이름 `strive-sync` →
 *    이 파일 내용 전부 붙여넣기. (기존 .gs 파일은 그대로)
 * 3) ⚙ 프로젝트 설정 → "스크립트 속성" 에 추가:
 *      SUPABASE_URL          = https://zxmminqdsmyoafpudtqr.supabase.co
 *      SUPABASE_SERVICE_ROLE = <Supabase Settings → API → service_role key 전체>
 *      (⚠ service_role 키 유출 금지)
 * 4) 상단 실행 함수 선택 → ▶ 실행:
 *      installStriveMenuTrigger      — 시트 상단 메뉴 생성
 *      installStriveChangeTrigger    — 시트 변경 시 자동 동기화
 *      installStriveHourlyTrigger    — 매시간 백업 동기화
 *      striveSyncNewRows             — 지금까지 쌓인 행 Supabase 로
 *
 * 이후 상단 "Strive 동기화" 메뉴로 수동 제어.
 * 차수별 리셋 발생해도 watermark 로 중복 방지 + Supabase upsert 라 안전.
 * ──────────────────────────────────────────────────────────────────
 */

const STRIVE_WATERMARK_KEY = 'STRIVE_WATERMARK_MS';
const STRIVE_RPC_PATH = '/rest/v1/rpc/submit_wellness_from_sheet';

function _striveConfig() {
  const props = PropertiesService.getScriptProperties();
  const supabaseUrl = (props.getProperty('SUPABASE_URL') || '').trim();
  const serviceRole = (props.getProperty('SUPABASE_SERVICE_ROLE') || '').trim();
  if (!supabaseUrl || !serviceRole) {
    throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE 스크립트 속성 미설정');
  }
  return { supabaseUrl: supabaseUrl.replace(/\/+$/, ''), serviceRole };
}

/** 디버그 — 스크립트 속성 상태 + Supabase 연결 테스트. 값은 마스킹 로그. */
function striveTestConnection() {
  const props = PropertiesService.getScriptProperties();
  const url = (props.getProperty('SUPABASE_URL') || '').trim();
  const key = (props.getProperty('SUPABASE_SERVICE_ROLE') || '').trim();

  Logger.log(`SUPABASE_URL = "${url}" (len=${url.length})`);
  Logger.log(`SUPABASE_SERVICE_ROLE 길이 = ${key.length}`);
  Logger.log(`키 앞 20자 = "${key.substring(0, 20)}..."`);
  Logger.log(`키 끝 10자 = "...${key.substring(key.length - 10)}"`);

  // JWT payload decode 로 role 확인
  try {
    const parts = key.split('.');
    if (parts.length === 3) {
      const payloadStr = Utilities.newBlob(
        Utilities.base64DecodeWebSafe(parts[1])
      ).getDataAsString();
      const payload = JSON.parse(payloadStr);
      Logger.log(`JWT payload: role=${payload.role}, ref=${payload.ref}, iss=${payload.iss}`);
      if (payload.role !== 'service_role') {
        Logger.log(`⚠️ role 이 "${payload.role}" — service_role 이어야 함. anon 키 잘못 복사한 듯.`);
      }
    } else {
      Logger.log(`⚠️ JWT 형식 아님 (dot 개수 ${parts.length - 1}) — 잘못 복사됐을 수 있음.`);
    }
  } catch (e) {
    Logger.log(`JWT decode 실패: ${e}`);
  }

  // Supabase health check
  try {
    const res = UrlFetchApp.fetch(`${url.replace(/\/+$/, '')}/rest/v1/`, {
      method: 'get',
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      muteHttpExceptions: true,
    });
    Logger.log(`health code=${res.getResponseCode()}, body=${res.getContentText().substring(0, 200)}`);
  } catch (e) {
    Logger.log(`fetch 실패: ${e}`);
  }
}

function _striveIsoDate(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ || 'Asia/Seoul', 'yyyy-MM-dd');
  if (typeof v === 'string' && v) {
    // "2026-12-07" 형식이면 그대로 (기존 코드가 텍스트로 저장)
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    const d = new Date(v);
    if (!isNaN(d.getTime())) return Utilities.formatDate(d, TZ || 'Asia/Seoul', 'yyyy-MM-dd');
    return v;
  }
  return null;
}

function _striveSubmittedMs(v) {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'string' && v) {
    const d = new Date(v);
    return isNaN(d.getTime()) ? 0 : d.getTime();
  }
  return 0;
}

function _striveIsoTs(v) {
  const ms = _striveSubmittedMs(v);
  return ms ? new Date(ms).toISOString() : null;
}

function _striveNum(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function _striveStr(v) {
  if (v == null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

/** 로그 시트 1 row → Supabase RPC 본문. 기존 COL 상수 사용. */
function _striveBodyFromRow(row) {
  // COL = { ts: 0, date: 1, name: 2, number: 3, first: 4, total: 9, weight: 10, note: 11 }
  // first 이후 ITEMS 순서 = [수면, 피로, 근육통, 스트레스, 기분]
  return {
    p_date:         _striveIsoDate(row[COL.date]),
    p_name_display: _striveStr(row[COL.name]),
    p_jersey:       _striveStr(row[COL.number]),
    p_sleep:        _striveNum(row[COL.first + 0]),
    p_fatigue:      _striveNum(row[COL.first + 1]),
    p_soreness:     _striveNum(row[COL.first + 2]),
    p_stress:       _striveNum(row[COL.first + 3]),
    p_mood:         _striveNum(row[COL.first + 4]),
    p_total:        _striveNum(row[COL.total]),
    p_weight_kg:    _striveNum(row[COL.weight]),
    p_submitted_at: _striveIsoTs(row[COL.ts]),
  };
}

function _strivePost(row) {
  const { supabaseUrl, serviceRole } = _striveConfig();
  const body = _striveBodyFromRow(row);
  const res = UrlFetchApp.fetch(
    `${supabaseUrl}${STRIVE_RPC_PATH}`,
    {
      method: 'post',
      contentType: 'application/json',
      headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}` },
      payload: JSON.stringify(body),
      muteHttpExceptions: true,
    }
  );
  const text = res.getContentText();
  const code = res.getResponseCode();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch (_) {}
  return { ok: code === 200 && parsed && parsed.ok, code, body: parsed || text, request: body };
}

/** 메인 — watermark 이후 신규 row 만 Supabase 로 전송. */
function striveSyncNewRows() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const log = ss.getSheetByName(LOG_SHEET);
  if (!log) { Logger.log(`'${LOG_SHEET}' 시트 없음`); return; }
  if (log.getLastRow() < 2) { Logger.log('데이터 없음'); return; }

  const props = PropertiesService.getScriptProperties();
  const watermark = parseInt(props.getProperty(STRIVE_WATERMARK_KEY) || '0', 10);
  const width = Math.max(HEADERS.length, 11);
  const data = log.getRange(2, 1, log.getLastRow() - 1, width).getValues();

  let newWatermark = watermark;
  let sent = 0, skipped = 0, failed = 0, invalid = 0;

  for (let i = 0; i < data.length; i++) {
    const row = data[i];
    if (!row[COL.name] || !row[COL.date]) { invalid++; continue; }
    const subMs = _striveSubmittedMs(row[COL.ts]);
    if (!subMs) { invalid++; continue; }
    if (subMs <= watermark) { skipped++; continue; }
    const r = _strivePost(row);
    if (r.ok) {
      sent++;
      if (subMs > newWatermark) newWatermark = subMs;
    } else {
      failed++;
      Logger.log(`[fail row ${i + 2}] ${JSON.stringify(r.body)}`);
    }
    Utilities.sleep(80);
  }

  if (newWatermark > watermark) {
    props.setProperty(STRIVE_WATERMARK_KEY, String(newWatermark));
  }
  const msg = `strive sync — sent=${sent}, skipped=${skipped}, failed=${failed}, invalid=${invalid}, watermark=${newWatermark ? new Date(newWatermark).toISOString() : '(none)'}`;
  Logger.log(msg);
  return msg;
}

/** onChange 트리거 핸들러. INSERT_ROW/EDIT/OTHER 때만 동작. */
function striveOnSheetChange(e) {
  const types = ['INSERT_ROW', 'EDIT', 'OTHER'];
  if (e && e.changeType && !types.includes(e.changeType)) return;
  striveSyncNewRows();
}

/**
 * 전체 재처리 — watermark 를 리셋한 뒤 모든 row 를 Supabase 로 재전송.
 * 실패 row (미매칭 선수 등) 를 재시도할 때 사용.
 * Supabase 쪽은 upsert 이므로 중복 insert 걱정 없음.
 *
 * 사용법: Apps Script 편집기 → 함수 선택 → `striveResyncAll` → 실행
 */
function striveResyncAll() {
  const props = PropertiesService.getScriptProperties();
  const prev = props.getProperty(STRIVE_WATERMARK_KEY);
  props.deleteProperty(STRIVE_WATERMARK_KEY);
  Logger.log(`watermark 리셋 완료 (이전: ${prev || '(none)'}) — 전체 재처리 시작`);
  const result = striveSyncNewRows();
  Logger.log(`전체 재처리 완료 — ${result}`);
  return result;
}

function installStriveChangeTrigger() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'striveOnSheetChange')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('striveOnSheetChange')
    .forSpreadsheet(SpreadsheetApp.getActiveSpreadsheet())
    .onChange()
    .create();
  Logger.log('strive onChange 트리거 설치 완료');
}

function installStriveHourlyTrigger() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'striveSyncNewRows')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('striveSyncNewRows').timeBased().everyHours(1).create();
  Logger.log('strive 매시간 백업 트리거 설치 완료');
}

function resetStriveWatermark() {
  PropertiesService.getScriptProperties().deleteProperty(STRIVE_WATERMARK_KEY);
  Logger.log('Strive watermark 삭제 — 다음 sync 에서 전 row 재전송');
}

/** 디버그 — 마지막 row 1건 강제 전송 + 응답 로그. */
function striveResendLastRow() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const log = ss.getSheetByName(LOG_SHEET);
  if (!log || log.getLastRow() < 2) { Logger.log('데이터 없음'); return; }
  const width = Math.max(HEADERS.length, 11);
  const row = log.getRange(log.getLastRow(), 1, 1, width).getValues()[0];
  Logger.log(`row ${log.getLastRow()}: ${JSON.stringify(row)}`);
  Logger.log(JSON.stringify(_strivePost(row)));
}

function listStriveTriggers() {
  const list = ScriptApp.getProjectTriggers()
    .filter((t) => /^strive/i.test(t.getHandlerFunction()))
    .map((t) => `${t.getHandlerFunction()} · ${t.getEventType()} · ${t.getTriggerSource()}`);
  Logger.log(list.length ? list.join('\n') : '(strive 트리거 없음)');
}

/**
 * 상단에 "Strive 동기화" 메뉴 추가. 기존 onOpen 과 공존하도록 설치형 트리거로 호출.
 * 설치: installStriveMenuTrigger 1회 실행.
 */
function addStriveMenu() {
  SpreadsheetApp.getUi()
    .createMenu('Strive 동기화')
    .addItem('📤 지금 신규 row 전송', 'striveSyncNewRows')
    .addSeparator()
    .addItem('🔄 Watermark 리셋 (전 row 재전송)', 'resetStriveWatermark')
    .addItem('🧪 마지막 row 1건 강제 전송', 'striveResendLastRow')
    .addSeparator()
    .addItem('⚙ onChange 트리거 설치', 'installStriveChangeTrigger')
    .addItem('⏰ 매시간 백업 트리거 설치', 'installStriveHourlyTrigger')
    .addItem('📋 Strive 트리거 목록', 'listStriveTriggers')
    .addToUi();
}

function installStriveMenuTrigger() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'addStriveMenu')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('addStriveMenu')
    .forSpreadsheet(SpreadsheetApp.getActiveSpreadsheet())
    .onOpen()
    .create();
  addStriveMenu();  // 지금 즉시 1회 렌더
  Logger.log('strive onOpen 트리거 설치 완료 + 메뉴 즉시 렌더');
}
