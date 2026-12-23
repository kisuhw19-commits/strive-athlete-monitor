// Supabase Auth 공용 모듈 — coach-dashboard, ai-lab 공용.
//
// 사용:
//   <script type="module" src="./auth-client.js"></script>
//   await window.StriveAuth.ready;
//   const session = await window.StriveAuth.getSession();
//   if (!session) await window.StriveAuth.showLoginModal();
//   const jwt = session?.access_token;  // RPC Authorization 헤더로

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.46.1";

const URL = window.STRIVE_SUPABASE_URL;
const KEY = window.STRIVE_SUPABASE_ANON_KEY;

if (!URL || !KEY) {
  console.warn("[StriveAuth] STRIVE_SUPABASE_URL / STRIVE_SUPABASE_ANON_KEY 미설정");
}

const supabase = createClient(URL, KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

// ───── 공용 CSS 주입 (한 번만) ─────
(function injectCss() {
  if (document.getElementById("strive-auth-css")) return;
  const css = `
  .strive-auth-overlay {
    position: fixed; inset: 0; z-index: 9999;
    background: rgba(15,23,42,0.6); backdrop-filter: blur(3px);
    display: flex; align-items: center; justify-content: center;
  }
  .strive-auth-modal {
    width: 380px; max-width: 92vw; background: white; border-radius: 14px;
    padding: 28px 28px 22px; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.25);
    font-family: -apple-system, BlinkMacSystemFont, 'Pretendard', 'Apple SD Gothic Neo', Arial, sans-serif;
    color: #0F172A;
  }
  .strive-auth-modal h2 {
    margin: 0 0 4px; font-size: 20px; font-weight: 700;
  }
  .strive-auth-modal .sub {
    margin: 0 0 20px; font-size: 13px; color: #64748B;
  }
  .strive-auth-modal label {
    display: block; font-size: 12px; color: #475569; margin-bottom: 6px; font-weight: 500;
  }
  .strive-auth-modal input[type="email"],
  .strive-auth-modal input[type="password"] {
    width: 100%; padding: 10px 12px; margin-bottom: 14px;
    border: 1px solid #CBD5E1; border-radius: 8px; font-size: 14px;
    font-family: inherit; outline: none;
  }
  .strive-auth-modal input:focus {
    border-color: #3B82F6; box-shadow: 0 0 0 3px rgba(59,130,246,0.12);
  }
  .strive-auth-modal button[type="submit"] {
    width: 100%; padding: 11px; background: #0F172A; color: white;
    border: none; border-radius: 8px; font-size: 14px; font-weight: 600;
    cursor: pointer;
  }
  .strive-auth-modal button[type="submit"]:disabled { opacity: 0.5; cursor: not-allowed; }
  .strive-auth-modal button[type="submit"]:hover:not(:disabled) { background: #1E293B; }
  .strive-auth-modal .strive-pw-cancel {
    width: 100%; margin-top: 8px; padding: 10px; background: none; color: #475569;
    border: 1px solid #CBD5E1; border-radius: 8px; font-size: 13.5px; font-family: inherit; cursor: pointer;
  }
  .strive-auth-error {
    background: #FEE2E2; color: #991B1B; padding: 8px 12px;
    border-radius: 6px; font-size: 12.5px; margin-bottom: 14px;
  }
  .strive-auth-hint {
    font-size: 11.5px; color: #64748B; margin-top: 14px; line-height: 1.5;
  }
  .strive-auth-hint code {
    background: #F1F5F9; padding: 1px 6px; border-radius: 4px; font-size: 11px;
  }
  .strive-auth-userchip {
    display: inline-flex; align-items: center; gap: 8px; padding: 4px 10px;
    background: rgba(255,255,255,0.08); border-radius: 999px; font-size: 12px;
    color: #CBD5E1;
  }
  .strive-auth-userchip button {
    background: none; border: none; color: #93C5FD; font-size: 11.5px;
    cursor: pointer; padding: 0; font-family: inherit;
  }
  .strive-auth-userchip { flex-wrap: wrap; }
  .strive-auth-userchip button { white-space: nowrap; }
  .strive-auth-userchip button:hover { color: white; }
  `;
  const style = document.createElement("style");
  style.id = "strive-auth-css";
  style.textContent = css;
  document.head.appendChild(style);
})();

// ───── Login modal ─────
function showLoginModal(opts = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "strive-auth-overlay";
    overlay.innerHTML = `
      <form class="strive-auth-modal" autocomplete="on">
        <h2>Strive 로그인</h2>
        <p class="sub">${opts.subtitle || "코치 계정으로 로그인하세요."}</p>
        <div class="strive-auth-error" id="strive-auth-err" style="display:none"></div>
        <label for="strive-auth-email">이메일</label>
        <input type="email" id="strive-auth-email" required autocomplete="email" />
        <label for="strive-auth-password">비밀번호</label>
        <input type="password" id="strive-auth-password" required autocomplete="current-password" />
        <button type="submit" id="strive-auth-submit">로그인</button>
        <div class="strive-auth-hint">
          비밀번호를 잊으셨나요? 선수는 담당 코치에게 비밀번호 초기화를 요청해 주세요. 코치는 관리자에게 문의해 주세요.
        </div>
      </form>
    `;
    document.body.appendChild(overlay);
    const form = overlay.querySelector("form");
    const emailInput = overlay.querySelector("#strive-auth-email");
    const passInput = overlay.querySelector("#strive-auth-password");
    const submitBtn = overlay.querySelector("#strive-auth-submit");
    const errBox = overlay.querySelector("#strive-auth-err");
    emailInput.focus();
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      submitBtn.disabled = true;
      errBox.style.display = "none";
      const { data, error } = await supabase.auth.signInWithPassword({
        email: emailInput.value.trim(),
        password: passInput.value,
      });
      if (error) {
        errBox.textContent = `로그인 실패: ${error.message}`;
        errBox.style.display = "block";
        submitBtn.disabled = false;
        return;
      }
      overlay.remove();
      resolve(data.session);
    });
  });
}

