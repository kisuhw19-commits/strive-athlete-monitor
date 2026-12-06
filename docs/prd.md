# Strive Athlete Monitor — Product Requirements Document (PRD) v1.0

> **Project**: Strive Athlete Monitor (개인 MVP)
> **Level**: Starter
> **Author**: pm-lead (bkit PM Agent Team)
> **Date**: 2026-11-16
> **Depends on**: `agents/sports-science-advisor.md` v0.2 (스포츠 과학 단일 진실 공급원)
> **Status**: 공개 질문 14개 전부 PRD에서 Close. sports-science-advisor v1.0 승격 준비 완료.

---

## 0. 읽는 법 / Reading map

| 대상 | 섹션 |
|---|---|
| 전체 개요 빠르게 | §1 |
| 백엔드 (`bkend-expert`) | §4 Data in/out, §6 NFR, §10 Dependencies |
| 프론트엔드 (`frontend-architect`) | §2 Personas, §4 Input UX budget, §4 Tier-aware behavior, §10 Dependencies |
| QA (`qa-strategist`) | §5 Open Question closures, §7 Metrics, §9 Risks, §10 Dependencies |
| 스포츠 과학 (`sports-science-advisor`) | §5 Open Question closures (→ v1.0 입력) |

**모든 공식/임계값/처방 룰은 sports-science-advisor 참조.** PRD는 UX·범위·우선순위만 결정. 모든 가정은 `ASSUMPTION:` 태그.

---

## 1. Executive Summary

### 1.1 문제

1:1 레슨 코치가 선수를 소속팀으로 돌려보낸 순간부터 **데이터 블랙박스**가 시작된다. 레슨에서 쌓은 체력·기술 자본이 팀 환경에서 손실되거나 과부하로 부상으로 이어져도 코치는 알 수 없다. GPS 도입 여부가 팀마다 다르기 때문에 **"모든 선수가 같은 데이터 조건"이라는 가정은 성립하지 않는다**.

### 1.2 솔루션

Tier 기반(T1 Full / T2 Wearable / T3 Self-report+Test / T4 Minimal / T0 결측) 선수 모니터링 앱. 네 축 기능 — **(1) 일일 트레이닝 로드 모니터링, (2) 부하 기반 운동 처방, (3) 선수 일정 관리, (4) 선수 프로필(체성분 + 피지컬 테스트)** — 전부 Tier-aware 하게 동작한다. WHOOP OAuth 통합으로 T2 선수의 외적 부하 proxy를 확보한다. 공식·임계값은 sports-science-advisor §5-§6에서만 관리하고, 앱은 렌더링과 입력만 담당한다.

### 1.3 Scope (MVP)

- **사용자 1명** (Performance/Fitness Director) + 관리 선수 ≤ 20명 (`ASSUMPTION: A4`)
- 플랫폼: 웹 (모바일 responsive). PWA 수준의 오프라인 입력 큐 1단계
- 지역/언어: 한국어 전용
- 외부 통합: **WHOOP (MUST, MVP IN)**. Garmin/Oura/Catapult = OUT (v1.1 어댑터 설계만 미리)
- 테스트 기기 자동 연동: OUT. CSV 업로드 + 수동 폼만 MVP.

### 1.4 4-Perspective Summary

| 축 | 내용 |
|---|---|
| **Problem** | 복귀 후 데이터 단절. GPS 유무가 선수마다 달라서 단일 지표 운용 불가. |
| **Solution** | Tier-aware 자동 처방 + WHOOP 통합 + 공식 단일 SoT. |
| **Function UX Effect** | 선수 일일 입력 ≤ 30초 (T2-T4). 코치는 아침 5분 안에 "오늘 처방" 결정. |
| **Core Value** | 레슨-복귀 연속성 보장. 부상 리스크 조기 감지. |

---

## 2. Personas — Tier-Segmented Athletes

> 코치 Persona는 "사용자 본인(Performance Director, 한국, U16-U18 유소년 축구 중심)"으로 고정. 재정의하지 않는다.
> **아래 3개 Persona는 Tier 축으로 세그먼트된다** — demographic이 아니라 데이터 수집 환경이 UX를 결정하기 때문.

### 2.1 Persona A — "엘리트 유소년 (T1 Full)"

| 항목 | 내용 |
|---|---|
| 대표 예 | 대전하나시티즌 U18 핵심 선수, 팀에서 GPS(Catapult/StatSports) 세션 데이터 제공 가능 |
| 데이터 가용 | GPS CSV + WHOOP + sRPE + 월 1-2회 VALD 테스트 |
| JTBD (선수측) | "내 훈련 부하가 과한지 코치가 즉시 알고 조정해주면 좋겠다" |
| 입력 피로도 허용 | 중간 — WHOOP 자동 + 세션 후 RPE 슬라이더 1개 + 팀 코치가 공유한 GPS CSV 월말 업로드 |
| 처방 품질 (예상) | ★★★★ (confidence high) |
| MVP 비중 | 15-25% (`ASSUMPTION: A1`) |

### 2.2 Persona B — "개인 레슨 복귀 선수 with WHOOP (T2 Wearable)"

