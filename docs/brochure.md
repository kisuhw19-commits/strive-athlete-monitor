# Strive Athlete Monitor

> **마지막 업데이트: 2026-12-26** · **버전: 1.13-dev (개발 중)**
>
> 📄 **PDF/인쇄용 시각 브로셔**: `docs/brochure.html` — 브라우저로 열면 Tier 색상 카드·시스템 플로우 다이어그램·진행도 타임라인·대시보드 목업 포함. `Cmd+P` → "PDF로 저장" 으로 바로 산출. 이 markdown 은 원본/변경 기록용.

선수의 **훈련 부하 · 컨디션 · 부상 리스크** 를 데이터로 관리하는 모니터링 시스템입니다.
스포츠 과학 논문에서 검증된 공식을 그대로 코드로 옮겨, 코치가 **매일 아침 5분 안에** 선수별 "오늘 처방" 을 내릴 수 있도록 돕습니다.

---

## 이 시스템이 해결하는 문제

### 1. "우리 아이, 오늘 얼마나 뛰어도 되나요?"
학부모와 코치가 가장 걱정하는 **급성 부하 과다** (최근 1주 훈련량이 평소 4주 평균보다 급증) 를 **ACWR** (Acute:Chronic Workload Ratio) 로 매일 추적합니다. 세계 축구·럭비 단체가 쓰는 표준 공식입니다.

### 2. "컨디션 떨어진 거 코치님이 아시나요?"
HRV (심박변이도) · 수면 · 기분 · 근육통 데이터를 조합해 선수가 **"오버트레이닝 위험 구간"** 에 들어가면 자동으로 플래그가 켜집니다. 코치가 놓치지 않습니다.

### 3. "GPS 없으면 아예 못 쓰는 거 아닌가요?"
아닙니다. 선수의 장비 보유 수준에 따라 **4가지 Tier** 로 자동 조정됩니다:

| Tier | 장비 | 설명 |
|---|---|---|
| **T1 Full** | GPS + WHOOP + 피지컬 테스트 | 프로·엘리트 유소년 |
| **T2 Wearable** | WHOOP(또는 Garmin/Oura) + 테스트 | 웨어러블만 있는 복귀 선수 |
| **T3 Self-report + Test** | 월 1-2회 테스트 + 선수 자가입력 | 웨어러블 없는 대부분 유소년 |
| **T4 Minimal** | 훈련시간 + 느낌 점수(RPE) 만 | 데이터 수집 초보 단계 |

Tier 가 낮아도 **해당 Tier 에서 가능한 안전 체크는 전부** 작동합니다.

---

## 선수가 매일 해야 하는 것

**스마트폰 브라우저**(크롬/사파리) 로 접속해 하루 한 번 **15~60초** 입력:

| Tier | 입력 내용 | 목표 시간 |
|---|---|---|
| T1 | 느낌 점수(RPE) + 세션 종류 | **15초** |
| T2 | 느낌 점수 + 세션 종류 (WHOOP 는 자동 연동) | **20초** |
| T3 | 느낌 점수 + 세션 종류 + 수면/기분/근육통/스트레스 4문항 | **60초** |
| T4 | 느낌 점수 + 훈련 시간 | **15초** |

- **네트워크 끊김 자동 대비** — 지하철·훈련장 Wi-Fi 안 터져도 로컬 저장, 연결되면 자동 전송.
- **GPS·WHOOP 데이터는 코치/장비가 자동 올림** — 선수가 손댈 일 없음.
- 공식 입장은 "**1~2분 이상 걸리면 설계 실패**" — compliance 70% 미만 시 wellness 4문항을 2문항(수면+기분)으로 축약하는 안전장치 마련.

---

## 코치/부모님이 보시는 것

**데스크톱 대시보드** (아침 5분 안에 "오늘 처방" 결정):

1. 선수 리스트 — **신호등 색상 카드** (초록/노랑/주황/회색)
2. 선수 상세 — ACWR · Monotony(훈련 단조도) · Strain(스트레인) · HRV 추세 그래프
3. **Tier 배지 + 신뢰도 점(dot)** 이 모든 수치 옆에 — "이 수치는 얼마나 믿을 만한가" 를 한눈에
4. 자동 경고
   - `ACWR danger` — 부상 위험 구간
   - `HRV low` — 회복 부족 3일 연속
   - `monotony high` — 훈련 다양성 부족
   - `Nordic imbalance` — 좌우 햄스트링 10%+ 비대칭 (부상 전조)
5. **오늘 처방 카드** — 아래 네 가지 중 하나로 자동 분류:
   - **regular** — 정상 훈련 (주기화 모델이 지정한 요일 세션)
   - **technical** — 기술/전술 중심 (볼륨 15% 감소, 고강도 피함)
   - **recovery** — 회복 세션 (저강도 유산소 30분 + 가동성)
   - **off_day** — 능동적 휴식 (근력·고강도 러닝 전부 제외)
