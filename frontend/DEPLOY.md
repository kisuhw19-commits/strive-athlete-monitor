# Vercel 배포 가이드 — 선수 PWA 공개

`frontend/` 디렉터리를 Vercel 에 정적 배포. 선수 PWA (`player-form.html`) 와 코치 대시보드 (`coach-dashboard.html`) 를 같은 도메인에서 서비스.

> 비용: 무료 (Hobby plan). HTTPS 자동. `/` 접속 시 `/player-form.html` 로 리다이렉트 (vercel.json).

---

## 🚀 가장 빠른 길 — Vercel CLI (추천, ~5분)

### 1. 로컬에 Vercel CLI 설치 (1회만)
```bash
npm install -g vercel
```

### 2. 로그인 (1회만)
```bash
vercel login
```
- 이메일 입력 → 이메일로 받은 매직 링크 클릭 → 인증 완료

### 3. frontend 디렉터리에서 배포
```bash
cd ~/Desktop/strive-athlete-monitor/frontend
vercel
```

대화형 질문 답변:
- `Set up and deploy?` → **Y**
- `Which scope?` → 개인 계정 선택
- `Link to existing project?` → **N**
- `Project name?` → `strive-player` (또는 원하는 이름)
- `In which directory is your code located?` → **./** (현재 디렉토리)
- `Want to modify these settings?` → **N** (vercel.json 그대로 사용)

**→ 배포 완료.** URL 두 개 보여줌:
- `Preview: https://strive-player-xxxxxx.vercel.app` (매 배포마다 새 URL)
- `Production: 다음 `vercel --prod` 명령 때 활성화`

### 4. Production 배포 (고정 URL)
```bash
vercel --prod
```
→ `https://strive-player.vercel.app` 같은 고정 URL 생성. **이 URL 을 선수들에게 뿌림.**

---

## 📝 배포 후 체크리스트

### A. 코치 대시보드 CORS 세팅
Supabase Dashboard → Authentication → URL Configuration → **Site URL** 에 Vercel URL 추가:
```
https://strive-player.vercel.app
```

### B. 선수 가이드 HTML 의 URL 교체
**`docs/player-onboarding-android.html`** 파일 하단 `<script>` 안:
```js
// 교체 전
const PWA_URL = 'https://TODO-REPLACE-WITH-DEPLOY-URL/player-form.html';

// 교체 후
const PWA_URL = 'https://strive-player.vercel.app/player-form.html';
```
QR 코드 자동 재생성됨.

### C. 실제 접속 테스트
1. 폰에서 Vercel URL 열기 → 로그인 모달 뜨면 ✓
2. Chrome 메뉴 → "홈 화면에 추가" 가능한지 ✓
3. 홈 화면 아이콘으로 열면 전체화면 작동 ✓
4. 오프라인 모드에서도 캐시로 열림 ✓ (Service Worker)

---

## 🔄 재배포 (코드 수정 후)

`frontend/` 안 파일 수정했으면:
```bash
cd ~/Desktop/strive-athlete-monitor/frontend
vercel --prod
```
→ 10~30초 후 Production URL 에 반영.

---

## 🛠 디버깅

### "This domain is being used" 에러
- `vercel.app` 하위 도메인은 선착순. 다른 이름 시도 (`strive-u16-pilot` 등)

### 선수 PWA 가 Supabase 연결 안 됨
- 브라우저 콘솔 (`F12`) 열어서 CORS/네트워크 에러 확인
- Supabase Dashboard 에서 Site URL 에 Vercel URL 들어있는지 확인

### Service Worker 가 안 뜸 (홈화면 추가 메뉴 없음)
- HTTPS 로 접근했는지 확인 (Vercel 은 자동 HTTPS)
- `sw.js` 와 `manifest.webmanifest` 가 응답하는지 (브라우저 DevTools → Application 탭)

### 매 배포마다 새 URL 이 생겨서 선수에게 뿌린 링크가 바뀜
- `vercel` 명령은 preview, `vercel --prod` 명령이 **고정 production URL**. 꼭 `--prod` 쓸 것.

---

## 🔐 보안 체크

- `publishable anon key` 가 클라이언트에 노출되는 건 **정상** — Supabase 설계상 RLS 가 지켜줌.
- **service_role key 는 절대 frontend 에 두지 말 것** (edge function 전용).
- 선수들에게 뿌린 임시 비번은 **첫 로그인 후 즉시 변경** 유도.

---

## 📂 대안 — GitHub 연동 (git repo 될 때)

지금은 git repo 가 아니지만 나중에 GitHub 올리면:
1. GitHub 레포 생성 → push
2. Vercel Dashboard → New Project → Import GitHub
3. Root Directory 를 `frontend` 로
4. 매 commit 마다 자동 재배포 (CI/CD)

**지금은 CLI 가 유일한 방법.**
