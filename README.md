# Strive Athlete Monitor

> **Tier-aware 축구 선수 훈련 부하 · 컨디션 · 부상 리스크 모니터링 시스템**
> v1.6-dev · 2026-11-24 기준 · 285 tests green

## 한 줄 요약

GPS 쓰는 엘리트 선수부터 자가입력만 하는 유소년까지 **하나의 시스템** 으로 모니터링하고, 세계 스포츠과학 논문에서 검증된 11개 공식으로 매일 **"오늘 처방 (regular / technical / recovery / off_day)"** 을 자동 제안합니다.

## 지금 상태 (한눈에)

| 레이어 | 상태 | 파일 |
|---|---|---|
| 공식 라이브러리 (11종) | ✅ 완료 | `packages/formulas/` · 102 tests |
| 분석 조립 레이어 | ✅ 완료 | `packages/analysis/` · 183 tests |
| 처방 룰 엔진 + regression fixture | ✅ 완료 | `packages/analysis/src/prescription.ts` · `qa/fixtures/prescription_rules.yaml` |
| 코치 데스크톱 대시보드 | ✅ 프로토타입 | `frontend/coach-dashboard.html` |
| 선수 모바일 PWA (설치 가능) | ✅ 프로토타입 | `frontend/player-form.html` + `sw.js` + `manifest.webmanifest` |
| Supabase 어댑터 + 스키마 + RLS | ✅ 코드 완성 | `packages/analysis/src/db/supabase-adapter.ts` · `supabase/*.sql` · 228 tests |
| Supabase 실 계정 연결 | ⏳ 사용자 액션 | `supabase/README.md` 가이드 참조 |
| AI 자연어 쿼리 레이어 | ⏳ 예정 | Edge Function + Claude Tool Use + Text-to-SQL |
| 실기기 알파 테스트 | ⏳ 예정 | 2026 Q1 목표 |

## 아키텍처

```
┌──────────────────────────────────────────────────────────────────┐
│  Frontend (vanilla HTML/JS, self-contained)                      │
│    frontend/coach-dashboard.html   ← PC 코치용 (브라우저 바로)     │
│    frontend/player-form.html      ← 모바일 선수용 (설치 가능 PWA) │
└───────────────────────┬──────────────────────────────────────────┘
                        │ sample-overview.json (inline embed)
                        ▼
┌──────────────────────────────────────────────────────────────────┐
│  packages/analysis  @strive/analysis                              │
│    buildCoachDashboard  ─┐                                        │
│    computeTeamOverview  ─┤                                        │
│    runDailyPipeline     ─┤  ← 하루 입력 1개 → §7.2 리포트 전체      │
│    computeFullDailyReport┤                                        │
│    aggregateFlags       ─┤  ← §6.2 지속일 집계 (HRV 3일 등)        │
│    computePrescription  ─┤  ← §6.1-6.4 처방 결정 트리             │
│    computeDailyAnalysis ─┤                                        │
│    InMemoryPlayerDataStore  ← PlayerDataStore 포트 구현           │
│    parseGpsDailyCsv / detectValdCsvType  ← CSV 입구                │
└───────────────────────┬──────────────────────────────────────────┘
                        │ import
                        ▼
┌──────────────────────────────────────────────────────────────────┐
│  packages/formulas  @strive/formulas  ← 순수 공식 11종              │
│    sRPE · ACWR (Rolling + EWMA + Dual) · Monotony · Strain          │
│    HRV ln-RMSSD (D-03) · Wellness (W-01) · TRIMP Edwards (D-04)     │
│    WHOOP Strain→load (B-04) · Nordic Imbalance (B-05) ·             │
│    Tier 자동 판정 (§4.5.2) · Load 폴백 체인 (§4.5.3 + D-05) ·        │
│    Test fitness index (B-07)                                       │
└──────────────────────────────────────────────────────────────────┘
                        │
                        ▼
┌──────────────────────────────────────────────────────────────────┐
│  단일 명세 (Single Source of Truth)                                │
│    agents/sports-science-advisor.md  v1.0.1                       │
│      §5.5 계산 세부 (D-01~D-05, B-01~B-05, W-01)                   │
│      §4.5 Tier 모델 + 폴백 체인 + 선수 단일 wearable 정책 (§4.5.6)  │
│      §6 처방 결정 룰                                               │
│    qa/qa-strategy.md                                              │
│      §2 formulas.yaml fixture 스키마                              │
│      §3 prescription_rules.yaml 스키마                            │
│      §4 10 시나리오 · §5 CSV 매핑 · §6 비기능                       │
│    qa/fixtures/{formulas,prescription_rules}.yaml                  │
│      ← regression 안전망 (공식·처방 변경 시 자동 차단)              │
└──────────────────────────────────────────────────────────────────┘
```