| 항목 | 내용 |
|---|---|
| 대표 예 | 1:1 레슨 종료 후 지역 클럽 복귀, 코치가 WHOOP 가입 지원한 선수 |
| 데이터 가용 | WHOOP (자동) + sRPE (일일 입력) + 월 1-2회 테스트 |
| JTBD | "팀에선 아무도 날 안 봐주니까 선생님이 원격으로라도 챙겨줬으면" |
| 입력 피로도 허용 | 낮음 — WHOOP 자동, 세션 후 RPE + 지속시간만 |
| 처방 품질 | ★★★ (confidence medium) |
| MVP 비중 | 35-45% — **MVP 주력 세그먼트** |

### 2.3 Persona C — "소속팀 복귀 선수 no wearable (T3/T4 Self-report)"

| 항목 | 내용 |
|---|---|
| 대표 예 | 웨어러블 없음, 월 1-2회 레슨 방문 시에만 VALD 테스트 가능 |
| 데이터 가용 | sRPE + 자가보고 wellness (수면시간·기분·근육통·스트레스) + 월간 테스트 (T3) 또는 sRPE만 (T4) |
| JTBD | "하루 종일 뭐 입력하기 싫지만, 아프기 전에 쉬라고 말해주면 좋겠다" |
| 입력 피로도 허용 | 매우 낮음 — 매일 ≤30초 |
| 처방 품질 | ★★ (T3, confidence low) / ★ (T4, advisory_only) |
| MVP 비중 | 30-50% (`ASSUMPTION: A1` — 운영 2주 후 재측정) |

### 2.4 Tier 이동 가능성

- **승격 유인**: 선수가 1달간 GPS CSV 1건이라도 올리거나 WHOOP 가입하면 Tier 자동 승격 알림
- **강등**: 7일 이상 데이터 유입 없으면 Tier 자동 강등 (cap 유지)
- **`default_tier_cap` 설정 책임**: 코치. 선수 생성 시 지정, 언제든 수정. 기본값 = "자동(cap 없음)"

---

## 3. Jobs-to-Be-Done (코치 측, 4개 기능별)

| # | JTBD | 성공 신호 |
|---|---|---|
| **JTBD-1 (모니터링)** | "오늘 이 선수의 상태(부하·HRV·플래그)를 한 눈에 파악하고 싶다" | 하루치 상태 카드 열람 ≤ 10초 |
| **JTBD-2 (처방)** | "오늘 이 선수에게 어떤 세션을 시킬지 자동 권고를 받고 싶다" | 처방 카드 생성 ≤ 2초, 코치가 수용/수정/기각 1클릭 |
| **JTBD-3 (일정)** | "선수의 경기·훈련·테스트·휴식을 월/주 뷰로 관리하고, 겹침·과부하 리스크를 미리 본다" | 월 뷰 로딩 ≤ 1초, 경기/테스트 D-day 대비 전일 저부하 자동 플래그 |
| **JTBD-4 (프로필)** | "이 선수의 체성분·피지컬 테스트 추세를 열어 레슨 처방 설계에 쓴다" | CMJ·Nordic·30m·FMS·인바디 추세 그래프 1 스크롤 내 |

---

## 4. 기능 세부 — 4개 Pillar

> 각 Pillar 공통 포맷: User Stories / Tier-aware behavior / Data in·out / Input UX budget / MVP 우선순위.
> Data 계약은 sports-science-advisor §7을 **참조만** (중복 정의 금지).

### 4.1 Pillar 1 — 일일 트레이닝 로드 모니터링

#### 4.1.1 User Stories

**코치 측**
- C1-1: 코치로서, 아침에 **선수 리스트 뷰**에서 어제 세션/오늘 상태를 색상 카드로 한 번에 본다 (MUST)
- C1-2: 코치로서, 선수 1명 상세 뷰에서 **ACWR·Monotony·Strain·HRV**를 7/28일 추세 그래프로 본다 (MUST)
- C1-3: 코치로서, Tier 자동 판정 결과와 **confidence 태그**를 모든 수치 옆에서 본다 (MUST)
- C1-4: 코치로서, 선수의 **Tier 분포 7일 히스토리**(어느 날은 T2, 어느 날은 T3 등)를 통해 데이터 결측 패턴을 본다 (SHOULD)
- C1-5: 코치로서, **GPS CSV를 드래그-드롭 업로드**하면 한글 헤더 자동 매핑한다 (MUST — 레거시 CSV 포맷 그대로)
- C1-6: 코치로서, **WHOOP 데이터는 자동 싱크**된다 (MUST)

**선수 측**
- P1-1: 선수로서, 훈련 끝나고 **RPE 슬라이더 + 지속시간 + 세션 타입 태그**만 입력하고 끝낸다 (MUST)
- P1-2: 선수로서, 통증 부위를 **드롭다운 + 자유텍스트**로 신속 입력한다 (MUST)
- P1-3: 선수로서, **자가보고 wellness** (수면시간/기분/근육통/스트레스 1-5)를 아침 1분 안에 입력한다 (SHOULD — T3/T4 승격)
- P1-4: 선수로서, 입력이 네트워크 끊김에 **오프라인 큐로 저장**되고 복원된다 (SHOULD)

#### 4.1.2 Tier-aware behavior

