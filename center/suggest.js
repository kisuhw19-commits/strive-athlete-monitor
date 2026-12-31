// 오늘 프로그램 제안 규칙과 통증 확인. 화면 없이 시험할 수 있는 순수 함수만 둔다 (AI 를 부르지 않는다).
// 기준: 프로젝트 문서 strive-센터용-기획.md 3-2절과 시안. 통증 확인(risk, areaCode)은 서버의 center_risk, center_area_code 와 같은 답을 낸다.
// 시험: bun test ./center/tests, 서버와의 비교는 center/supabase/check.py
(function (root) {
  const TYPES = { train: '훈련', boost: '보강', act: '액티베이션', rest: '회복' };
  // 종류마다 묶음과 그 묶음에서 제안하는 운동 수
  const GROUPS = {
    train: { 근력: 2, 점프: 1, 스피드: 1, 코어: 1 },
    boost: { 코어: 3, '부상 예방': 2, 상체: 2 },
    act: { 가동성: 2, 활성화: 3, 코어: 1 },
    rest: { '가벼운 유산소': 1, 폼롤러: 2, 스트레칭: 2, 요가: 2 },
  };
  const NEAR = 2;       // 경기 며칠 전부터 가볍게 하나
  const LAST = 1;       // 경기 전날과 당일: 액티베이션까지만 (2026-12-28 성환). 피곤하거나 어제 뛰었으면 회복
  const FRESH = 2;      // 레슨 기록이 이보다 적으면 "막 시작한 회원"
  const PLAYED = 60;    // 어제 경기에서 이 시간(분) 이상 뛰면 회복만
  const AREAS = { ham: '허벅지 뒤', quad: '허벅지 앞', groin: '사타구니', glute: '엉덩이', knee: '무릎', calf: '종아리', ankle: '발목', foot: '발', back: '허리', shoulder: '어깨' };
  const LOAD = { heavy: '고중량', jump: '점프·스프린트', eccentric: '강한 이심성' };
  // 기록 방식: [이름, 단위, 한 번에 바꾸는 값]
  const KIND = {
    kg: [['무게', 'kg', 2.5], ['횟수', '회', 1]], reps: [['횟수', '회', 1]], time: [['시간', '초', 5]],
    min: [['시간', '분', 1]], run: [['거리', 'm', 5], ['기록', '초', 0.05]],
  };
  const FIRST = { kg: [[null, 8], [null, 8], [null, 8]], reps: [[8], [8], [8]], time: [[20], [20]], min: [[10]], run: [[20, 3.5], [20, 3.5], [20, 3.5]] };
  const copy = (sets) => sets.map((r) => [...r]);

  // ───── 통증 확인: 서버와 같은 규칙 ─────
  const CODE = { '허벅지 앞': 'quad', 햄스트링: 'ham', '허벅지 뒤': 'ham', 사타구니: 'groin', 엉덩이: 'glute', 무릎: 'knee', 종아리: 'calf', 발목: 'ankle', 발: 'foot', 허리: 'back', 어깨: 'shoulder' };
  const areaCode = (name) => CODE[String(name ?? '').trim()] || 'unknown';
  const LOWER = ['ham', 'quad', 'groin', 'glute', 'knee', 'calf', 'ankle', 'foot', 'back'];
  // null = 확인할 것 없음, area = 아픈 부위에 부담, unknown = 부위를 알 수 없음
  function risk(pain, areas, load) {
    if (!pain || !pain.length) return null;
    if (areas == null) return 'unknown';
    if (areas.some((a) => pain.includes(a))) return 'area';
    const onlyShoulder = areas.length > 0 && areas.every((a) => a === 'shoulder');
    if (load && !onlyShoulder && pain.some((a) => LOWER.includes(a))) return 'area';
    return pain.includes('unknown') && areas.length > 0 ? 'unknown' : null;
  }

  // ───── 추천 종류 ─────
  // c = { away, md(경기까지 남은 날, 모르면 undefined), pain[], part, quote, tired, tiredText, played, playedMin, fresh, ask, okText, matchText }
  const hurts = (c) => c.pain && c.pain.length > 0;
  const near = (c) => c.md !== undefined && c.md <= NEAR;
  const last = (c) => c.md !== undefined && c.md <= LAST;
  const heavy = (type) => type === 'train' || type === 'boost';
  const advise = (c) => (c.played || (last(c) && c.tired) ? 'rest' : last(c) ? 'act' : hurts(c) ? 'boost' : c.tired ? 'rest' : near(c) || c.away ? 'boost' : 'train');
  function reason(c) {
    if (hurts(c)) return `${c.part} 통증이 있어 ${{ boost: '부담이 가지 않는 코어와 상체 보강을', act: `부담이 가지 않는 액티베이션만`, rest: '부담이 가지 않는 회복 운동을' }[advise(c)]} 추천합니다.${last(c) ? ` ${c.matchText}입니다.` : ''}`;
    if (c.tired) return `${c.tiredText || '많이 피곤하다고 답했습니다.'}${last(c) ? ` ${c.matchText}라 액티베이션 대신` : ''} 회복을 추천합니다.`;
    if (c.played) return `어제 경기에서 ${c.playedMin}분 뛰었습니다. 회복을 추천합니다.`;
    if (last(c)) return `${c.md ? '내일' : '오늘'} 경기입니다. 액티베이션 정도만 추천합니다. 몸이 무거워 보이면 회복으로 바꾸세요.`;
    return `${c.okText}${near(c) ? ' 경기가 가까워 보강을 추천합니다.' : c.away ? ' 오늘 레슨이 없어 혼자 할 수 있는 보강을 추천합니다.' : ''}`;
  }
  const groupsFor = (c, type) => (type === 'train' ? ['근력', '점프', '코어'] : type === 'boost' ? (hurts(c) ? ['코어', '상체'] : ['코어', '부상 예방']) : Object.keys(GROUPS[type]));
  // 훈련과 보강에 모두 쓰는 상체 운동(푸시업)은 훈련에서는 근력으로 본다
  // 액티베이션에서는 부상 예방·상체 운동을 활성화로, 회복에서는 가동성을 스트레칭으로 본다
  const groupOf = (e, type) => (type === 'train' && e.group === '상체' ? '근력' : type === 'act' && ['부상 예방', '상체'].includes(e.group) ? '활성화' : type === 'rest' && e.group === '가동성' ? '스트레칭' : e.group);

  // 규칙이 빼는 이유. null 이면 제안할 수 있다
  function cutBy(e, c, type, has) {
    if (e.areas == null) return '부위 정보 없음';
    if (e.kind === 'kg' && !has) return '지난 무게 없음';
    if (risk(c.pain, e.areas, e.load)) return '아픈 부위에 부담';
    if (type === 'rest') return null;
    if (c.played) return '어제 경기를 뜀';
    if (last(c) && heavy(type)) return '경기 전날·당일, 액티베이션까지만';
    if (type === 'act') return e.load ? `액티베이션에 맞지 않음, ${LOAD[e.load]}` : null;
    if (near(c) && e.load) return `경기가 가까움, ${LOAD[e.load]}`;
    if (near(c) && !has && groupOf(e, type) !== '코어') return '경기가 가까움, 처음 하는 운동';
    if (e.load && c.tired) return `많이 피곤함, ${LOAD[e.load]}`;
    if (e.load && c.fresh) return `아직 익숙하지 않음, ${LOAD[e.load]}`;
    if (e.load && c.away) return `혼자 하는 운동, ${LOAD[e.load]}`;
    return null;
  }

  /**
   * @param lib  운동 목록 [{ id, name, kind, types, group, areas, load, sets }]
   * @param past { last(name) → 지난 세트 | null, aim(name) → 지난 레슨에서 정한 세트 | null }
   * @param on   켠 묶음, off 코치가 뺀 운동과 이미 넣은 운동 이름
   */
  function suggest(lib, past, c, type, on, off) {
    const out = [];
    for (const g of Object.keys(GROUPS[type])) {
      if (!on.includes(g)) continue;
      const fit = lib.filter((e) => e.types.includes(type) && groupOf(e, type) === g && !off.includes(e.name) && !cutBy(e, c, type, !!past.last(e.name)));
      fit.sort((a, b) => (past.last(b.name) ? 1 : 0) - (past.last(a.name) ? 1 : 0));
      for (const e of fit.slice(0, GROUPS[type][g])) {
        const was = past.last(e.name), aim = !c.tired && !hurts(c) && !near(c) ? past.aim(e.name) : null;
        const sets = copy(aim || was || (type === 'boost' ? e.sets.slice(0, 2) : e.sets));
        if (c.tired && type !== 'rest' && sets.length > 1) sets.pop();
        out.push({ id: e.id, n: e.name, k: e.kind, g, was, sets, aim: !!aim, source: 'suggested', first: copy(sets) });
      }
    }
    return out;
  }
  // 규칙이 뺀 운동과 이유. 저장할 때 함께 남긴다
  const cutList = (lib, past, c, type, on) => lib.filter((e) => e.types.includes(type) && on.includes(groupOf(e, type)))
    .map((e) => ({ name: e.name, why: cutBy(e, c, type, !!past.last(e.name)) })).filter((x) => x.why);

  // 코치가 직접 넣는 운동의 확인. pain 이면 "그래도 넣을까요?" 를 묻고, 아니면 표시만 한다
  function check(e, name, c) {
    const r = risk(c.pain, e ? e.areas : null, e ? e.load : null);
    if (r === 'area') return { pain: true, risk: r, ask: `${c.part} 통증이 있습니다. ${name} 운동은 부담이 갈 수 있습니다.`, short: '아픈 부위에 부담' };
    if (r) return { pain: true, risk: r, ask: e && e.areas != null ? `아픈 부위를 정확히 알 수 없습니다. ${name} 운동에 부담이 없는지 확인하세요.` : `부위 정보가 없는 운동입니다. ${c.part} 통증에 부담이 없는지 확인하세요.`, short: '부위 확인 필요' };
    if (!e || !e.load) return null;
    const w = LOAD[e.load];
    return near(c) ? { short: `경기가 가까움, ${w}` } : c.played ? { short: `어제 경기를 뜀, ${w}` } : c.tired ? { short: `많이 피곤함, ${w}` } : null;
  }
  const newSets = (e, kind, was) => copy(was || (e && e.sets && e.sets.length ? e.sets : FIRST[kind]));
  const needWeight = (x) => x.k === 'kg' && x.sets.some((r) => !(r[0] > 0));

  // 저장한 프로그램 불러오기: 무게는 그 회원의 지난 무게, 없으면 비운다. 아픈 부위에 부담이 가는 운동은 뺀다
  function useProgram(program, lib, past, c, have) {
    const left = [], items = [];
    for (const p of program.items) {
      if (have.includes(p.name)) continue;
      const e = lib.find((x) => x.id === p.exercise_id) || null;
      if ((check(e, p.name, c) || {}).pain) { left.push(p.name); continue; }
      const was = past.last(p.name);
      items.push({ id: p.exercise_id, n: p.name, k: p.kind, g: program.name, was, source: 'saved_program', sets: p.sets.map((r) => (p.kind === 'kg' ? [was ? was[was.length - 1][0] : null, r[1]] : [...r])) });
    }
    return { items, left };
  }

  // 지난 레슨에서 코치가 글로 정한 무게("트랩바 82.5kg 시도"). 운동 이름의 첫 낱말 바로 뒤에 적힌 kg 만 읽고, 지난 무게와 20% 넘게 다르면 쓰지 않는다
  function aimFrom(text, name, last) {
    const word = String(name).split(' ')[0];
    if (!text || !last || word.length < 2) return null;
    const m = new RegExp(`${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^0-9.,]{0,12}(\\d+(?:\\.\\d+)?)\\s*kg`, 'i').exec(text), v = m ? Number(m[1]) : 0;
    const top = Math.max(...last.map((r) => r[0] || 0));
    return v > 0 && top > 0 && Math.abs(v - top) / top <= 0.2 ? last.map((r) => [v, r[1]]) : null;
  }

  // ───── 코치 한마디 초안. 코치가 고쳐서 보내며 자동으로 보내지 않는다 ─────
  function draft(c, type) {
    const note = type === 'note';
    if (hurts(c)) {
      return `${c.part}${note ? ' 통증은 지금 어때요? 오늘 훈련 전에 알려 주세요.'
        : type === 'rest' ? ' 통증이 있다고 해서 오늘은 가볍게 풀기만 해요. 하다가 아프면 멈추고 바로 알려 주세요.'
          : ' 통증이 있다고 해서 그쪽에 부담이 가지 않는 운동만 골랐어요. 하다가 아프면 멈추고 바로 알려 주세요.'}`;
    }
    if (c.played) return `어제 ${c.playedMin}분 뛰느라 고생했어요. ${note ? '오늘 몸은 어때요?' : '오늘은 풀어 주는 운동만 하고 푹 쉬세요.'}`;
    if (note) {
      if (c.ask) return '며칠 소식이 없어서 연락했어요. 요즘 몸 상태는 어때요?';
      if (c.md === 0) return '오늘 경기네요. 준비한 대로 하고 와요. 끝나고 몸 상태 알려 주세요.';
      return `${c.md === undefined ? '요즘 훈련은 어때요?' : `${c.matchText} 준비는 잘 되고 있어요?`} 불편한 곳이 있으면 언제든 알려 주세요.`;
    }
    if (c.tired) return '많이 피곤하다고 해서 오늘은 가볍게 준비했어요. 무리하지 마세요.';
    if (c.md === 0) return `오늘 경기 전에 가볍게 ${type === 'act' ? '몸을 깨워' : '풀어'} 주세요. 잘하고 와요.`;
    if (c.md === 1) return `내일 경기네요. 오늘은 ${type === 'act' ? '몸을 깨우는 운동' : '가볍게 푸는 운동'}만 짧게 하고 푹 쉬세요.`;
    if (c.md) return `${c.matchText}까지 ${c.md}일 남았어요. 오늘은 ${{ train: '운동', boost: '보강', act: '가벼운 활성화 운동', rest: '회복 운동' }[type]}만 짧게 하고 컨디션을 유지해요.`;
    return '오늘은 짧게 이것만 해 봐요.';
  }
  // 코치가 직접 넣은 운동이 있으면 "부담이 가지 않는 운동만 골랐어요" 라고 말하지 않는다
  const plain = (c) => (hurts(c) ? '몸 상태를 보고 운동을 준비했어요. 하다가 아프면 멈추고 바로 알려 주세요.' : '오늘 할 운동을 준비했어요. 불편하면 멈추고 알려 주세요.');

  // 제안 아래에 보여주는 "무엇을 뺐는지"
  function cutText(c, type, coachRisky) {
    if (heavy(type) && !coachRisky && last(c) && !c.played) return `${c.matchText}라 액티베이션과 회복만 제안합니다. 필요하면 "+ 운동 추가"로 직접 넣으세요.`;
    if (hurts(c)) return coachRisky ? '코치가 넣은 운동 중에 아픈 부위를 확인해야 하는 운동이 있습니다. 아프면 멈추게 하세요.' : '아픈 부위에 부담이 가는 운동은 뺐습니다. 하는 동안 아프면 멈추세요.';
    if (type === 'rest') return '';
    if (type === 'act' && !c.played) return '몸을 깨우는 정도로만 합니다. 끝났을 때 힘든 정도가 10점 중 3~4를 넘지 않게 하세요.';
    if (c.played) return '어제 경기를 60분 이상 뛰어 오늘은 회복만 제안합니다.';
    if (c.tired) return '점프, 고중량, 강한 이심성 운동을 빼고 세트를 줄였습니다.';
    if (near(c)) return '경기가 가까워 고중량, 점프, 강한 이심성 운동, 처음 하는 운동(코어 제외)을 뺐습니다.';
    if (c.fresh) return '아직 익숙하지 않아 점프와 고중량을 뺐습니다.';
    if (c.away) return '혼자 하는 운동이라 고중량, 점프, 강한 이심성 운동을 뺐습니다.';
    return '';
  }

  // ───── 세트를 글로 ─────
  const num = (v) => (v == null ? '–' : String(Math.round(v * 100) / 100));
  const best = (s, k) => s.reduce((a, b) => ((k === 'run' ? (b[1] ?? Infinity) < (a[1] ?? Infinity) : (b[0] || 0) > (a[0] || 0) || ((b[0] || 0) === (a[0] || 0) && (b[1] || 0) > (a[1] || 0))) ? b : a));
  function say(s, k) {
    const t = best(s, k).slice(0, KIND[k].length).map((v, i) => num(v) + KIND[k][i][1]), same = s.every((r) => r.join() === s[0].join());
    return k === 'min' && s.length === 1 ? t[0] : same ? `${t.join(' × ')} × ${s.length}세트` : `${s.length}세트, 최고 ${t.join(' ')}`;
  }

  root.CenterSuggest = { TYPES, GROUPS, AREAS, LOAD, KIND, FIRST, NEAR, FRESH, PLAYED, areaCode, risk, advise, reason, groupsFor, groupOf, cutBy, suggest, cutList, check, newSets, needWeight, useProgram, aimFrom, draft, plain, cutText, num, best, say, copy };
})(typeof window === 'undefined' ? globalThis : window);