## 폴더 구조

```
strive-athlete-monitor/
├─ README.md                      ← 당신이 보고 있는 문서
├─ package.json                   ← pnpm workspace root
├─ pnpm-workspace.yaml
├─ tsconfig.base.json
│
├─ agents/                        ← 명세 단일 출처
│  └─ sports-science-advisor.md
│
├─ qa/                            ← 테스트 전략 + fixture
│  ├─ qa-strategy.md
│  └─ fixtures/
│     ├─ formulas.yaml            ← 공식 regression
│     └─ prescription_rules.yaml  ← 처방 룰 regression
│
├─ docs/                          ← 산출물
│  ├─ prd.md                      ← Product Requirements v1.0
│  ├─ brochure.html               ← 선수·학부모용 시각 브로셔 (A4 8페이지)
│  ├─ brochure.md                 ← 브로셔 원본/변경기록
│  ├─ strategy.md
│  └─ discovery.md
│
├─ packages/
│  ├─ formulas/                   ← 순수 공식 11종 (의존성 없음)
│  │  ├─ src/
│  │  ├─ tests/
│  │  └─ package.json
│  │
│  └─ analysis/                   ← 조립·처방·플래그·CSV·저장소·대시보드
│     ├─ src/
│     │  ├─ daily-analysis.ts
│     │  ├─ full-report.ts
│     │  ├─ flag-aggregator.ts
│     │  ├─ prescription.ts
│     │  ├─ db/
│     │  │  ├─ port.ts            ← PlayerDataStore 포트 인터페이스
│     │  │  ├─ in-memory.ts       ← 인메모리 구현체
│     │  │  ├─ pipeline.ts        ← runDailyPipeline
│     │  │  └─ date-util.ts
│     │  ├─ io/
│     │  │  ├─ gps-csv-parser.ts  ← 한글 헤더 매핑
│     │  │  ├─ vald-detector.ts   ← CMJ/Nordic/IMTP/30m 자동 식별
│     │  │  └─ csv-tokenizer.ts
│     │  └─ team/
│     │     ├─ team-overview.ts   ← 팀 전체 집계 + 신호등
│     │     └─ coach-dashboard.ts ← buildCoachDashboard + timeseries
│     ├─ tests/
│     └─ package.json
│
├─ frontend/                      ← 정적 HTML (번들러 없음)
│  ├─ coach-dashboard.html        ← PC 코치용
│  ├─ player-form.html            ← 모바일 선수용 PWA
│  ├─ manifest.webmanifest
│  ├─ sw.js                       ← Service Worker (cache-first)
│  ├─ icon.svg
│  ├─ build-dashboard.js          ← JSON → HTML 주입 스크립트
│  ├─ build-player-form.js
│  ├─ README.md                   ← 로컬 실행 가이드
│  └─ data/sample-overview.json   ← demo 결과 (테스트 실행 시 자동 갱신)
│
├─ demo/                          ← CLI 데모
│  └─ run-demo.ts                 ← 샘플 5명 선수 28일 시뮬레이션
│
├─ backend/                       ← (비어있음, 추후 API 레이어)
├─ worklog/                       ← 일자별 개발 기록
└─ node_modules/                  ← pnpm 설치
```

## 빠른 시작