| Tier | 선수 화면 | 코치 화면 |
|---|---|---|
| T1 | GPS 자동 연동 알림만. RPE+세션타입 입력 (≤30초) | ACWR dual (GPS vs sRPE) + 교차검증 경고 + 모든 플래그 활성 |
| T2 | WHOOP 자동 알림 + RPE+세션타입 (≤30초) | ACWR (WHOOP Day Strain 기반) + sRPE 교차검증. HRV/Sleep/Recovery 플래그 |
| T3 | Wellness 4문항 + RPE + 세션타입 (≤60초) | ACWR (sRPE 단일) + Session Wellness 기반 플래그 + "GPS/WHOOP 추가 시 품질 상승" 유인 |
| T4 | RPE + 지속시간 (≤15초) | ACWR + Monotony/Strain만. "advisory_only" 큰 라벨. 월 1회 "데이터 추가 수집 제안" 알림 |
| T0 | — | "데이터 요청" 상태 표시 + 선수에게 입력 요청 보내기 버튼 |

#### 4.1.3 Data in → out

- **In**: sports-science-advisor §7.1 schema (optional 블록 구조) + GPS CSV 업로드 (한글 헤더 매핑)
- **Out**: §7.2 일일 요약 (`tier` / `confidence` / `load_metric_source` / `computed` / `flags`)

#### 4.1.4 Input UX budget

| Tier | 선수 일일 입력 목표 | 목표 compliance rate |
|---|---|---|
| T1 | ≤ 15초 (RPE+세션타입만, GPS 자동) | 90% |
| T2 | ≤ 20초 (WHOOP 자동 + RPE+세션타입) | 85% |
| T3 | ≤ 60초 (RPE+세션타입+wellness 4문항) | 70% |
| T4 | ≤ 15초 | 75% |

> `ASSUMPTION: A2` — MVP 2주 후 실제 측정. 70% 미만이면 Tier별 필드 재검토.

#### 4.1.5 MVP 우선순위

| 기능 | 우선순위 |
|---|---|
| 선수 리스트 뷰 (색상 카드) | MUST |
| 선수 상세 (ACWR·Monotony·Strain·HRV 추세) | MUST |
| 자동 Tier 판정 + confidence 라벨 | MUST |
| GPS CSV 업로드 (한글 헤더) | MUST |
| WHOOP OAuth + 일일 자동 싱크 | MUST |
| 선수 RPE + 세션타입 입력 | MUST |
| Wellness 4문항 (T3/T4) | MUST |
| 오프라인 큐 입력 | SHOULD |
| 통증 부위 입력 | MUST |
| 자가보고 sprint feel 0-10 (Q10) | COULD (MVP) → MUST (v1.1 승격 시) |

---

### 4.2 Pillar 2 — 부하 기반 운동 처방

#### 4.2.1 User Stories

**코치 측**
- C2-1: 코치로서, 선수 상세 뷰에서 "**오늘 처방**" 카드를 자동으로 본다 (state / volume_adjustment / intensity_cap / avoid / rationale) (MUST)
- C2-2: 코치로서, 처방 카드의 **confidence 태그**가 "low/advisory_only"면 UI가 뚜렷하게 "참고용" 표시로 바뀐다 (MUST)
- C2-3: 코치로서, 처방을 **수용/수정/기각** 1-click 가능. 수정 시 메모 저장 (MUST)
- C2-4: 코치로서, 선수의 **주기화 모델**(TP/FP/Concurrent/Microdosing/None)을 선수별 1개 선택하고, 처방이 이 모델 요일 특성(§6.4)과 정합한지 검증된다 (MUST)
- C2-5: 코치로서, `danger` 플래그가 7일 중 3회 이상 발생하거나 통증 부위 입력되면 **"의료진 상담 권고" 배너**가 뜬다 (MUST)
- C2-6: 코치로서, **플래그 지속일 임계값**을 설정화면에서 조정한다 (예: HRV 연속 3일 → 2일로) (SHOULD)

**선수 측**
- P2-1: 선수로서, 오늘 "코치 권고" 카드를 홈에서 본다 (state·intensity·avoid·rationale 요약) (SHOULD)
- P2-2: 선수로서, 처방을 읽고 **"수행함/부분수행/수행불가"** 응답을 남긴다 (COULD)

#### 4.2.2 Tier-aware behavior

| Tier | 처방 품질 | UI 표기 |
|---|---|---|
| T1 | 완전 — §6.1-§6.4 전체 룰 활성 | 단정형 ("오늘 회복 세션") |
| T2 | §6.1(sRPE+Strain) + §6.2(HRV/Sleep/RHR/Recovery) + §6.3 + §6.4 | 단정형 but "confidence: medium" 보임 |
| T3 | §6.1(sRPE) + §6.2(Wellness 기반) + §6.3 간이판 | "권고" 어투. "GPS/WHOOP 수집 시 정확도 상승" 힌트 |
| T4 | §6.1 + Monotony/Strain만 | "참고용 advisory_only". 처방 상단에 큰 디스클레이머 |
| T0 | 처방 없음 | "데이터 부족 — 입력 요청" 버튼 |

#### 4.2.3 Data in → out

- **In**: §4.1.3 출력 전체 (ACWR·플래그·테스트 base 등)
- **Out**: §7.2 `prescription` 블록 전체 (state/volume_adjustment_pct/intensity_cap/avoid/rationale/periodization_overlay/confidence_disclaimer) + 코치 overrides 로그

#### 4.2.4 Input UX budget