6. **의료진 상담 권고 배너** — 통증 입력 또는 위험 플래그 3일 발생 시 **코치 화면에만** 표시 (선수에게는 미노출).

---

## 부상 관리와 열람 권한

선수가 통증을 신고하면 의무 트레이너나 피지컬 코치가 직접 확인합니다. 복귀 단계는 스태프가 바꾸며, **시스템이 복귀 여부를 판정하지 않습니다.**

**통증 신고 분류**
- **훈련 가능** — 확인 결과 문제가 없어 신고를 마칩니다.
- **지켜보기** — 훈련은 하면서 상태를 계속 확인합니다.
- **부상 등록** — 쉬거나 훈련을 조절해야 할 때 복귀 단계를 시작합니다.

분류하기 전까지 자동 처방은 회복 세션으로 유지됩니다.

**복귀 5단계**

| 단계 | 설명 |
|---|---|
| 1. 치료 | 통증과 부기 조절. 훈련 없음 |
| 2. 실내 재활 | 실내 근력, 가동성, 유산소 |
| 3. 필드 재활 | 그라운드에서 개인 러닝, 방향 전환, 볼 훈련 |
| 4. 일부 참가 | 팀 훈련 일부만 참가 |
| 5. 전부 참가 | 팀 훈련 전부 참가. 경기 출전은 스태프가 결정 |

**누가 무엇을 볼 수 있나요**

| 내용 | 의무 트레이너 | 피지컬 코치 | 감독·코치 | 구단 관계자 |
|---|---|---|---|---|
| 부위, 복귀 단계, 예상 복귀일 | 보기·입력 | 보기·입력 | 보기 | 보기 |
| 진단명, 의무 메모 | 보기·입력 | 보기·입력 | 볼 수 없음 | 볼 수 없음 |
| 선수가 쓴 통증 메모 | 보기 | 보기 | 보기 | 보기 |
| 컨디션 답변, 수면, 심박, 체중 | 볼 수 없음 | 보기 | 보기 | 보기 |
| 일정, GPS, 테스트, 처방 | 볼 수 없음 | 보기·입력 | 보기·입력 | 보기 |

스태프는 가입할 때 역할을 신청하고, 관리자가 승인한 뒤에만 자료를 볼 수 있습니다. 구단 관계자는 열람만 가능합니다. 진단명과 의무 메모는 AI에 전달하지 않습니다.

**아직 준비 중:** 건강 정보 제공에 대한 선수 동의 화면, 선수·학부모 계정에서 부상 기록 보기

---

## 과학적 근거 (논문 레퍼런스)

이 시스템의 모든 공식은 **단일 진실 소스** (`agents/sports-science-advisor.md v1.0.1`) 에서 관리하며, 주요 레퍼런스:

- **sRPE** — Foster 1998 (RPE × 훈련시간)
- **ACWR** — Williams 2017 (EWMA 가중), Hulin 2016 (Rolling)
- **Monotony/Strain** — Foster 1998
- **TRIMP Edwards** — Edwards 1993 (5존 심박 가중)
- **HRV ln-RMSSD** — Plews & Laursen 2013 (ln 먼저 → 모집단 SD)
- **Tanaka HRmax** — Tanaka 2001 (208 − 0.7 × 나이)
- **Nordic Imbalance** — 영국 축구협회 안전 기준 10% 임계

---

## 개인정보 보호

- 선수 기록은 **관리자가 승인한 구단 스태프**만 볼 수 있고, 범위는 역할마다 다름(위 표). 진단명과 의무 메모는 의무 트레이너와 피지컬 코치만 열람.
- 학부모 열람 기능은 **코치 승인** 후 공유 링크 발급 (v1.1 예정).
- 데이터 보관 기간 · GDPR/KISA 대응 — PRD §6.1 참조 (운영 단계 이전에 확정).

---

## 현재 준비 상태 (Progress Tracker)

> 개발 진척 상황. 선수/학부모께 "이 기능은 지금 쓸 수 있는지" 를 알려드리는 섹션입니다.