### 1. 코치 대시보드 확인 (PC, 설치 없음)

```bash
open frontend/coach-dashboard.html
```

샘플 5명 선수 (A-E, 각기 다른 Tier/벤더) 를 신호등 색상으로 정렬하고, 선수 클릭 시 ACWR·플래그·처방·결정경로·14일 추세 sparkline까지 전부 렌더링.

### 2. 선수 PWA 로컬 실행

```bash
python3 -m http.server 8000 --directory frontend
# → http://localhost:8000/player-form.html
```

같은 Wi-Fi 스마트폰에서 `http://<PC_IP>:8000/player-form.html` 로 접속 → "홈 화면에 추가" → 네이티브 앱처럼 standalone 실행. 상세는 [`frontend/README.md`](frontend/README.md).

### 3. 테스트 실행

```bash
# formulas 102 tests
node node_modules/.pnpm/vitest@2.1.9*/node_modules/vitest/vitest.mjs run \
  --root packages/formulas

# analysis 183 tests
node node_modules/.pnpm/vitest@2.1.9*/node_modules/vitest/vitest.mjs run \
  --root packages/analysis
```

### 4. CLI 데모 확인 (콘솔)

```bash
# analysis demo-smoke test 가 runDemo() 를 실행하고 formatOverview 출력
node node_modules/.pnpm/vitest@2.1.9*/node_modules/vitest/vitest.mjs run \
  --root packages/analysis --reporter=verbose tests/demo-smoke.test.ts
```

## 핵심 가치

### 1. Tier-aware — 장비 유무와 무관하게 안전 체크
- **T1 Full** (GPS + WHOOP + 테스트) → ACWR dual 교차검증, HRV 지속일 플래그, GPS 특이 룰 전부
- **T2 Wearable** (WHOOP 또는 Apple Watch/Garmin/Galaxy) → WHOOP Strain → load, HRV, Sleep
- **T3 Self-report** (sRPE + 월간 테스트) → Wellness 4문항이 HRV 대체
- **T4 Minimal** (RPE + 훈련시간만) → Monotony·Strain 만 계산
- Tier 는 선수의 입력 블록 존재 유무로 **매일 자동 판정**. cap 설정으로 하향 가능.

### 2. 명세·구현·테스트 자동 동기화
- 모든 공식·임계값은 `agents/sports-science-advisor.md` 에서만 수정
- `qa/fixtures/*.yaml` 이 regression 안전망 — 임계값 몰래 바꾸면 테스트 전부 깨짐
- `known_delta` 섹션으로 명세·구현 격차를 투명 추적 (현재 0건)

### 3. 처방 투명성
- `computePrescription` 가 `decision_path` 배열 반환 — "왜 이 처방이 나왔는지" 11개 분기 전부 라벨링
- 코치 대시보드 상세 패널에 **"왜 이 처방인가? · 결정 경로"** 섹션으로 명세 §참조까지 노출
- 선수 미노출 (의료진 상담 권고 배너는 **코치 전용**)
- 전체 결정 트리 플로우차트는 [`agents/sports-science-advisor.md §6.3.1`](agents/sports-science-advisor.md) 참조

### 4. 벤더 중립 (선수 단일 기기 정책 — §4.5.6)
- 선수마다 WHOOP / Apple Watch / Garmin / Galaxy Watch 중 하나만 연결
- HRV metric 차이(RMSSD vs SDNN) 는 "개인 baseline 내 상대 변화" 로 자동 해결
- UI 라벨이 source 기반 동적 — Apple 선수는 "HRV (SDNN) · Active Energy", WHOOP 선수는 "HRV (RMSSD) · Day Strain · WHOOP Recovery", Garmin 선수는 "Training Load · Body Battery"

### 5. 오프라인 내성
- 선수 폼: `localStorage` 큐 + Service Worker precache → Wi-Fi 끊겨도 저장
- 입력 시간 자동 측정 (M6 KPI, 폼 열림~제출)

## 산출물 (외부 공개용)