- 코치 처방 열람 + 결정 ≤ **15초/선수** (즉, 20명 선수 아침 체크 ≤ 5분, JTBD-2 성공 조건)
- 코치 override 입력 (메모) ≤ 30초

#### 4.2.5 MVP 우선순위

| 기능 | 우선순위 |
|---|---|
| 자동 처방 카드 생성 (ACWR + flags + 모델 overlay) | MUST |
| confidence 태그 UI 차등 | MUST |
| 수용/수정/기각 1-click + override 로그 | MUST |
| 의료진 상담 배너 (Q8 트리거) | MUST |
| 선수별 주기화 모델 선택 (Q5) | MUST |
| 플래그 임계값 조정 설정 (Q7) | SHOULD |
| 선수 측 처방 뷰 | SHOULD |
| 선수 "수행함/부분수행/수행불가" 응답 | COULD |

---

### 4.3 Pillar 3 — 선수 일정 관리

#### 4.3.1 User Stories

**코치 측**
- C3-1: 코치로서, 선수별 **월 캘린더**에 경기/훈련/테스트/휴식/부상을 색상 태그로 본다 (MUST)
- C3-2: 코치로서, 캘린더에 이벤트를 **드래그로 생성·이동** (SHOULD)
- C3-3: 코치로서, 경기·테스트 D-day 전일에 **"저부하 권고" 플래그**가 캘린더에 자동 표시된다 (§6.3) (MUST)
- C3-4: 코치로서, 여러 선수의 **일정 겹침 뷰**(이번주 전체) 열람 (SHOULD)

**선수 측**
- P3-1: 선수로서, 내 일정 월 뷰를 본다 (경기·테스트·휴식 포함) (MUST)
- P3-2: 선수로서, 다가올 이벤트 **D-N** 홈 카드를 본다 (SHOULD)

#### 4.3.2 Tier-aware behavior

- Tier 무관. 일정 데이터는 Tier와 독립. 단, 테스트 이벤트 입력 시 "다음날 처방이 저부하로 오버라이드됨" 미리보기 표시.

#### 4.3.3 Data in → out

- **In**: `schedule_event { player_id, date, type: match|training|test|rest|injury, title, notes }`
- **Out**: 캘린더 렌더 + 처방 로직 입력 (D-day/D+1 저부하 룰)

#### 4.3.4 Input UX budget

- 이벤트 생성 ≤ **10초** (type 드롭다운 + 날짜 + 선택적 메모)

#### 4.3.5 MVP 우선순위

| 기능 | 우선순위 |
|---|---|
| 선수별 월/주 캘린더 (CRUD) | MUST |
| 이벤트 타입 5종 색상 코딩 | MUST |
| D-day/D+1 처방 연동 | MUST |
| 드래그 생성·이동 | SHOULD |
| 다중 선수 겹침 뷰 | SHOULD |
| iCal 내보내기 | COULD |

---

### 4.4 Pillar 4 — 선수 프로필 (체성분 + 피지컬 테스트)

#### 4.4.1 User Stories

**코치 측**
- C4-1: 코치로서, 선수 생성 시 **마스터 프로필**(이름·생년월일·소속팀·포지션·sport·`default_tier_cap`·주기화 모델)을 입력한다 (MUST)
- C4-2: 코치로서, 체성분(인바디) 데이터를 **CSV 업로드 or 수동 폼**으로 추가한다 (MUST)
- C4-3: 코치로서, 각 테스트 결과(CMJ·CMRJ·Nordic·IMTP·Forceframe·FMS·30m·인바디·Lactate)를 **추세 그래프**로 본다 (MUST)
- C4-4: 코치로서, Nordic **L/R 불균형 10% 초과** 테스트가 들어오면 선수 상세 상단에 플래그가 뜬다 (MUST, Q9)
- C4-5: 코치로서, 최근 테스트의 **개인 z-score** (position norms 또는 과거 자신 대비)를 "체력 base"로 보고, 월 1회 처방 base 갱신 (SHOULD, Q11)
- C4-6: 코치로서, VALD CSV 원본 그대로 drag-drop 업로드하면 **test_type 자동 감지** (CMJ/Nordic/IMTP/Forceframe/CMRJ) (MUST)
- C4-7: 코치로서, 30m 스프린트 CSV도 드롭 업로드 + 스플릿/누적/벨로시티 자동 파싱 (MUST)

**선수 측**
- P4-1: 선수로서, 내 **최신 테스트 결과**와 **과거 대비 변화**를 본다 (MUST — 동기부여)

#### 4.4.2 Tier-aware behavior

- 테스트 데이터는 T1-T3 모두에서 "체력 base"로 사용. T4는 테스트가 없기 때문에 자동 T3로 **승격**.
- 인바디는 Tier와 독립 (프로필 요소).

#### 4.4.3 Data in → out

- **In**: sports-science-advisor §7.1.1 `test_event` 스키마 + 원본 CSV 파일 보존
- **Out**: §7.3 `interpretation` (z_score/change/asymmetry_pct/flags/recommended_action)

#### 4.4.4 Input UX budget

- CSV 업로드 1회 ≤ **30초** (드롭 → 매핑 미리보기 → 저장)
- 수동 테스트 입력 (인바디 등) ≤ **2분/이벤트**

#### 4.4.5 MVP 우선순위