// ───── 비밀번호 변경 ─────
// forced: 코치가 준 임시 비밀번호로 로그인한 경우. 새 비밀번호를 정하기 전에는 닫을 수 없다.
const mustChange = (s) => s?.user?.app_metadata?.must_change_password === true;

async function accountPassword(body) {
  const session = await getSession();
  if (!session) throw new Error("로그인이 만료됐습니다. 다시 로그인해 주세요.");
  let res;
  try {
    res = await fetch(`${URL}/functions/v1/account-password`, {
      method: "POST",
      headers: { apikey: KEY, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch { throw new Error("인터넷 연결을 확인하고 다시 시도해 주세요."); }
  const data = await res.json().catch(() => null);
  if (!data?.ok) throw new Error(data?.message && data.ok === false ? data.message : `처리하지 못했습니다 (HTTP ${res.status}). 다시 시도해 주세요.`);
  return data;
}

function showPasswordModal({ forced = false } = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "strive-auth-overlay";
    overlay.innerHTML = `
      <form class="strive-auth-modal" role="dialog" aria-modal="true" aria-labelledby="strive-pw-title">
        <h2 id="strive-pw-title">${forced ? "새 비밀번호 정하기" : "비밀번호 변경"}</h2>
        <p class="sub">${forced ? "임시 비밀번호로 로그인했습니다. 앞으로 쓸 비밀번호를 정해 주세요." : "바꾸면 다른 기기에서는 로그아웃됩니다."}</p>
        <div class="strive-auth-error" role="alert" style="display:none"></div>
        ${forced ? "" : `<label for="strive-pw-cur">현재 비밀번호</label><input type="password" id="strive-pw-cur" required autocomplete="current-password" />`}
        <label for="strive-pw-new">새 비밀번호 (8자 이상)</label>
        <input type="password" id="strive-pw-new" required minlength="8" maxlength="72" autocomplete="new-password" />
        <label for="strive-pw-new2">새 비밀번호 확인</label>
        <input type="password" id="strive-pw-new2" required autocomplete="new-password" />
        <button type="submit">변경</button>
        <button type="button" class="strive-pw-cancel">${forced ? "로그아웃" : "취소"}</button>
      </form>`;
    document.body.appendChild(overlay);
    const $ = (s) => overlay.querySelector(s), err = $(".strive-auth-error"), btn = $('button[type="submit"]');
    const show = (m) => { err.textContent = m; err.style.display = m ? "block" : "none"; };
    const close = (ok) => { document.removeEventListener("keydown", onKey); overlay.remove(); resolve(ok); };
    const onKey = (e) => { if (e.key === "Escape" && !forced && !btn.disabled) close(false); };
    document.addEventListener("keydown", onKey);
    $(".strive-pw-cancel").addEventListener("click", () => { if (forced) signOut(); else close(false); });
    $("input").focus();
    $("form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const next = $("#strive-pw-new").value;
      if (next !== $("#strive-pw-new2").value) { show("새 비밀번호 두 개가 서로 다릅니다."); return; }
      show(""); btn.disabled = true; btn.textContent = "변경 중…";
      try {
        await accountPassword({ action: "change", current_password: $("#strive-pw-cur")?.value, new_password: next });
        await supabase.auth.refreshSession();
        close(true);
        if (!forced) alert("비밀번호를 바꿨습니다.");
      } catch (e2) { show(e2.message); btn.disabled = false; btn.textContent = "변경"; }
    });
  });
}

// ───── Session state ─────
async function getSession() {
  const { data } = await supabase.auth.getSession();
  return data.session;
}

async function ensureSession() {
  let s = await getSession();
  if (!s) s = await showLoginModal();
  if (mustChange(s)) {
    await showPasswordModal({ forced: true });
    s = await getSession();
  }
  return s;
}

async function signOut() {
  await supabase.auth.signOut();
  location.reload();
}

// ───── User chip (topbar 등에 붙일 수 있는 조각) ─────
function userChipHtml(email) {
  return `
    <span class="strive-auth-userchip">
      <span>👤 ${email}</span>
      <button type="button" id="strive-auth-password-btn">비밀번호 변경</button>
      <button type="button" id="strive-auth-logout">로그아웃</button>
    </span>
  `;
}

function bindLogoutHandler(container) {
  const btn = (container || document).querySelector("#strive-auth-logout");
  if (btn) btn.addEventListener("click", signOut);
  (container || document).querySelector("#strive-auth-password-btn")?.addEventListener("click", () => showPasswordModal());
}

// ───── 외부 노출 ─────
window.StriveAuth = {
  supabase,
  getSession,
  ensureSession,
  showLoginModal,
  showPasswordModal,
  accountPassword,
  signOut,
  userChipHtml,
  bindLogoutHandler,
  ready: Promise.resolve(),
};
