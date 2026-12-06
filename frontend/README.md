# Strive Frontend — 로컬 실행 가이드

프론트엔드는 정적 HTML + Vanilla JS 로 self-contained. 번들러·npm 설치 필요 없음.

## 파일 구조

```
frontend/
├─ coach-dashboard.html       # PC 코치 대시보드 (브라우저로 바로 열람)
├─ player-form.html           # 모바일 선수 입력 PWA
├─ manifest.webmanifest       # PWA 매니페스트 (설치 가능)
├─ sw.js                      # Service Worker (precache + cache-first)
├─ icon.svg                   # 앱 아이콘 (그라데이션 S 로고)
├─ build-dashboard.js         # 샘플 TeamOverview JSON → coach-dashboard.html 주입
├─ build-player-form.js       # 선수 메타 → player-form.html 주입
└─ data/
   └─ sample-overview.json    # demo/run-demo.ts 결과물 (테스트 실행 시 자동 갱신)
```

## 실행

### A. 코치 대시보드 (PC)

`file://` 로 바로 열어도 작동.

```bash
open frontend/coach-dashboard.html
```

### B. 선수 PWA (모바일) — Service Worker 활성화 필요

`file://` 에서는 Service Worker 등록이 **실패** (브라우저 보안 정책). PWA 설치·오프라인 기능을 쓰려면 `localhost` 또는 `https://` 로 서빙해야 한다.

#### 로컬 서버 (Python 3)

```bash
# 프로젝트 루트에서
python3 -m http.server 8000 --directory frontend

# → http://localhost:8000/player-form.html
```

#### 로컬 서버 (Node.js)

```bash
npx --yes serve frontend -p 8000
# → http://localhost:8000/player-form.html
```

### C. 스마트폰에서 열기

같은 Wi-Fi 에서 PC 가 호스트.

```bash
# PC IP 확인
ipconfig getifaddr en0   # macOS Wi-Fi 인터페이스

# Python 서버 실행
python3 -m http.server 8000 --directory frontend

# 스마트폰 브라우저에서
# http://<PC_IP>:8000/player-form.html
```

### D. PWA 설치

- **iOS Safari**: 공유 버튼 → "홈 화면에 추가" → 앱 아이콘이 홈에 생성. standalone 모드로 실행 (브라우저 UI 없음).
- **Android Chrome**: 주소창 우측 "설치" 아이콘 또는 메뉴 → "앱 설치".
- 설치 후 Service Worker 가 **오프라인 캐싱** 담당 — Wi-Fi 끊겨도 폼 사용 가능. 제출 데이터는 `localStorage` 큐에 누적되었다가 연결 복원 시 전송 (실 전송 와이어링은 bkend.ai 어댑터 후속 단계).

## 데이터 갱신

샘플 데이터를 수정하려면:

```bash
# 테스트 실행 → sample-overview.json 자동 갱신
node node_modules/.pnpm/vitest@2.1.9*/node_modules/vitest/vitest.mjs run \
  --root packages/analysis tests/export-sample.test.ts

# HTML 에 inject
node frontend/build-dashboard.js
node frontend/build-player-form.js
```

## Service Worker 캐시 버전 갱신

`sw.js` 최상단 `CACHE_NAME` 을 올려야 기존 캐시가 purge 되고 새 파일을 다시 받는다 (예: `strive-player-v1` → `strive-player-v2`).