| 대상 | 산출물 | 경로 |
|---|---|---|
| 선수·학부모 | A4 8페이지 시각 브로셔 (PDF 변환 가능) | [`docs/brochure.html`](docs/brochure.html) |
| 선수·학부모 | 원본 markdown | [`docs/brochure.md`](docs/brochure.md) |
| 코치·트레이너 | 코치 대시보드 프로토타입 | [`frontend/coach-dashboard.html`](frontend/coach-dashboard.html) |
| 선수 | 모바일 PWA | [`frontend/player-form.html`](frontend/player-form.html) |
| 투자자·파트너 | PRD v1.0 | [`docs/prd.md`](docs/prd.md) |
| 개발자 | 공식 명세 v1.0.1 | [`agents/sports-science-advisor.md`](agents/sports-science-advisor.md) |
| 개발자 | QA 전략 + fixture 스키마 | [`qa/qa-strategy.md`](qa/qa-strategy.md) |

## 기여 가이드

### 코드 수정 시
1. 공식·임계값 바꾸려면 **`agents/sports-science-advisor.md` 먼저** 수정 → fixture 갱신 → 코드 반영 → 테스트 재통과
2. 새 기능 추가 시 **브로셔(`docs/brochure.html` + `docs/brochure.md`) 갱신 필수**:
   - P1/P8 버전·날짜
   - P7 테스트 개수 callout
   - P8 타임라인 (완료 ✅ / 진행 중 🚧 / 예정 ⏳)
3. Tier 색상 체계 유지 (T1 파랑 / T2 초록 / T3 주황 / T4 회색 / T0 빨강)
4. 선수·학부모 톤 유지 — 전문용어 최소화, 신호등 메타포

### 알려진 블로커
- **WHOOP Developer Portal 앱 등록** — OAuth client 발급 필요
- **bkend.ai 프로젝트 셋업** — 실 DB 어댑터 와이어링 전 필요
- **CI 플랫폼 선택** — GitHub Actions / Vercel / 기타 미결정

## 과학적 레퍼런스

| 지표 | 레퍼런스 |
|---|---|
| sRPE | Foster 1998 |
| ACWR Rolling | Hulin 2016 |
| ACWR EWMA | Williams 2017 (λ_A=2/8, λ_C=2/29) |
| Monotony / Strain | Foster 1998 |
| TRIMP Edwards | Edwards 1993 (5존 1-5 가중) |
| HRV ln-RMSSD baseline/SWC | Plews & Laursen 2013 |
| Tanaka HRmax | Tanaka 2001 (208 − 0.7 × age) |
| Nordic 10% 비대칭 | 영국 축구협회 안전 기준 |
| Micro-dosing | Liu 2024 · Rubio 2024 |

## 변경 이력

자세한 세션별 기록은 [`worklog/`](worklog/) 참조.

- **v1.6-dev** (2026-11-24) — 처방 결정 경로 시각화, 285 tests green
- **v1.5-dev** (2026-11-23) — 설치 가능 PWA (Service Worker + manifest)
- **v1.4-dev** (2026-11-23) — 선수 모바일 입력 폼
- **v1.3-dev** (2026-11-23) — 벤더 공통 지표 + 선수 단일 기기 정책 (§4.5.6)
- **v1.2-dev** (2026-11-23) — 지표 카테고리 아코디언
- **v1.1-dev** (2026-11-23) — Tier별 14일 추세 sparkline
- **v1.0-dev** (2026-11-22) — 코치 대시보드 작동 프로토타입
- **v0.9-dev** — 처방 룰 known_delta 2건 해소
- **v0.8-dev** — 처방 룰 regression fixture
- **v0.7-dev** — 팀 대시보드 집계 + CLI 데모
- **v0.6-dev** — DB 어댑터 포트 + runDailyPipeline
- **v0.5-dev** — GPS CSV 파서
- **v0.4-dev** — computeFullDailyReport end-to-end
- **v0.3-dev** — 플래그 지속일 집계
- **v0.2-dev** — 처방 룰 엔진
- **v0.1-dev** — Phase 1 공식 11종 완성
