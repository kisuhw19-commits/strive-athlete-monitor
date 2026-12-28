// 세션 후 심박 강도: session_heart_rates 한 줄(활동 1건)을 읽기 쉽게 바꾸는 한 곳.
// 참고용 표시만 한다. 등급·점수·ACWR·처방에 쓰지 않는다. 기록이 없으면 0분이 아니라 "기록 없음".
// 시험: bun test ./frontend/tests/session-hr.test.ts
(function (root) {
  const SPORT = { soccer: '축구', running: '러닝', weightlifting: '근력 운동', 'functional fitness': '체력 훈련', cycling: '자전거', walking: '걷기', hiking: '등산', 'hiking/rucking': '등산', powerlifting: '파워리프팅', 'strength trainer': '근력 운동', activity: '종류 미확인' };
  // 저장은 12시 기준 오전·오후뿐이라 19시부터 시작한 활동은 여기서 야간으로 적는다 (앱의 시간대와 같은 기준)
  const periodOf = (r, start) => (start >= '19:00' ? '야간' : { morning: '오전', afternoon: '오후' }[r.period] || '');
  const SOURCE = { whoop: 'WHOOP', apple: 'Apple Watch', galaxy: 'Galaxy Watch' };
  const COLOR = ['#3A3F4C', '#6E95FF', '#34D399', '#C6F432', '#F5A524', '#FF5C5C'];
  const LOW_PCT = 80; // 심박이 잡힌 비율이 이보다 낮으면 참고용 (가정값, 실제 기록을 보고 정한다)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const min = (sec) => Math.round(sec / 60);

  // 종류는 WHOOP 에 적힌 것만 믿는다. 심박이나 시간으로 추측하지 않는다 (2026-12-28 소유자).
  // 종류가 없으면(activity) '종류 미확인'으로 두고, 선수가 WHOOP 앱에서 고치면 다음 수집 때 바뀐다
  const GYM = new Set(['weightlifting', 'powerlifting', 'functional fitness', 'strength trainer']);
  const kindOf = (s) => (s === 'soccer' ? 'soccer' : !s || s === 'activity' ? 'unknown' : GYM.has(s) ? 'gym' : 'other');

  // 심박이 없어도 거리나 시간이 있는 워치 운동은 버리지 않는다 (zones = null). WHOOP 은 구간이 없으면 채점 전이라 뺀다
  function view(r) {
    const z = Array.isArray(r?.zone_sec) && r.zone_sec.length === 6 ? r.zone_sec.map(Number) : null;
    const ok = z && z.every((v) => Number.isFinite(v) && v >= 0), total = ok ? z.reduce((a, v) => a + v, 0) : 0;
    const span = (Date.parse(r?.ended_at) - Date.parse(r?.started_at)) / 1000;
    if (!total && (!r || r.source === 'whoop' || !(span > 0))) return null;
    const pct = r.recorded_pct == null ? null : Number(r.recorded_pct), kind = kindOf(r.sport), dist = Number(r.distance_m);
    return {
      date: r.date, start: String(r.local_start || '').slice(0, 5), period: periodOf(r, String(r.local_start || '').slice(0, 5)), sport: SPORT[r.sport] || r.sport || '종류 미확인', kind, source: SOURCE[r.source] || r.source,
      length: min(r.moving_sec > 0 ? r.moving_sec : span), zones: total ? z : null, total,
      high: total ? min(z[4] + z[5]) : null, highPct: total ? Math.round(((z[4] + z[5]) / total) * 100) : null,
      avg: r.avg_hr, max: r.max_hr, pct, low: total > 0 && pct != null && pct < LOW_PCT,
      distance: kind !== 'gym' && dist > 0 ? dist : null, distSource: r.distSource || null, guess: total > 0 && !!r.hr_max_guess, watch: total > 0 && r.source !== 'whoop',
    };
  }
  // WHOOP 과 워치를 함께 차면 같은 운동이 두 줄로 온다. 짧은 쪽의 절반 이상 겹치면 한 활동으로 센다.
  // 심박은 더 많이 잡힌 쪽(같으면 WHOOP), 거리는 워치. 같은 기기끼리는 합치지 않는다
  function merge(rows) {
    const T = (r) => [Date.parse(r.started_at), Date.parse(r.ended_at)], out = [];
    const cover = (r) => (Array.isArray(r.zone_sec) && r.zone_sec.some((v) => v > 0) ? r.recorded_pct ?? 100 : -1);
    for (const r of [...rows].filter(Boolean).sort((a, b) => cover(b) - cover(a) || (b.source === 'whoop') - (a.source === 'whoop'))) {
      const [s, e] = T(r);
      const twin = out.find((o) => o.source !== r.source && ((x) => Math.min(e, x[1]) - Math.max(s, x[0]) >= Math.min(e - s, x[1] - x[0]) / 2)(T(o)));
      if (!twin) { out.push({ ...r }); continue; }
      if (kindOf(twin.sport) === 'unknown') twin.sport = r.sport;
      if (twin.distance_m == null && r.distance_m != null) { twin.distance_m = r.distance_m; twin.distSource = SOURCE[r.source] || r.source; }
    }
    return out;
  }
  // 최근 날짜 먼저, 같은 날은 이른 활동 먼저
  const list = (rows) => merge(rows || []).map(view).filter(Boolean).sort((a, b) => b.date.localeCompare(a.date) || a.start.localeCompare(b.start));
  const km = (m) => (m < 100 ? `${Math.round(m)}m` : `${(m / 1000).toFixed(m < 1000 ? 2 : 1)}km`);

  const bar = (v) => `<div class="hr-bar" role="img" aria-label="${v.zones.map((s, i) => `${i}구간 ${min(s)}분`).join(', ')}">${v.zones.map((s, i) => (s ? `<i style="flex:${s};background:${COLOR[i]}"></i>` : '')).join('')}</div>`;
  const head = (v) => `${esc(v.date.slice(5).replace('-', '/'))} ${esc(v.period)} ${esc(v.start)} · ${esc(v.sport)} · ${v.length}분${v.distance ? ` · ${km(v.distance)}` : ''}`;
  const lowTag = (v) => (v.low ? `<span class="hr-low">심박 ${Math.round(v.pct)}%만 잡힘 · 참고용</span>` : '');

  function html(rows) {
    const l = list(rows);
    if (!l.length) return '<div class="placeholder">기록 없음 — WHOOP 이나 워치로 운동을 기록하면 여기에 나옵니다.</div>';
    // 가장 최근 축구를 크게 보여준다. 훈련 뒤에 잡힌 짧은 활동이 앞에 오지 않게. 축구가 없으면 가장 최근 활동
    const v = l.find((x) => x.kind === 'soccer') || l[0], rest = l.filter((x) => x !== v);
    const zoneRow = (i) => `<tr><th scope="row"><i style="background:${COLOR[i]}"></i>${i}구간</th><td><div class="hr-line">${v.zones[i] ? `<i style="width:${(v.zones[i] / Math.max(...v.zones)) * 100}%;background:${COLOR[i]}"></i>` : ''}</div></td><td>${min(v.zones[i])}분</td></tr>`;
    const from = (x) => `${esc(x.source)}${x.distSource ? ` · 거리는 ${esc(x.distSource)}` : ''}${x.guess ? ' · 최대 심박 추정' : ''}`;
    return `<div class="hr-top"><div><b>${head(v)}</b>${lowTag(v)}<small>${from(v)} · 평균 ${v.avg ?? '—'} · 최고 ${v.max ?? '—'} bpm</small></div>
      ${v.zones ? `<div class="hr-key"><strong>${v.high}분</strong><small>4~5구간 (${v.highPct}%)</small></div>` : ''}</div>
      ${v.zones ? `<table class="hr-zones"><tbody>${[5, 4, 3, 2, 1, 0].map(zoneRow).join('')}</tbody></table>` : '<div class="placeholder">심박 기록 없음</div>'}
      ${rest.length ? `<h3 class="hr-h3">다른 활동</h3><ul class="hr-list">${rest.map((x) => `<li><div><span>${head(x)}</span><b>${x.zones ? `4~5구간 ${x.high}분 (${x.highPct}%)` : '심박 기록 없음'}</b></div>${x.zones ? bar(x) : ''}${lowTag(x)}</li>`).join('')}</ul>` : ''}
      <p class="cond-foot">활동을 켠 때부터 끈 때까지의 심박입니다. 늦게 끄면 정리 운동이나 이동 시간이 섞입니다. 짧은 스프린트와 근력 운동의 강도는 심박에 잘 나타나지 않으니 GPS·RPE 와 함께 보세요.${l.some((x) => x.watch) ? ' 워치와 WHOOP 은 구간을 나누는 방법이 달라 서로 비교하지 않습니다. 워치 거리는 팀 GPS 와 합치지 않습니다.' : ''}</p>`;
  }
  // ── PERSONAL DATA "지표 × 날짜" 표: RPE 아래 ZONE 5~0 ──
  // 드롭다운에서 고른 운동 하나만 보여준다. 운동 종류마다 한 묶음(축구 → 다른 운동 → 웨이트 → 종류 미확인). 다른 종류끼리 섞지 않는다. 같은 종류를 두 번 하면 그날 합계다. 걷기 등은 뺀다
  const NOT_TRAINING = new Set(['walking', 'dog walking', 'commuting', 'stroller walking', 'sauna', 'ice bath', 'massage therapy', 'meditation', 'gaming', 'driving']);
  const clock = (sec) => { const t = Math.round(sec); return `${Math.floor(t / 60)}'${String(t % 60).padStart(2, '0')}"`; };
  // 심박이 잡힌 시간(0구간 포함) 중 비율. 선수 상세 카드의 4~5구간 %와 같은 기준. 조금이라도 있으면 0%로 적지 않는다
  const share = (sec, total) => { const p = (sec / total) * 100; return sec > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`; };
  // 묶음 이름: 근력 운동은 종류가 달라도 '웨이트' 하나로
  const groupOf = (v) => (v.kind === 'gym' ? '웨이트' : v.sport);
  const RANK = { soccer: 0, other: 1, gym: 2, unknown: 3 };
  /** [{ name, kind, days: Map(날짜 → { zones, total, length, avg, low, items }) }] */
  function groups(rows) {
    const g = new Map();
    for (const v of list((rows || []).filter((r) => !NOT_TRAINING.has(r?.sport)))) {
      const name = groupOf(v), x = g.get(name) || { name, kind: v.kind, days: new Map() };
      g.set(name, x);
      const d = x.days.get(v.date) || { zones: [0, 0, 0, 0, 0, 0], total: 0, length: 0, distance: null, low: false, items: [] };
      x.days.set(v.date, d);
      if (v.zones) d.zones = d.zones.map((z, i) => z + v.zones[i]); if (v.distance) d.distance = (d.distance || 0) + v.distance; d.total += v.total; d.length += v.length; d.low = d.low || v.low; d.items.push(v);
      const hr = d.items.filter((a) => a.avg && a.total), sec = hr.reduce((n, a) => n + a.total, 0); // 평균 심박은 시간 비중으로
      d.avg = sec ? Math.round(hr.reduce((n, a) => n + a.avg * a.total, 0) / sec) : null;
    }
    return [...g.values()].sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.name.localeCompare(b.name, 'ko'));
  }
  // 운동 고르기: 한 번에 한 종류만 보여준다. 새로 열면 축구부터. 고른 운동이 그 선수에게 없으면 첫 묶음
  // 접기·펴기: 이 브라우저에 기억한다. 저장소를 못 쓰면 그 화면에서만 기억한다
  const KEY = 'strive.hrZonesFolded';
  let folded = false, picked = '축구';
  try { folded = root.localStorage?.getItem(KEY) === '1'; } catch { /* 저장소 사용 불가 */ }
  const arrow = () => `<span aria-hidden="true">${folded ? '▸' : '▾'}</span>`;
  function apply(doc, name) {
    doc?.querySelectorAll('[data-hr-group]').forEach((tr) => { tr.hidden = tr.dataset.hrGroup !== name || (folded && tr.classList.contains('hr-zone-detail')); });
    doc?.querySelectorAll('[data-hr-fold]').forEach((b) => { b.setAttribute('aria-expanded', String(!folded)); b.querySelector('span').outerHTML = arrow(); });
    doc?.querySelectorAll('[data-hr-pick]').forEach((el) => { el.value = name; });
  }
  function setFolded(v, doc) {
    folded = !!v;
    try { root.localStorage?.setItem(KEY, folded ? '1' : '0'); } catch { /* 저장소 사용 불가 */ }
    const now = [...(doc?.querySelectorAll('[data-hr-group]:not(.hr-zone-detail)') ?? [])].find((tr) => !tr.hidden);
    if (now) apply(doc, now.dataset.hrGroup);
  }
  function setPicked(name, doc) {
    picked = name; apply(doc, name);
    [...(doc?.querySelectorAll('[data-hr-pick]') ?? [])].find((el) => !el.closest('tr').hidden)?.focus(); // 고른 뒤에도 키보드로 이어서 쓸 수 있게
  }
  root.document?.addEventListener('click', (e) => { if (e.target.closest?.('[data-hr-fold]')) setFolded(!folded, root.document); });
  root.document?.addEventListener('change', (e) => { if (e.target.matches?.('[data-hr-pick]')) setPicked(e.target.value, root.document); });

  // rows: 배열 / null = 불러오지 못함. 0초(0'00")와 기록 없음(—)을 구분한다
  function tableRows(dates, rows, today) {
    const one = (text) => `<tr class="hr-zone-row"><td class="metric">액티비티</td><td class="n" colspan="${dates.length}" style="color:var(--slate-500)">${text}</td></tr>`;
    if (!rows) return one('불러오지 못했습니다');
    const list = groups(rows).filter((g) => dates.some((d) => g.days.has(d)));
    if (!list.length) return one('이 기간에 활동 기록 없음');
    const small = (t) => `<span style="font-size:.85em;color:var(--slate-500)">${t}</span>`;
    const star = (v) => (v.low ? '<span style="color:var(--st-warn, var(--amber))" aria-label="참고용">*</span>' : '');
    const cells = (g, draw, tip) => dates.map((d) => {
      const v = g.days.get(d), cls = d === today ? 'n today-col' : 'n';
      return v && v.total ? `<td class="${cls}" title="${esc(v.items.map((x) => `${x.start} ${x.sport} ${x.length}분${tip(x)}${x.low ? ` · 심박 ${Math.round(x.pct)}%만 잡힘` : ''}`).join('\n'))}" style="white-space:nowrap">${draw(v)}${star(v)}</td>` : `<td class="${cls} n-null">—</td>`;
    }).join('');
    const now = (list.find((g) => g.name === picked) || list[0]).name;
    const kindDays = (g) => dates.filter((d) => g.days.has(d));
    const button = `background:none;border:0;color:inherit;font:inherit;text-align:left;cursor:pointer;padding:4px 0;white-space:nowrap`;
    const block = (g) => {
      const n = esc(g.name), off = g.name !== now, warn = g.kind === 'unknown' ? ';color:var(--st-warn, var(--amber))' : '';
      // 고르지 않은 운동도 한 날이면 '+1' 로 알린다. 안 보인다고 안 한 것으로 읽히지 않게
      const more = (d) => {
        const o = list.filter((x) => x !== g && x.days.has(d)).map((x) => `${x.name} ${x.days.get(d).length}분`);
        return o.length ? ` <span title="${esc(`이날 다른 활동: ${o.join(', ')}`)}" aria-label="${esc(`이날 다른 활동 ${o.join(', ')}`)}" style="font-size:.8em;border:1px solid currentColor;border-radius:8px;padding:0 5px;color:var(--slate-500)">+${o.length}</span>` : '';
      };
      const top = dates.map((d) => {
        const v = g.days.get(d), cls = d === today ? 'n today-col' : 'n';
        if (!v) return `<td class="${cls} n-null" style="white-space:nowrap">—${more(d)}</td>`;
        const tip = v.items.map((x) => `${x.start} ${x.sport} ${x.length}분${x.avg ? ` · 평균 ${x.avg}` : ''}`).join('\n');
        return `<td class="${cls}" title="${esc(tip)}" style="white-space:nowrap${warn}">${v.length}분${v.avg ? ` ${small(`평균 ${v.avg}`)}` : v.total ? '' : ` ${small('심박 없음')}`}${star(v)}${more(d)}</td>`;
      }).join('');
      const pick = list.length > 1
        ? `<select data-hr-pick aria-label="볼 운동" style="font:inherit;color:inherit;background:var(--bg-card, #14161C);border:1px solid var(--slate-500);border-radius:6px;padding:3px 2px;width:116px;display:block;margin-top:2px">${list.map((x) => `<option value="${esc(x.name)}"${x === g ? ' selected' : ''} style="color:#111;background:#fff">${esc(x.name)} (${kindDays(x).length}일)</option>`).join('')}</select>`
        : `· ${n}`;
      return `<tr class="hr-zone-row" data-hr-group="${n}"${off ? ' hidden' : ''}><td class="metric" style="white-space:nowrap"><button type="button" data-hr-fold aria-expanded="${!folded}" title="심박 구간 접기·펴기" style="${button}">${arrow()} 액티비티</button> ${pick}</td>${top}</tr>`
        // 거리: 이 기간에 거리가 있는 운동에만. 접어도 보인다
        + (dates.some((d) => g.days.get(d)?.distance) ? `<tr class="hr-zone-row" data-hr-group="${n}"${off ? ' hidden' : ''}><td class="metric" style="padding-left:28px">거리</td>${dates.map((d) => {
          const v = g.days.get(d), cls = d === today ? 'n today-col' : 'n';
          return v?.distance ? `<td class="${cls}" title="${esc(v.items.filter((x) => x.distance).map((x) => `${x.start} ${x.sport} ${km(x.distance)} · ${x.distSource || x.source}`).join('\n'))}">${km(v.distance)}</td>` : `<td class="${cls} n-null">—</td>`;
        }).join('')}</tr>` : '')
        + [5, 4, 3, 2, 1, 0].map((z) => `<tr class="hr-zone-row hr-zone-detail" data-hr-group="${n}"${off || folded ? ' hidden' : ''}><td class="metric" style="padding-left:28px"><i style="display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:6px;background:${z ? COLOR[z] : 'var(--slate-500)'}"></i>ZONE ${z}</td>${
          cells(g, (v) => `${clock(v.zones[z])} ${small(`(${esc(share(v.zones[z], v.total))})`)}`, (x) => (x.zones ? `: ${clock(x.zones[z])} (${share(x.zones[z], x.total)})` : ': 심박 없음'))}</tr>`).join('');
    };
    const note = (t) => `<tr class="hr-zone-row"><td class="metric"></td><td colspan="${dates.length}" style="font-size:11px;color:var(--slate-500);text-align:left">${t}</td></tr>`;
    const shown = list.flatMap((g) => dates.flatMap((d) => g.days.get(d)?.items || []));
    return list.map(block).join('')
      + list.filter((g) => g.kind === 'unknown').map((g) => note(`종류 미확인 활동: ${kindDays(g).map((d) => esc(d.slice(5).replace('-', '/'))).join(', ')}. 선수가 WHOOP 앱에서 운동 종류를 고르면 다음 수집 때 바뀝니다.`)).join('')
      + (list.some((g) => dates.some((d) => g.days.get(d)?.low)) ? note(`* 심박이 ${LOW_PCT}% 미만으로 잡힌 활동 포함 · 참고용`) : '')
      + (shown.some((x) => x.watch) ? note(`워치 심박 구간은 최대 심박 기준${shown.some((x) => x.guess) ? '(최대 심박은 추정)' : ''}이라 WHOOP 구간과 비교하지 않습니다. 워치 거리는 팀 GPS 에 더하지 않습니다.`) : '');
  }
  const CSS = `.hr-top{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;margin-bottom:12px}.hr-top small{display:block;color:var(--sub);margin-top:4px;font-size:12px}
.hr-key{text-align:right;white-space:nowrap}.hr-key strong{font-size:26px;line-height:1.1}.hr-zones{width:100%;border-collapse:collapse;font-size:13px}.hr-zones th{text-align:left;font-weight:500;white-space:nowrap;width:74px;padding:4px 0}
.hr-zones th i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:6px}.hr-zones td:last-child{text-align:right;width:52px;font-variant-numeric:tabular-nums}.hr-line i{display:block;height:12px;border-radius:3px;min-width:2px}
.hr-h3{font-size:13px;color:var(--sub);margin:18px 0 6px}.hr-list{list-style:none;margin:0;padding:0}.hr-list li{padding:9px 0;border-top:1px solid var(--border-subtle);font-size:13px}.hr-list li>div:first-child{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
.hr-bar{display:flex;gap:1px;height:8px;margin-top:7px;border-radius:3px;overflow:hidden}.hr-low{display:inline-block;margin:4px 0 0 6px;color:var(--amber);font-size:12px}`;
  root.StriveSessionHr = { view, list, html, groups, clock, tableRows, setFolded, setPicked, CSS };
})(typeof window !== 'undefined' ? window : globalThis);
