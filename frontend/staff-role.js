// 스태프 역할 — 역할 이름, 역할별로 보이는 화면, 열람 전용 처리를 한 곳에서 한다.
// 실제 권한은 서버(supabase/staff-roles.sql)가 확인한다. 여기서는 못 쓰는 버튼을 보이지 않게 할 뿐이다.
// 저장·수정·삭제·업로드·승인 버튼을 새로 만들면 data-write 를 붙인다. 열람 전용 계정에서 자동으로 숨는다.
(function (root) {
  const ROLES = {
    medical_trainer: { name: '의무 트레이너', desc: '부상 등록과 복귀 단계 관리. MEDICAL 화면만 사용합니다.' },
    physical_coach:  { name: '피지컬 코치',   desc: '코치 기능 전체와 부상 관리. 진단명과 의무 메모도 봅니다.' },
    coach:           { name: '코치',          desc: '일정, 훈련, 선수 관리. 진단명은 보이지 않습니다.' },
    head_coach:      { name: '감독',          desc: '코치와 같은 기능을 씁니다. 진단명은 보이지 않습니다.' },
    club_official:   { name: '구단 관계자',   desc: '선수 데이터와 일정을 보기만 합니다. 입력과 수정은 할 수 없습니다.' },
  };
  const name = (role) => ROLES[role]?.name || '';
  const readOnly = (role) => role === 'club_official';
  const medicalOnly = (role) => role === 'medical_trainer';
  const sessionHr = (role) => !readOnly(role); // 훈련 심박 구간은 구단 관계자에게 보이지 않는다 (2026-12-27, 소유자)
  const sections = (role) => (medicalOnly(role) ? ['medical'] : null); // null = 전체

  // 열람 전용 계정이 보내면 안 되는 요청인지. data-write 표시가 빠진 버튼을 위한 두 번째 확인
  function isWrite(url, method) {
    const path = String(url).split('?')[0], m = String(method || 'GET').toUpperCase();
    const rpc = path.match(/\/rest\/v1\/rpc\/([a-z0-9_]+)$/)?.[1];
    if (rpc) return /^(coach_(?!list_)|submit_|save_|medical_|create_|update_|delete_|alpha_|generate_|begin_|admin_|close_|request_|cancel_|notify_)/.test(rpc);
    if (/\/rest\/v1\//.test(path)) return m !== 'GET' && m !== 'HEAD';
    if (/\/functions\/v1\/(ai-|send-push|workout-push)/.test(path)) return true;
    return /\/storage\/v1\/object/.test(path) && m !== 'GET' && m !== 'HEAD';
  }
  const DENIED = '열람 전용 계정입니다. 수정하거나 입력할 수 없습니다.';

  const CSS = `
    html[data-staff="club_official"] [data-write] { display:none !important; }
    html[data-staff="club_official"] select[data-readonly] { appearance:none; -webkit-appearance:none; border:0; background:none; padding:0; pointer-events:none; opacity:1; color:inherit; width:auto; max-width:100%; }
    html[data-staff="medical_trainer"] .main-nav .tab:not([data-section="medical"]) { display:none !important; }
    .staff-chip { display:inline-block; margin-right:8px; padding:3px 9px; border-radius:999px; font-size:11.5px; font-weight:700; background:rgba(148,163,184,.18); color:inherit; white-space:nowrap; }
    .staff-chip.ro { background:#F5A524; color:#1A1205; }
    .staff-toast { position:fixed; left:50%; bottom:24px; transform:translateX(-50%); z-index:100000; padding:12px 18px; border-radius:10px; background:#F5A524; color:#1A1205; font-size:13.5px; font-weight:700; box-shadow:0 8px 24px rgba(0,0,0,.4); }`;

  let current = null, guarded = false;
  function toast() {
    document.querySelector('.staff-toast')?.remove();
    const el = document.createElement('div');
    el.className = 'staff-toast'; el.setAttribute('role', 'alert'); el.textContent = DENIED;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4000);
  }
  // 팀마다 역할이 다를 수 있어 팀을 바꿀 때마다 부른다
  function apply(role, chipHost) {
    current = ROLES[role] ? role : null;
    if (!document.getElementById('staffRoleCss')) {
      const st = document.createElement('style'); st.id = 'staffRoleCss'; st.textContent = CSS; document.head.appendChild(st);
    }
    if (current) document.documentElement.dataset.staff = current; else delete document.documentElement.dataset.staff;
    document.querySelectorAll('select[data-readonly]').forEach((s) => { s.tabIndex = readOnly(current) ? -1 : 0; });
    if (chipHost) {
      chipHost.querySelectorAll('.staff-chip').forEach((x) => x.remove());
      const add = (text, cls) => { const s = document.createElement('span'); s.className = `staff-chip ${cls}`; s.textContent = text; chipHost.prepend(s); };
      if (current) add(name(current), '');
      if (readOnly(current)) add('열람 전용', 'ro');
    }
    if (guarded) return;
    guarded = true;
    const send = root.fetch.bind(root);
    root.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input?.url || String(input);
      if (!readOnly(current) || !isWrite(url, init?.method || input?.method)) return send(input, init);
      toast();
      return Promise.resolve(new Response(JSON.stringify({ ok: false, error: 'read_only', message: DENIED }), { status: 403, headers: { 'Content-Type': 'application/json' } }));
    };
  }
  root.StriveStaff = { ROLES, name, readOnly, medicalOnly, sessionHr, sections, isWrite, apply, isReadOnly: () => readOnly(current), role: () => current };
})(typeof window !== 'undefined' ? window : globalThis);