| 기능 | 우선순위 |
|---|---|
| 선수 마스터 (생성/수정/삭제, tier_cap, 주기화 모델) | MUST |
| 인바디 입력 (CSV + 수동) | MUST |
| VALD CSV 자동 매핑 (CMJ·CMRJ·Nordic·IMTP·Forceframe) | MUST |
| 30m 스프린트 CSV | MUST |
| 테스트별 추세 그래프 | MUST |
| Nordic L/R 불균형 플래그 (10%) | MUST |
| z-score 기반 "체력 base" 월 갱신 | SHOULD |
| Lactate 입력 | COULD |
| 선수측 테스트 뷰 | SHOULD |

---

## 5. Open Questions — Closures (Q1-Q14)

> sports-science-advisor §9의 공개 질문 14개를 PRD 책임으로 Close. 결과는 spec v0.2 → v1.0 승격 입력.

| # | 질문 | **Close 결정** | 근거 / 영향 |
|---|---|---|---|
| **Q1** | ACWR Rolling vs EWMA | **둘 다 계산 저장, EWMA를 처방 룰 입력. UI는 기본 EWMA 표시, 토글로 Rolling** | Williams 2017 민감도. 코치가 두 지표 비교해 판단하는 사용성 확보 |
| **Q2** | TRIMP 변형 | **Edwards 채택** | 심박존 5구간이 설명 쉬움. 심박계 데이터가 있는 T1-T2에서만 활성 |
| **Q3** | (폐기) | §4.5.3 Tier 폴백 체인으로 승격 | 재확인 |
| **Q4** | Sprint 임계 | **고정 19.8 km/h (축구 디폴트)** + **선수 마스터에 "%피크속도 보정 활성" 옵션 토글** (v1.0부터 가용, 기본 OFF) | 비교 일관성 보장 + 엘리트 선수는 보정 가능 |
| **Q5** | 주기화 모델 운영 | **선수별 1개 선택 (필수 필드). 기본값 = Tactical Periodization. 변경 시 날짜 로그 저장** | UI 복잡도와 처방 정합성 균형 |
| **Q6** | HRV 소스 우선순위 | **WHOOP > 수동 아침 측정. Garmin/Oura는 v1.1** | MVP WHOOP만 통합 결정과 정합 |
| **Q7** | 플래그 지속일 기본값 | **3일 기본. UI 설정에서 1-7일 조정. 선수별 override는 v1.1** | 알람 피로도 운영 후 조정 |
| **Q8** | 의료진 상담 트리거 | **`danger` 플래그 7일 중 3회 이상 OR 통증 부위 1회 이상 입력 → 코치에게 "의료진 상담 권고" 배너, 선수에게는 미노출** | 책임 범위 명확화. 선수 공황 방지 |
| **Q9** | 불균형 임계 (Nordic L/R) | **10% 기본, 설정화면에서 5-20% 조정** | Q7과 동일 패턴 |
| **Q10** | GPS 없는 선수 자가보고 HSR/Sprint | **MVP는 "전력질주 느낌 0-10"만 선택 수집. 횟수 추정 입력은 v1.1. 결과는 처방에 쓰지 않고 "메모성" 저장** | 선수 피로도 보호 + 신뢰도 낮은 지표의 룰 오염 방지 |
| **Q11** | 테스트 → 일일 처방 반영 | **최근 테스트의 개인 z-score 가중합을 월별 "체력 base"로 저장. 일일 룰에는 "base 대비 테스트 신뢰도 참고"만 표시. 처방 수치 조정은 v1.1** | 복잡도 억제 + 단계적 품질 향상 |
| **Q12** | `default_tier_cap` UI | **선수 생성/수정 화면에 드롭다운 (자동 / T1-T4 cap). 기본 = 자동(cap 없음). 변경 시 날짜 로그** | 운영 이력 보존 |
| **Q13** | WHOOP Day Strain → ACWR 입력 매핑 | **채택: `(day_strain / 21) × 100 × (duration_min / 60)` (단위 AU). duration_min이 없으면 WHOOP Workout duration 합을 사용, 그것도 없으면 default 60분 가정하고 confidence 1단계 하향** | §4.5.3 T2 폴백 구체화 |
| **Q14** | Garmin/Oura MVP 포함 | **MVP는 WHOOP만. v1.1에서 어댑터 추가. 데이터 모델은 `whoop.source` enum에 garmin/oura/manual을 미리 포함 (어댑터 패턴 대비)** | 범위 통제 + 미래 대비 |

**Delta for sports-science-advisor v1.0**: 상기 결정으로 §9 공개 질문 전체 Close. Spec을 v0.2 → v1.0으로 승격 가능. 변경된 조항: §5.4(Sprint 임계 보정 토글), §6.2(플래그 지속일·불균형 설정 가능 명시), §7.1(`sprint_feel_0_10`을 "메모성" 라벨링), §7.1.1(`z_score` 월별 "체력 base" 역할 명시).

---

## 6. Non-Functional Requirements (NFR)

### 6.1 데이터 보관·프라이버시

| 항목 | 요구사항 |
|---|---|
| 저장 위치 | ASSUMPTION: bkend.ai BaaS 국내 리전 (한국 선수 개인정보 + 건강정보) |
| 보존 기간 | 코치 활동 중 무기한. 선수 삭제 요청 시 30일 내 완전 삭제 |
| 건강정보 분류 | HRV·Recovery·통증 부위·테스트 결과 = 민감정보. 암호화 at rest. |
| 로그 접근권 | 코치 1인만 (단일 사용자 MVP). 선수는 자기 데이터만. |
| 백업 | 일 1회 자동. 선수 데이터 export JSON 1-click (책임·이전 대비) |