### ✅ 완료 — 공식·분석 엔진 (내부 라이브러리)
- **공식 라이브러리 11종 완성** (`packages/formulas`) — sRPE / Monotony / Strain / Nordic Imbalance / ACWR (Rolling + EWMA) / Dual ACWR / WHOOP Strain→load / Wellness 4문항 / TRIMP Edwards / HRV ln-RMSSD / Tier 자동판정 / Load 폴백 체인 / Test fitness index
- **일일 분석 조립 레이어** (`packages/analysis`) — 선수 한 명의 하루 데이터를 넣으면 Tier · 신뢰도 · ACWR · 플래그까지 한 번에 돌려주는 `computeDailyAnalysis()` 함수
- **처방 룰 엔진 (§6.1-6.4)** (`packages/analysis/prescription.ts`) — ACWR 구간 · 활성 플래그 · 부상 신호를 조합해 **"오늘 regular / technical / recovery / off_day"** 자동 결정. 볼륨 조정 % · 강도 상한 · 피해야 할 운동 리스트 · 주기화 모델 오버레이(TP/FP/Concurrent/Microdosing) · 신뢰도 낮을 때 "참고 권고" 격하 포함. 의료진 상담 필요 시 코치에게 배너 신호.
- **플래그 지속일 집계 레이어 (§6.2 + §D-02)** (`packages/analysis/flag-aggregator.ts`) — 매일 들어오는 신호에서 **"위험이 며칠째 지속되는지"** 자동 추적. HRV 3일 연속·수면 2일 연속·웰니스 3일 연속·자가수면 2일 연속 등 명세의 "연속일 임계" 전부 코드화. 의료진 상담 트리거(§D-02): 지난 7일 중 danger 플래그 **비연속 합계 3일** 자동 카운트. Tier 별 enabled 플래그 세트로 "T4 에서는 Monotony/통증만 본다" 같은 §6.0 룰셋 강제.
- **통합 orchestrator — `computeFullDailyReport()`** (`packages/analysis/full-report.ts`) — 지금까지의 모든 레이어를 **하나의 함수**로 묶음. 호출 측은 "선수 ID + 날짜 + 당일 입력 + 과거 시계열" 만 넘기면 §7.2 YAML 전체 (tier · confidence · load_metric_source · computed · aggregated_flags · prescription) 를 한 번에 돌려받음. 코치 UI/API 가 이 함수 하나만 호출하면 됨.
- **GPS CSV 파서** (`packages/analysis/src/io/gps-csv-parser.ts`) — 한글 헤더 11개 (뛴 시간/거리/ACD Load/RPE 등) 자동 매핑. 열 순서 자유, 쉼표 포함 숫자(`"5,233.1"` → `5233.1`), `"-"` 는 null 처리, 미지 컬럼은 `unmapped_columns` 로 투명 보고. **VALD CSV 감지기** 포함 — CMJ/CMRJ/Nordic/IMTP/Forceframe/30m_sprint 자동 식별.
- **데이터 저장소 + 일일 파이프라인** (`packages/analysis/src/db/*`) — `PlayerDataStore` 추상 포트 + `InMemoryPlayerDataStore` 구현체. `runDailyPipeline(store, playerId, date, input)` 한 번 호출로 **오늘 입력 → 28일 pull → Tier/공식/플래그/처방 → 리포트 저장** 전체 자동화.
- **팀 대시보드 집계 + CLI 데모** (`packages/analysis/src/team/team-overview.ts`, `demo/run-demo.ts`) — `computeTeamOverview()` 선수별 리포트 배열 → Tier/플래그/처방 분포 + 신호등 색상 + 심각도 순 정렬. 샘플 선수 5명 28일 시뮬레이션 CLI 데모 포함.
- **처방 룰 fixture regression** (`qa/fixtures/prescription_rules.yaml`) — QA 명세 §3.1 스키마대로 R-01~R-06 매트릭스 fixture + computePrescription 회귀 테스트. 임계값·플래그 enum 변경 시 regression 안전망이 자동 차단.
- **처방 룰 섬세화 — known_delta 2건 해소** — R-04 injury_mild_recovery + R-05 medical_plus_flags_ge_2 분기 수렴 완료. 명세·구현 100% 동기화.
- **코치 대시보드 작동 프로토타입** (`frontend/coach-dashboard.html`) — 브라우저로 바로 여는 단일 HTML. 상단 요약·선수 리스트·상세 패널. `demo/run-demo.ts` → JSON export → `build-dashboard.js` 로 HTML 에 inline inject.
- **Tier별 14일 추세 sparkline** — 선수 상세 패널에 Tier 별 조건부 시계열 지표 섹션. 각 지표 최근값 + 과거평균 대비 delta + SVG mini line chart.
- **지표 카테고리 아코디언** — 수집 데이터 카테고리별로 **클릭 펼침/접힘 그룹**. 🏃 훈련 부하 · 📡 GPS · ⌚ 웨어러블 · 📝 자가 웰니스.
- **벤더 공통 지표 + 선수 단일 기기 정책** — 선수마다 wearable 하나만 연결. UI 라벨이 source 기반 동적.
- **선수 모바일 PWA 입력 폼** (`frontend/player-form.html`) — Tier 별 폼 분기 + M6 자동 측정 + localStorage 오프라인 큐.
- **설치 가능한 PWA** (Service Worker + manifest) — iOS/Android 홈 화면 추가 + 오프라인 캐싱.
- **처방 결정 경로 시각화** — 상세 패널 "왜 이 처방인가?" 섹션, 11 분기 라벨링.
- **최상위 README + 개발자 온보딩** — 루트 `README.md` 신규. 신규 참여자 1분 파악.
- **샘플 선수 11명 — 결정 분기 전부 노출** — 데모 5명 → 11명(A~K) 확장. 코치 대시보드에서 11개 결정 분기 실제 발화.
- **bkend.ai 어댑터 skeleton + Async 포트** — AsyncPlayerDataStore + BkendPlayerDataStore fetch shell + 17건 테스트.
- **`runDailyPipelineAsync`** — Promise.all 로 네트워크 왕복 압축, 알파 전환 1줄 교체.
- **결정 트리 ASCII 명세 다이어그램** — §6.3.1 신설, 11개 분기 플로우차트 공식 문서화.
- **선수 PWA 지난 7일 셀프 요약** — 선수 폼 하단 "이번 주 요약" 섹션 (명세 §6.2 Q8 처방 미노출 유지).
- **🆕 Supabase 전환 (BaaS 확정)** — BaaS = **Supabase** 확정. 사용자 Supabase 과거 경험 + Postgres SQL + RLS + pgvector + Text-to-SQL 지원 성숙 조합. `SupabasePlayerDataStore` 어댑터 + 테이블 5종 스키마 (players · player_configs · daily_inputs · daily_reports · test_events · team_members) + RLS 정책 (coach/player/parent/medical 4 role) + Postgres RPC 함수 6종 + 셋업 가이드. `BkendPlayerDataStore` 는 `@deprecated` 로 마크.
- **테스트 284건 통과** — 공식·플래그·처방·CSV·저장소·파이프라인·팀집계·처방 fixture·Tier별 timeseries 전체가 매일 자동 검증

