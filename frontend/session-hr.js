// 세션 후 심박 강도: session_heart_rates 한 줄(활동 1건)을 읽기 쉽게 바꾸는 한 곳.
// 참고용 표시만 한다. 등급·점수·ACWR·처방에 쓰지 않는다. 기록이 없으면 0분이 아니라 "기록 없음".
// 시험: bun test ./frontend/tests/session-hr.test.ts
(function (root) {
  const SPORT = { soccer: '축구', running: '달리기', weightlifting: '근력 운동', 'functional fitness': '체력 훈련', cycling: '자전거', walking: '걷기', activity: '활동' };
  const PERIOD = { morning: '오전', afternoon: '오후' };
  const SOURCE = { whoop: 'WHOOP', apple: 'Apple Watch', galaxy: 'Galaxy Watch' };
  const COLOR = ['#3A3F4C', '#6E95FF', '#34D399', '#C6F432', '#F5A524', '#FF5C5C'];
  const LOW_PCT = 80; // 심박이 잡힌 비율이 이보다 낮으면 참고용 (가정값, 실제 기록을 보고 정한다)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const min = (sec) => Math.round(sec / 60);

  function view(r) {
    const z = Array.isArray(r?.zone_sec) && r.zone_sec.length === 6 ? r.zone_sec.map(Number) : null;
    if (!z || z.some((v) => !Number.isFinite(v) || v < 0)) return null;
    const total = z.reduce((a, v) => a + v, 0);
    if (!total) return null;
    const pct = r.recorded_pct == null ? null : Number(r.recorded_pct);
    return {
      date: r.date, start: String(r.local_start || '').slice(0, 5), period: PERIOD[r.period] || '', sport: SPORT[r.sport] || r.sport || '활동', source: SOURCE[r.source] || r.source,
      length: min((Date.parse(r.ended_at) - Date.parse(r.started_at)) / 1000), zones: z, total,
      high: min(z[4] + z[5]), highPct: Math.round(((z[4] + z[5]) / total) * 100),
      avg: r.avg_hr, max: r.max_hr, pct, low: pct != null && pct < LOW_PCT,
    };
  }
  // 최근 날짜 먼저, 같은 날은 이른 활동 먼저
  const list = (rows) => (rows || []).map(view).filter(Boolean).sort((a, b) => b.date.localeCompare(a.date) || a.start.localeCompare(b.start));

  const bar = (v) => `<div class="hr-bar" role="img" aria-label="${v.zones.map((s, i) => `${i}구간 ${min(s)}분`).join(', ')}">${v.zones.map((s, i) => (s ? `<i style="flex:${s};background:${COLOR[i]}"></i>` : '')).join('')}</div>`;
  const head = (v) => `${esc(v.date.slice(5).replace('-', '/'))} ${esc(v.period)} ${esc(v.start)} · ${esc(v.sport)} · ${v.length}분`;
  const lowTag = (v) => (v.low ? `<span class="hr-low">심박 ${Math.round(v.pct)}%만 잡힘 · 참고용</span>` : '');

  function html(rows) {
    const l = list(rows);
    if (!l.length) return '<div class="placeholder">기록 없음 — 훈련할 때 WHOOP 을 차고 활동을 기록하면 여기에 나옵니다.</div>';
    const [v, ...rest] = l;
    const zoneRow = (i) => `<tr><th scope="row"><i style="background:${COLOR[i]}"></i>${i}구간</th><td><div class="hr-line">${v.zones[i] ? `<i style="width:${(v.zones[i] / Math.max(...v.zones)) * 100}%;background:${COLOR[i]}"></i>` : ''}</div></td><td>${min(v.zones[i])}분</td></tr>`;
    return `<div class="hr-top"><div><b>${head(v)}</b>${lowTag(v)}<small>${esc(v.source)} · 평균 ${v.avg ?? '—'} · 최고 ${v.max ?? '—'} bpm</small></div>
      <div class="hr-key"><strong>${v.high}분</strong><small>4~5구간 (${v.highPct}%)</small></div></div>
      <table class="hr-zones"><tbody>${[5, 4, 3, 2, 1, 0].map(zoneRow).join('')}</tbody></table>
      ${rest.length ? `<h3 class="hr-h3">지난 활동</h3><ul class="hr-list">${rest.map((x) => `<li><div><span>${head(x)}</span><b>4~5구간 ${x.high}분 (${x.highPct}%)</b></div>${bar(x)}${lowTag(x)}</li>`).join('')}</ul>` : ''}
      <p class="cond-foot">활동을 켠 때부터 끈 때까지의 심박입니다. 늦게 끄면 정리 운동이나 이동 시간이 섞입니다. 짧은 스프린트와 근력 운동의 강도는 심박에 잘 나타나지 않으니 GPS·RPE 와 함께 보세요.</p>`;
  }
  // ── PERSONAL DATA "지표 × 날짜" 표: RPE 아래 ZONE 5~1 ──
  // 하루 값 = 그날 활동의 합. 훈련이 아닌 활동은 뺀다 (WHOOP 이 걷기 등을 자동으로 잡는다)
  const NOT_TRAINING = new Set(['walking', 'dog walking', 'commuting', 'stroller walking', 'sauna', 'ice bath', 'massage therapy', 'meditation', 'gaming', 'driving']);
  const clock = (sec) => { const t = Math.round(sec); return `${Math.floor(t / 60)}'${String(t % 60).padStart(2, '0')}"`; };
  function byDay(rows) {
    const m = new Map();
    for (const v of list((rows || []).filter((r) => !NOT_TRAINING.has(r?.sport)))) {
      const d = m.get(v.date) || { zones: [0, 0, 0, 0, 0, 0], low: false, items: [] };
      d.zones = d.zones.map((x, i) => x + v.zones[i]); d.low = d.low || v.low; d.items.push(v);
      m.set(v.date, d);
    }
    return m;
  }
  // 접기·펴기: 이 브라우저에 기억한다. 저장소를 못 쓰면 그 화면에서만 기억한다
  const KEY = 'strive.hrZonesFolded';
  let folded = false;
  try { folded = root.localStorage?.getItem(KEY) === '1'; } catch { /* 저장소 사용 불가 */ }
  const foldLabel = () => `<span aria-hidden="true">${folded ? '▸' : '▾'}</span> 심박 구간`;
  function setFolded(v, doc) {
    folded = !!v;
    try { root.localStorage?.setItem(KEY, folded ? '1' : '0'); } catch { /* 저장소 사용 불가 */ }
    doc?.querySelectorAll('.hr-zone-detail').forEach((tr) => { tr.hidden = folded; });
    doc?.querySelectorAll('[data-hr-fold]').forEach((b) => { b.setAttribute('aria-expanded', String(!folded)); b.innerHTML = foldLabel(); });
  }
  root.document?.addEventListener('click', (e) => { if (e.target.closest?.('[data-hr-fold]')) setFolded(!folded, root.document); });

  // rows: 배열 / null = 불러오지 못함. 0초(0'00")와 기록 없음(—)을 구분한다
  function tableRows(dates, rows, today) {
    const one = (text) => `<tr class="hr-zone-row"><td class="metric">심박 구간</td><td class="n" colspan="${dates.length}" style="color:var(--slate-500)">${text}</td></tr>`;
    if (!rows) return one('불러오지 못했습니다');
    const m = byDay(rows);
    if (!dates.some((d) => m.has(d))) return one('이 기간에 WHOOP 활동 기록 없음');
    const detail = `class="hr-zone-row hr-zone-detail"${folded ? ' hidden' : ''}`;
    const toggle = `<tr class="hr-zone-row"><td class="metric"><button type="button" data-hr-fold aria-expanded="${!folded}" title="심박 구간 접기·펴기" style="background:none;border:0;color:inherit;font:inherit;text-align:left;cursor:pointer;width:100%;padding:4px 0">${foldLabel()}</button></td>${dates.map((d) => `<td class="${d === today ? 'n today-col' : 'n'}"></td>`).join('')}</tr>`;
    return toggle + [5, 4, 3, 2, 1].map((z) => `<tr ${detail}><td class="metric"><i style="display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:6px;background:${COLOR[z]}"></i>ZONE ${z}</td>${dates.map((d) => {
      const v = m.get(d), cls = d === today ? 'n today-col' : 'n';
      if (!v) return `<td class="${cls} n-null">—</td>`;
      const tip = v.items.map((x) => `${x.period} ${x.start} ${x.sport} ${x.length}분: ${clock(x.zones[z])}${x.low ? ` (심박 ${Math.round(x.pct)}%만 잡힘)` : ''}`).join('\n');
      return `<td class="${cls}" title="${esc(tip)}">${clock(v.zones[z])}${v.low ? '<span style="color:var(--st-warn, var(--amber))" aria-label="참고용">*</span>' : ''}</td>`;
    }).join('')}</tr>`).join('')
      + (dates.some((d) => m.get(d)?.low) ? `<tr ${detail}><td class="metric"></td><td colspan="${dates.length}" style="font-size:11px;color:var(--slate-500);text-align:left">* 심박이 ${LOW_PCT}% 미만으로 잡힌 활동 포함 · 참고용</td></tr>` : '');
  }
  const CSS = `.hr-top{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;margin-bottom:12px}.hr-top small{display:block;color:var(--sub);margin-top:4px;font-size:12px}
.hr-key{text-align:right;white-space:nowrap}.hr-key strong{font-size:26px;line-height:1.1}.hr-zones{width:100%;border-collapse:collapse;font-size:13px}.hr-zones th{text-align:left;font-weight:500;white-space:nowrap;width:74px;padding:4px 0}
.hr-zones th i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:6px}.hr-zones td:last-child{text-align:right;width:52px;font-variant-numeric:tabular-nums}.hr-line i{display:block;height:12px;border-radius:3px;min-width:2px}
.hr-h3{font-size:13px;color:var(--sub);margin:18px 0 6px}.hr-list{list-style:none;margin:0;padding:0}.hr-list li{padding:9px 0;border-top:1px solid var(--border-subtle);font-size:13px}.hr-list li>div:first-child{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
.hr-bar{display:flex;gap:1px;height:8px;margin-top:7px;border-radius:3px;overflow:hidden}.hr-low{display:inline-block;margin:4px 0 0 6px;color:var(--amber);font-size:12px}`;
  root.StriveSessionHr = { view, list, html, byDay, clock, tableRows, setFolded, CSS };
})(typeof window !== 'undefined' ? window : globalThis);