### 6.2 WHOOP OAuth

| 항목 | 요구사항 |
|---|---|
| OAuth 플로우 | WHOOP 공식 OAuth 2.0. 선수가 코치 링크를 통해 연동 |
| Token 저장 | refresh_token 암호화. 만료 시 자동 재갱신 큐 |
| 싱크 주기 | 매일 1회 (한국시간 09:00). 수동 "지금 싱크" 버튼 |
| Rate limit | WHOOP API quota (ASSUMPTION: 선수당 일일 호출 수 상한) 모니터. 20명 선수 기준 1일 60 호출 이내 설계 |
| 실패 처리 | 실패 시 선수 해당 일 Tier를 자동 하향. 코치 알림 |

### 6.3 한국어 로컬라이제이션

- 모든 UI 한국어. 소수 테스트 용어(CMJ·RSI·ACWR 등)는 영어 유지 (업계 표준).
- 날짜: `YYYY-MM-DD` 저장, `YYYY.MM.DD (요일)` 표시.
- 시간대: `Asia/Seoul` 고정.
- CSV 입력 한글 헤더 지원 (§4.1.1 C1-5).

### 6.4 선수 입력 오프라인 내성

- 선수 일일 입력 (RPE/wellness/통증) 폼은 **오프라인 로컬스토리지 큐** → 네트워크 복원 시 자동 flush (SHOULD).
- 서버 중복 방지: `player_id + date + submission_id` idempotent.

### 6.5 성능

- 선수 리스트 뷰 (최대 20명) 초기 로드 ≤ 1초 (ASSUMPTION: p95)
- 선수 상세 뷰 로드 ≤ 1.5초
- ACWR·플래그·처방 재계산 (일일 1회 백그라운드 + on-demand) — 단일 선수 ≤ 500ms

### 6.6 가용성

- 월 가용률 목표 99% (개인 MVP라 엄격 SLA 불필요)
- 유지보수 공지 코치 UI에만 노출

---

## 7. Success Metrics

> 개인 MVP라 수치 KPI를 가볍게. 운영 2개월 시점 리뷰.

| # | 지표 | 목표 (2개월) | 측정 방법 |
|---|---|---|---|
| **M1** | 선수별 일일 입력 compliance rate | T1-T2: 85%, T3: 70%, T4: 75% | `internal_load` 또는 `whoop` 블록 존재 일 / 선수당 활동일 |
| **M2** | 코치 주간 리포트 완성률 (주간 한번씩 각 선수 요약 열람) | 주당 선수 열람 커버리지 90% | 주간 뷰 열람 로그 |
| **M3** | 부상/통증 조기 감지 건수 | "danger 플래그 3일 연속" 알림 발생 후 선수가 실제 부상 보고한 사례 수 | 알림 vs 통증 입력 vs 사후 코치 메모 |
| **M4** | Tier 분포 (운영 2개월 시점) | T1: ≥15%, T2: ≥35%, T3+T4: ≤50% | 일별 Tier 평균 |
| **M5** | 처방 수용률 | 코치가 "수용" 선택한 처방 비율 ≥ 70% | 처방 카드 응답 로그 |
| **M6** | 선수 입력 평균 시간 | T2-T4 선수당 ≤ 30초/일 | 폼 열림~제출 시간 로그 |

> M4 미달(T3+T4 >50%) 시 선수 Wearable 보급 전략 재검토. M3가 핵심 임팩트 지표지만 n이 작아 질적 기록도 병행.

---

## 8. Out of Scope — MVP에서 뺀 것

| # | 항목 | 이유 | 재검토 시점 |
|---|---|---|---|
| 1 | Garmin / Oura 통합 | Q14 — 범위 통제 | v1.1 |
| 2 | Catapult/StatSports/PlayerTek **API 직접 연동** | MVP는 CSV 업로드로 충분 | v1.2 |
| 3 | 다중 코치 지원·팀/클럽 테넌트 | Starter MVP | v2.0 |
| 4 | 팀 소속 코치와 **데이터 공유 범위·권한 모델** | 프라이버시·법적 검토 필요 | v1.1~v2.0 |
| 5 | 의료 모듈 (재활 단계·복귀 프로토콜) | §3 사용 금지 범위. 자격 밖 | out-of-scope 영구 (외부 의료진 연계만) |
| 6 | 영양 세부 (칼로리·매크로 계획) | §3 사용 금지 범위 | v1.1에서 "macronutrient ratio 가이드" 정도만 검토 |
| 7 | 심리 상담·멘탈 모듈 | §3 | out-of-scope |
| 8 | iOS 네이티브 앱 | SwiftUI 중단됨 (worklog §1). 웹 responsive로 대체 | v2.0 |
| 9 | 자동 리포트 PDF 생성 | 관리 20명 미만 — 수동 export JSON으로 충분 | v1.1 |
| 10 | 자가보고 sprint 횟수 추정 (Q10 상위판) | 신뢰도 낮음. "느낌 0-10"만 MVP | v1.1 |
| 11 | 처방 수치 조정에 테스트 base 반영 (Q11 상위판) | MVP는 "참고 지표"만 | v1.1 |
| 12 | 결제 / GTM / 다사용자 과금 | Starter 개인 사용 | — |