### ✅ 완료 — 사용자 인터페이스
- 코치 데스크톱 대시보드 (`frontend/coach-dashboard.html`) — 선수 리스트·상세·Tier별 추세·카테고리 아코디언·벤더별 라벨
- 🆕 선수 모바일 PWA 입력 폼 (`frontend/player-form.html`) — Tier 별 폼 분기, M6 자동 측정, 오프라인 큐
- 🆕 MEDICAL 탭과 스태프 역할 5가지 (2026-12-26) — 통증 분류, 부상 등록, 복귀 5단계, 역할별 열람 범위, 자동 처방에 재활 단계 반영

### ⏳ 예정 — 외부 연동
- GPS CSV 자동 업로드 (한글 헤더 매핑)
- WHOOP OAuth 연동 (Developer Portal 앱 등록 후)
- bkend.ai 데이터베이스 연결 (계정 생성 후)

### 📋 예정 — 외부 연동 준비
- bkend.ai 실 DB 어댑터 (PlayerDataStore 포트 구현)
- WHOOP OAuth 어댑터 (일일 자동 sync)
- VALD 파일 상세 필드 매핑 (현재는 타입 감지만, 각 테스트 지표 파싱은 미구현)

---

## FAQ

**Q. 지금 바로 선수에게 쓸 수 있나요?**
A. 아직 아닙니다. 공식 엔진은 완성됐지만 선수가 입력할 **화면** 과 **데이터 저장소** 가 아직 없습니다. 2026년 Q1 중 알파 테스트 예정.

**Q. WHOOP 안 쓰면 정말 괜찮은가요?**
A. 괜찮습니다. T3 등급으로 자동 분류되고, HRV 대신 **매일 4문항 설문** (수면·기분·근육통·스트레스) 이 회복 상태 proxy 로 작동합니다.

**Q. 월별 피지컬 테스트는 꼭 해야 하나요?**
A. T3 이상 등급을 받으려면 **CMJ · Nordic · 30m 스프린트 · IMTP 중 최소 2종** 을 월 1-2회 측정해야 합니다. 체력 추세의 기준선을 만들기 위함입니다.

**Q. 데이터가 적을 때는 어떡하나요?**
A. 축적 일수에 따라 **신뢰도(confidence)** 가 자동 조정됩니다 (high → medium → low → advisory_only). 축적 14일 미만이면 UI 에 "참고용" 반투명 레이어가 덮여, 코치가 신뢰도에 맞춰 판단할 수 있습니다.

---

*이 문서는 개발 진행에 따라 계속 업데이트됩니다. 궁금한 점은 담당자에게 문의 주세요.*