---

## 9. Risks & Mitigations

| # | 리스크 | 가능성/영향 | 완화 전략 |
|---|---|---|---|
| **R1** | 선수 입력 피로도 → compliance 붕괴 | 높음/높음 | Tier별 ≤30초 입력 목표 설계. M6 추적. 부족하면 wellness 4문항을 2문항으로 축약 |
| **R2** | WHOOP API rate limit / 정책 변경 | 중간/높음 | 1일 1회 싱크 + 지수 백오프. 어댑터 패턴(`whoop.source` enum)으로 Garmin/Oura 대체 가능하도록 설계 |
| **R3** | 건강정보 데이터 유출 | 낮음/매우 높음 | bkend.ai 국내 리전 + at-rest 암호화 + 선수 데이터 export/삭제 기능 (§6.1) |
| **R4** | T0 (데이터 전무) 선수 운영 공백 | 중간/중간 | T0 상태 전용 UI (입력 요청 버튼, 처방 없음 명시). 7일 T0 지속 시 코치에 이탈 경보 |
| **R5** | 공식/임계값 변경 시 처방 리그레션 | 중간/높음 | sports-science-advisor §5-§6을 QA fixture로 회귀 테스트 (qa-strategist 책임). spec 변경 → 테스트 fixture 업데이트 → PRD 반영 순 |
| **R6** | 선수가 소속팀 코치와 공유 요청 | 낮음(MVP)/중간 | Out of scope §4. 운영 중 요청 발생 시 로그만. v1.1에서 권한 모델 설계 |
| **R7** | 플래그 과잉 알림 → 코치 피로도 | 중간/중간 | 플래그 임계값 설정 UI (Q7·Q9). 알림 집계 (일 1회 요약) |
| **R8** | CSV 헤더 스펙 변경 (VALD 업데이트) | 낮음/중간 | 매핑 레이어 분리 + 알 수 없는 컬럼 "unmapped" 보존 |
| **R9** | 처방 잘못으로 선수 부상 (법적 책임) | 매우 낮음/매우 높음 | confidence ≤ low 처방에 "참고용" 라벨, 의료진 상담 트리거(Q8), T4 "advisory_only" 명시, 코치 override 로그 |

---

## 10. Dependencies on Other Agents (Handoff)

> 아래 아티팩트 각각은 이 PRD + `agents/sports-science-advisor.md` v0.2만으로 다른 트랙이 작업 시작 가능해야 한다.

### 10.1 → `bkend-expert` 백엔드

필요한 PRD 섹션: §4 (각 Pillar의 Data in/out), §6 NFR, §5 (Q12·Q13 결정)

**데이터 계약 (요약 — 상세는 sports-science-advisor §7)**

핵심 엔티티:
- `player` — 마스터 (id, name, dob, team, position, sport, default_tier_cap, periodization_model, created_at, tier_cap_history[])
- `daily_record` — 일자별 복합 입력 (player_id, date, external_load?, internal_load?, whoop?, wellness_self_report?, self_report_load?, notes) — §7.1 optional-block 구조 그대로
- `test_event` — §7.1.1 (player_id, date, test_type, raw_data json, source_file_ref?)
- `schedule_event` — (player_id, date, type, title, notes?)
- `daily_summary` — §7.2 출력 (tier, confidence, load_metric_source, computed, flags[], prescription, weekly_context) — 계산값 캐시
- `prescription_log` — 코치 override (daily_summary_id, action: accept|modify|reject, note, timestamp)
- `whoop_connection` — (player_id, access_token, refresh_token, expires_at, scope, connected_at)
- `csv_upload` — raw 파일 보존 (uploader_id, date, type: gps|cmj|cmrj|nordic|imtp|forceframe|sprint30m|inbody|lactate, player_matched, mapping_version)

**결정 필요 (handoff 즉시)**:
- 계산값(ACWR 등) 저장 vs 뷰 재계산 전략 — ASSUMPTION: 저장 (쿼리 단순성). 재계산 cron 매일 1회.
- WHOOP OAuth 플로우 세부 (리다이렉트 URL, token 저장 방식) — bkend.ai 인증 모델과 통합 필요
- 단일 코치 사용 전제지만 **row-level security**는 다 코치로 확장 가능하게 미리 설계 (`coach_id` 필드 모든 테이블에 포함)

**API 노출 (REST or RPC — bkend.ai 패턴 따름)**:
- CRUD × (player, daily_record, test_event, schedule_event)
- POST `csv_upload` → 자동 매핑 → 저장
- GET `daily_summary/{player_id}/{date}` — 처방 포함
- POST `prescription_log` — 수용/수정/기각 기록
- GET `whoop/oauth/start`, `whoop/oauth/callback`, POST `whoop/sync/{player_id}`

### 10.2 → `frontend-architect` 프론트엔드

필요한 PRD 섹션: §2 Personas, §4 (모든 Pillar Tier-aware UX + Input UX budget), §5 Q7/Q9/Q12 UI 결정

**핵심 화면 (MVP)**:
1. **코치 홈 — 선수 리스트** (Tier 배지, 오늘 상태 색상, 플래그 배지)
2. **선수 상세** — 탭 구성 ①Daily (ACWR·HRV·플래그·처방) ②Schedule (캘린더) ③Profile (테스트 추세) ④History (Tier history·override 로그)
3. **선수 생성/편집 모달** (tier_cap·주기화 모델·소속팀 등)
4. **CSV 업로드 drawer** (타입 자동 감지 + 매핑 미리보기)
5. **WHOOP 연동 플로우** (선수 초대 링크 → OAuth → 연결 완료)
6. **설정** (플래그 임계값·알림)
7. **선수 측 모바일 뷰** — 홈(오늘 과제·오늘 컨디션 입력·코치 권고) / 캘린더 / 내 테스트

**Tier-aware UI 원칙**:
- 모든 수치 옆에 **Tier 배지** (T1/T2/T3/T4) + **confidence dot** (green=high, yellow=medium, orange=low, grey=advisory)
- `confidence ≤ low`일 때 처방 카드 전체에 "참고용" 반투명 레이어
- Tier 승격 유인: T3/T4 화면 상단에 "WHOOP 연결 시 confidence 2단계 승격" 작은 CTA

**레거시 참고 (의무 아님)**:
- `Desktop/Player/index.html` 입력 폼 요소: RPE 슬라이더(1-10), 훈련시간 number, 통증부위 자유텍스트, 회복 처치 체크박스 6종, 단백질 count, 수분 섭취량 — **참고만**, 재사용 강제 아님
- `Desktop/Coach/index.html` 탭 구성: input / history / running / fms / inbody — Tier·플래그·처방 미반영, 현 PRD 요구 수준 미달

### 10.3 → `qa-strategist` QA

필요한 PRD 섹션: §5 Q1-Q14 결정값, §7 Success Metrics, §9 Risks

**회귀 테스트 Fixture**:
- 입력: `Desktop/*.csv` 샘플 전체 (GPS·CMJ·CMRJ·Nordic·IMTP·Forceframe·30m)
- 공식 기대값: sports-science-advisor §5 공식을 코드 외부 YAML/JSON fixture로 추출 → 테스트가 이 fixture와 bit-for-bit 비교
- 처방 룰 fixture: §6 룰 × Tier × 다양한 플래그 조합 → 기대 처방 state

**필수 테스트 시나리오**:
1. **공식 regression** — ACWR Rolling/EWMA, Monotony, Strain, sRPE, TRIMP Edwards, HRV ln-RMSSD baseline/SWC
2. **Tier 자동 판정** — §4.5.2 룰이 모든 입력 조합에서 올바른 Tier 산출
3. **폴백 체인** — §4.5.3 T1~T4에서 ACWR 입력 load가 올바르게 선택됨
4. **Dual ACWR 불일치 경고** — GPS 기반 vs sRPE 기반 차이 >30%일 때 경고 발생
5. **처방 룰** — §6.1 4구간 + §6.2 플래그 조합 × Tier 활성 룰셋 매트릭스
6. **의료진 상담 트리거** (Q8) — danger 7일 중 3회 OR 통증 입력
7. **Nordic 10% 불균형 플래그** (Q9)
8. **WHOOP Day Strain → ACWR 입력 매핑** (Q13 공식 정확성)
9. **선수 입력 오프라인 큐 idempotency**
10. **CSV 한글 헤더 매핑** — 컬럼 순서 바뀌어도 성공

**비기능 테스트**:
- 입력 시간 측정 (M6) — Playwright E2E로 시뮬레이션
- 선수 상세 뷰 로드 p95 ≤ 1.5s
- WHOOP API 호출 백오프 시뮬레이션

### 10.4 → `sports-science-advisor` (피드백 루프)

**본 PRD가 요청하는 spec 업데이트 (v0.2 → v1.0)**:
- §5 Open Questions 14개 전부 Close (§5 본 PRD)
- §5.2 Sprint 임계에 "%피크속도 보정 옵션" 명시 추가 (Q4)
- §6.2 플래그 지속일·불균형 임계를 "설정 가능 임계값"으로 명시 (Q7, Q9)
- §7.1 `self_report_load.sprint_feel_0_10` 라벨을 "메모성, 처방 비반영"으로 명시 (Q10)
- §7.1.1 테스트 → 월별 "체력 base" z-score 역할 공식 명시 (Q11)
- Q13 WHOOP Day Strain 매핑 공식을 §5.3 Composite 표에 공식으로 승격 등록

---

## 11. 승인 체크리스트 (Executor checklist)

- [ ] 백엔드 트랙: §10.1 테이블 + sports-science-advisor §7 기반으로 bkend.ai 스키마 설계 착수 가능
- [ ] 프론트 트랙: §10.2 화면 리스트 + §4 Tier-aware UX 규칙으로 디자인·구조 설계 착수 가능
- [ ] QA 트랙: §10.3 fixture 요건 + §5 Q1-Q14 결정값으로 회귀 테스트 계획 착수 가능
- [ ] sports-science-advisor 트랙: §10.4 업데이트 반영 → v1.0 승격

---

## 12. 변경 이력

| 버전 | 날짜 | 변경 |
|---|---|---|
| v1.0 | 2026-11-16 | 초안 — Tier 모델 반영, 공개 질문 14개 close, 4개 Pillar 정의, handoff 아티팩트 3종 |

---

*Co-Authored-By: bkit pm-lead agent team*
