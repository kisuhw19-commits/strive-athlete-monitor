# Strive Athlete Monitor — Frontend Design Document v1.0

> **트랙**: frontend-architect
> **날짜**: 2026-11-16
> **입력**: PRD v1.0 / sports-science-advisor v1.0 / worklog 2026-11-16
> **대상**: Next.js App Router 기반 웹 앱 (모바일 responsive, Vercel 호스팅)

---

## 1. Information Architecture

### 1.1 전체 화면 맵

```
strive-athlete-monitor/
├── [coach] 코치 뷰 (desktop-first, responsive)
│   ├── /                      Coach Home — 선수 리스트
│   ├── /athletes/[id]         선수 상세
│   │   ├── ?tab=daily         Daily (ACWR·HRV·플래그·처방) [기본]
│   │   ├── ?tab=schedule      Schedule (캘린더)
│   │   ├── ?tab=profile       Profile (테스트 추세)
│   │   └── ?tab=history       History (Tier history·override 로그)
│   ├── /settings              설정 (임계값·알림·WHOOP sync)
│   └── /settings/whoop        WHOOP 연동 관리
│
└── [player] 선수 뷰 (mobile-first)
    ├── /p/[playerId]          선수 홈 (오늘 처방·컨디션 입력·코치 메모)
    ├── /p/[playerId]/calendar 내 일정
    └── /p/[playerId]/tests    내 테스트 결과
```

### 1.2 모달 / Drawer (오버레이)

| 오버레이 | 트리거 | 형태 |
|---|---|---|
| 선수 생성/편집 | 홈 "선수 추가" 버튼 / AthleteRow 편집 | Dialog Modal |
| CSV 업로드 | "CSV 업로드" 버튼 | Bottom Drawer (slide-up) |
| WHOOP 연동 플로우 | 선수 카드 "WHOOP 연결" 버튼 | Dialog (3-step) |
| 처방 override 입력 | 처방 카드 "수정" 클릭 | Popover / Sheet |

### 1.3 라우팅 전략

- **Next.js App Router** 사용. `app/` 디렉터리 구조.
- 코치 뷰: `app/(coach)/...` 레이아웃 그룹 → 코치 인증 필수.
- 선수 뷰: `app/(player)/p/[playerId]/...` 레이아웃 그룹 → 토큰 링크 인증(URL 파라미터 기반), 비밀번호 불필요.
- Parallel Routes (`@modal`)로 URL 변경 없이 모달 오버레이 처리.

### 1.4 Breakpoints

| 이름 | 범위 | 주 사용 |
|---|---|---|
| `mobile` | < 640px | 선수 뷰 전용. 코치 뷰 최소 대응 |
| `tablet` | 640-1024px | 코치 홈 2-col 레이아웃 |
| `desktop` | ≥ 1024px | 코치 메인 — 사이드바 + 콘텐츠 |

ASSUMPTION: 코치는 PC/태블릿에서 주로 사용. 선수는 스마트폰 100%.

---

## 2. Component Library Plan

### 2.1 Primitive — Tier / Confidence 표현

| 컴포넌트 | Props | 렌더 | 비고 |
|---|---|---|---|
| `TierBadge` | `tier: 'T1'|'T2'|'T3'|'T4'|'T0'` | 색상 Badge | 색맹 안전 팔레트 §8 참조 |
| `ConfidenceDot` | `level: 'high'|'medium'|'low'|'advisory'` | 8px 원 + 툴팁 | green/yellow/orange/grey |
| `TierConfidenceGroup` | `tier`, `confidence` | TierBadge + ConfidenceDot 조합 | 모든 수치 옆 항상 표시 |
| `AdvisoryOverlay` | `show: boolean`, `children` | 반투명 레이어 + "참고용" 텍스트 | confidence <= low 시 PrescriptionCard 위에 적용 |

### 2.2 처방 / 플래그 관련

| 컴포넌트 | Props | 비고 |
|---|---|---|
| `PrescriptionCard` | `prescription`, `confidence`, `onAccept`, `onModify`, `onReject` | 수용/수정/기각 1-click. advisory_only이면 AdvisoryOverlay 적용 |
| `FlagChip` | `type`, `severity: 'info'|'warn'|'danger'`, `label` | severity별 색상. 여러 개 수평 나열 |
| `FlagBanner` | `flags[]` | PrescriptionCard 위 배너. danger 집계 |
| `MedicalAlertBanner` | `show: boolean` | "의료진 상담 권고" — 코치에게만 표시 |
| `TierUpgradeCTA` | `tier`, `connectedWhoop: boolean` | T3/T4에서 "WHOOP 연결 시 confidence 2단계 승격" 소형 CTA |

### 2.3 선수 리스트 / 상세

| 컴포넌트 | Props | 비고 |
|---|---|---|
| `AthleteRow` | `athlete`, `todayStatus`, `flags[]`, `tier`, `confidence` | 홈 리스트 1행. 색상 상태 표시 |
| `AthleteStatusCard` | `statusColor`, `acwr`, `tier`, `flagCount` | AthleteRow 내 상태 미니 카드 |
| `AthleteCreateEditModal` | `mode: 'create'|'edit'`, `athlete?` | tier_cap, 주기화 모델, 팀, 포지션, 스프린트 보정 토글 등 |

### 2.4 차트

| 컴포넌트 | Props | 비고 |
|---|---|---|
| `ACWRChart` | `data[]`, `showRolling`, `showEWMA`, `window` | 기본 EWMA 표시. 토글로 Rolling 전환 (Q1) |
| `LoadTrendChart` | `data[]`, `metric: 'monotony'|'strain'|'srpe'` | 7/28일 추세 |
| `HRVTrendChart` | `data[]`, `baseline`, `swc` | T1-T2만. baseline ± SWC 밴드 |
| `TestTrendChart` | `data[]`, `testType` | CMJ·Nordic·30m 등 종목별 추세 |
| `TierHistoryBar` | `tierHistory7d[]` | 7일 Tier 분포 (T1-T4 색상 바) |

### 2.5 선수 입력 (athlete-side)

| 컴포넌트 | Props | 비고 |
|---|---|---|
| `RPESlider` | `value`, `onChange` | 1-10, CR-10. 큰 터치 타겟 (44px min) |
| `SessionTypePicker` | `value`, `onChange` | field/gym/match/rehab/technical/recovery. 아이콘 탭 형태 |
| `DurationStepper` | `value`, `onChange`, `step` | 분 단위 +/- 스테퍼. 기본 step=5 |
| `WellnessPicker` | `fields: WellnessField[]`, `values`, `onChange` | 1-5 별 or 수평 슬라이더. T3/T4용 |
| `InjuryAreaInput` | `value`, `onChange` | 드롭다운 (부위 프리셋) + 자유텍스트 |
| `QuickWellnessPicker` | `onChange` | WellnessPicker 2문항 축약판 (M6 fallback) |
| `OfflineQueueIndicator` | `queueCount` | 오프라인 저장 대기 건수 표시 |

### 2.6 CSV / 업로드

| 컴포넌트 | Props | 비고 |
|---|---|---|
| `CSVDropzone` | `accept`, `onFile`, `autoDetecting` | 드래그&드롭 + 파일 선택 |
| `CSVMappingPreview` | `columns[]`, `mappings`, `sampleRows[]` | 컬럼 헤더 매핑 미리보기 테이블 |
| `CSVUploadDrawer` | `open`, `onClose`, `playerId?` | 전체 업로드 플로우 (Dropzone → Preview → 저장) |

### 2.7 WHOOP 연동

| 컴포넌트 | Props | 비고 |
|---|---|---|
| `WHOOPConnectFlow` | `playerId`, `inviteLink`, `step` | 3-step Dialog (초대 링크 복사 → OAuth 대기 → 연결 완료) |
| `WHOOPStatusBadge` | `connected: boolean`, `lastSync?` | 연결 상태 + 마지막 싱크 시간 |

### 2.8 캘린더

| 컴포넌트 | Props | 비고 |
|---|---|---|
| `ScheduleCalendar` | `events[]`, `onAddEvent`, `onMoveEvent`, `view: 'month'|'week'` | 이벤트 타입 5종 색상. D-day 플래그 자동 |
| `EventTypeTag` | `type: 'match'|'training'|'test'|'rest'|'injury'` | 색상 태그 |
| `ScheduleEventModal` | `event?`, `mode` | 이벤트 생성/수정 (type + 날짜 + 메모) |

---

## 3. Per-Screen Wireframes

### Screen 1 — Coach Home (선수 리스트)

```
┌─────────────────────────────────────────────────────────────┐
│  Strive Athlete Monitor         [설정]  [CSV 업로드]        │
├─────────────────────────────────────────────────────────────┤
│  선수 20명  ·  오늘 2026.11.16 (월)         [+ 선수 추가]  │
├─────────────────────────────────────────────────────────────┤
│  ┌────────────────────────────────────────────────────────┐  │
│  │ 김민준          [T2] ● medium    상태: 🟡 주의        │  │
│  │ ACWR 1.38  Monotony 1.8  |  ⚠ caution  ⚠ hrv_low    │  │
│  │ 포지션: ST · 팀: 대전하나 U18        [상세보기] [편집]│  │
│  └────────────────────────────────────────────────────────┘  │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ 이지훈          [T1] ● high      상태: 🟢 양호        │  │
│  │ ACWR 1.12  Monotony 1.4  |  ✓ sweet_spot              │  │
│  │ 포지션: CB · 팀: 대전하나 U18        [상세보기] [편집]│  │
│  └────────────────────────────────────────────────────────┘  │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ 박성현          [T4] ● advisory  상태: 🔴 위험        │  │
│  │ ACWR 1.62  Monotony 2.3  |  ⛔ danger  ⛔ monotony   │  │
│  │  ⚕ 의료진 상담 권고                  [상세보기] [편집]│  │
│  └────────────────────────────────────────────────────────┘  │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ 정태양          [T0] ○ -         상태: ⚪ 데이터 없음 │  │
│  │ 7일 연속 미입력                   [입력 요청 보내기]  │  │
│  └────────────────────────────────────────────────────────┘  │
│  ...                                                          │
└─────────────────────────────────────────────────────────────┘

범례: 상태 색상 — 🟢 양호(sweet spot) / 🟡 주의(caution) / 🔴 위험(danger) / ⚪ 데이터 없음
```

**상태 색상 결정 로직**: ACWR 구간(§6.1) + 활성 플래그 수 조합. danger 1개 이상이면 무조건 🔴.

---

### Screen 2 — 선수 상세 (4 Tabs)

#### Tab 1: Daily

```
┌─────────────────────────────────────────────────────────────┐
│ ← 김민준   [T2] ● medium   2026.11.16 (월)                 │
│ [Daily] [Schedule] [Profile] [History]                       │
├─────────────────────────────────────────────────────────────┤
│ ┌── 오늘 처방 ────────────────────────────────────────────┐ │
│ │  🟡 Caution — 기술 훈련 중심                 [T2]●med  │ │
│ │  볼륨 -15%  강도 moderate  회피: high_hsr             │ │
│ │  근거: ACWR 1.38 + HRV 편차 −4ms (SWC 경계)          │ │
│ │  주기화: TP Morphocycle 월요일 → 전술·기술 세션        │ │
│ │                                                         │ │
│ │  [✓ 수용]  [✏ 수정]  [✕ 기각]                        │ │
│ └─────────────────────────────────────────────────────────┘ │
│                                                               │
│ ┌── 부하 지표 ────────────────────────────────────────────┐ │
│ │  ACWR (EWMA)  1.38  [T2]●med    [Toggle: Rolling 1.41]│ │
│ │  Monotony     1.8   [T2]●med                           │ │
│ │  Strain       892   [T2]●med                           │ │
│ │  WHOOP Recovery 61% ●med  Sleep 74%  HRV 72ms         │ │
│ │  Cross-check: sRPE-ACWR 1.33 vs WHOOP-ACWR 1.38 (4%) │ │
│ └─────────────────────────────────────────────────────────┘ │
│                                                               │
│ ┌── ACWR 추세 (28일) ────────────────────────────────────┐ │
│ │  [ACWRChart — EWMA선 + 0.8/1.3/1.5 임계선]            │ │
│ └─────────────────────────────────────────────────────────┘ │
│                                                               │
│ ┌── HRV 추세 ────────────────────────────────────────────┐  │
│ │  [HRVTrendChart — baseline ± SWC 밴드]                 │  │
│ └─────────────────────────────────────────────────────────┘ │
│                                                               │
│ ┌── 활성 플래그 ──────────────────────────────────────────┐ │
│ │  ⚠ caution (ACWR)  ⚠ hrv_low (3일째)                 │ │
│ └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

ASSUMPTION: 처방 카드 confidence <= low이면 반투명 "참고용" 오버레이 위에 표시.

#### Tab 2: Schedule

```
┌─────────────────────────────────────────────────────────────┐
│ ← 김민준   [Schedule]              [+ 이벤트 추가]          │
├─────────────────────────────────────────────────────────────┤
│  < 2026년 11월 >                               [월 뷰|주 뷰]│
│  일   월   화   수   목   금   토               │
│       1    2    3    4    5    6                │
│       훈련 훈련 테스트 훈련 경기  휴식          │
│       7    8    9   10   11   12   13           │
│            훈련 훈련  훈련 경기  -   -          │
│       ...                                       │
│                                                 │
│  [경기: 보라] [훈련: 파랑] [테스트: 주황]      │
│  [휴식: 초록] [부상: 빨강]                      │
│                                                 │
│  D-day 알림:                                    │
│  · 11/19 (목) 경기 D-2 → 11/18 저부하 자동 권고│
│  · 11/22 (일) VALD 테스트 D-7                  │
└─────────────────────────────────────────────────────────────┘
```

#### Tab 3: Profile (테스트 추세)

```
┌─────────────────────────────────────────────────────────────┐
│ ← 김민준   [Profile]                                        │
├─────────────────────────────────────────────────────────────┤
│ 체성분 (인바디)  최근: 2026-11-01                           │
│  체중 72.3kg  체지방률 11.2%  골격근량 36.1kg              │
│                                                             │
│ ┌── CMJ 추세 ────────────────────────────────────────────┐ │
│ │  [TestTrendChart]  최근: 38.4cm  z-score +0.8          │ │
│ └─────────────────────────────────────────────────────────┘ │
│ ┌── Nordic (L/R) ─────────────────────────────────────────┐ │
│ │  좌 312N / 우 298N   불균형 4.5% — ✓ 정상              │ │
│ │  [TestTrendChart]                                       │ │
│ └─────────────────────────────────────────────────────────┘ │
│ ┌── 30m 스프린트 ─────────────────────────────────────────┐ │
│ │  최고속도 29.1km/h  전체 4.21s                          │ │
│ │  [TestTrendChart - 스플릿·누적]                         │ │
│ └─────────────────────────────────────────────────────────┘ │
│ 월간 체력 Base 지수 (z-score 가중합): +0.6  [참고용]        │
│ [CSV 업로드] [수동 테스트 입력]                             │
└─────────────────────────────────────────────────────────────┘
```

#### Tab 4: History

```
┌─────────────────────────────────────────────────────────────┐
│ ← 김민준   [History]                                        │
├─────────────────────────────────────────────────────────────┤
│ Tier 히스토리 (최근 7일)                                     │
│  11/10 T2  11/11 T2  11/12 T3  11/13 T2                   │
│  11/14 T2  11/15 T2  11/16 T2                              │
│  [TierHistoryBar — 색상 막대]                               │
│  → 11/12: T3 강등 (WHOOP 싱크 실패)                        │
│                                                             │
│ tier_cap: 자동(cap 없음)  주기화 모델: TP  [편집]          │
│                                                             │
│ 처방 Override 로그                                           │
│  ┌────────────────────────────────────────────────────────┐ │
│  │ 2026-11-14  수정 → "팀 훈련 없음, 체육관만"            │ │
│  │ 2026-11-10  수용                                        │ │
│  │ 2026-11-07  기각 → "경기 준비로 전일 휴식"             │ │
│  └────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

---

### Screen 3 — 선수 생성/편집 모달

```
┌──────────────────────────────────────────┐
│  선수 추가                          [X]  │
├──────────────────────────────────────────┤
│  이름 *          [__________________]    │
│  생년월일 *      [YYYY-MM-DD]            │
│  종목 *          [축구 ▼]               │
│  소속팀          [__________________]    │
│  포지션          [__________________]    │
│                                          │
│  데이터 수집 설정                        │
│  Tier cap *      [자동(cap 없음) ▼]     │
│    → 자동 / T1 / T2 / T3 / T4          │
│  주기화 모델 *   [Tactical Period. ▼]   │
│    → TP / FP / Concurrent / Micro / None│
│                                          │
│  고급 설정                               │
│  스프린트 보정   [ ] %피크속도 보정 활성 │
│    (기본: 19.8km/h 고정)                 │
│                                          │
│  WHOOP 연동      [초대 링크 발송]        │
│                                          │
│           [취소]        [저장]           │
└──────────────────────────────────────────┘
```

**Q12 적용**: tier_cap 변경 시 날짜+이전값 로그 자동 저장.
**Q5 적용**: 주기화 모델 필수 필드, 기본값 TP.

---

### Screen 4 — CSV 업로드 Drawer

```
┌─── CSV 업로드 ──────────────────────────────────────────┐
│                                              [X 닫기]    │
│ Step 1 / 3  —  파일 선택                               │
│ ┌──────────────────────────────────────────────────────┐ │
│ │                                                      │ │
│ │   📂  파일을 여기 드래그하거나 클릭하여 선택         │ │
│ │   지원: GPS(.csv), VALD(.csv), 30m(.csv), 인바디    │ │
│ │                                                      │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                           │
│ [파일 선택 후 — Step 2]                                  │
│ 타입 자동 감지: GPS 세션 데이터 (한글 헤더)  ✓ 확인     │
│ 대상 선수:    [김민준 ▼]  (복수 선수 선택 가능)         │
│                                                           │
│ 컬럼 매핑 미리보기 (CSVMappingPreview)                   │
│  CSV 헤더          →  시스템 필드                        │
│  "뛴 거리"         →  total_distance_m      ✓ 자동      │
│  "HSR 거리"        →  hsr_distance_m        ✓ 자동      │
│  "Sprint 거리"     →  sprint_distance_m     ✓ 자동      │
│  "ACD Load"        →  acd_load              ✓ 자동      │
│  "알 수 없는 컬럼" →  [unmapped — 보존]    ⚠ 미매핑    │
│                                                           │
│ 샘플 행 (상위 3행):                                      │
│  뛴 거리  HSR 거리  Sprint 거리  ACD Load               │
│  8420     1240       320          124.3                  │
│  ...                                                      │
│                                                           │
│            [이전]        [저장 (3행 → 1선수)]            │
└──────────────────────────────────────────────────────────┘
```

**타입 자동 감지 로직 (UI 힌트)**: 헤더에 "뛴 거리" 포함 → GPS, "점프높이" 포함 → CMJ, "Max Force" + "RFD" → Nordic, "Sprint" + "Split" → 30m 등.
ASSUMPTION: 감지 로직은 백엔드 `/csv_upload` API에서 처리, 프론트는 결과만 표시.

---

### Screen 5 — WHOOP 연동 플로우

```
[Step 1: 초대 링크]
┌─────────────────────────────────────────┐
│  WHOOP 연동 — 김민준           [X]      │
│  ─────────────────────────────────      │
│  ① 선수에게 아래 링크를 공유하세요.    │
│                                         │
│  https://strive.app/whoop/connect/xxx   │
│  [링크 복사]  [카카오톡 공유]          │
│                                         │
│  선수가 링크를 클릭하면 WHOOP 앱에서   │
│  권한을 허용해야 합니다.               │
│                                         │
│  상태: ⏳ 연결 대기 중...              │
│                   [다음: 연결 확인 →]  │
└─────────────────────────────────────────┘

[Step 2: OAuth 대기 (폴링)]
┌─────────────────────────────────────────┐
│  WHOOP 연동 — 김민준           [X]      │
│  ─────────────────────────────────      │
│  선수가 WHOOP 앱에서 권한을 허용하면   │
│  자동으로 연결됩니다.                  │
│                                         │
│  [   ◎ 연결 대기 중 (45초 경과)   ]   │
│                                         │
│  문제가 있나요? [링크 재발송] [취소]   │
└─────────────────────────────────────────┘

[Step 3: 연결 완료]
┌─────────────────────────────────────────┐
│  WHOOP 연동 — 김민준           [X]      │
│  ─────────────────────────────────      │
│  ✓ WHOOP 연결 완료!                    │
│                                         │
│  다음 자동 싱크: 오늘 09:00 (KST)      │
│  지금 싱크:  [지금 싱크 실행]          │
│                                         │
│  Tier 예상 승격: T3 → T2              │
│  confidence 예상: low → medium         │
│                   [완료]               │
└─────────────────────────────────────────┘
```

---

### Screen 6 — 설정

```
┌─────────────────────────────────────────────────────────────┐
│  설정                                                        │
├─────────────────────────────────────────────────────────────┤
│  플래그 임계값 (Q7 / Q9)                                    │
│  ┌────────────────────────────────────────────────────────┐ │
│  │ HRV 플래그 지속일       [3] 일  (1-7일 슬라이더)      │ │
│  │ Sleep 플래그 지속일     [2] 일  (1-7일)               │ │
│  │ Wellness 플래그 지속일  [3] 일  (1-7일)               │ │
│  │ Nordic L/R 불균형 임계  [10] %  (5-20% 슬라이더)      │ │
│  └────────────────────────────────────────────────────────┘ │
│                                                             │
│  WHOOP 싱크 설정                                             │
│  ┌────────────────────────────────────────────────────────┐ │
│  │ 자동 싱크 시각  [09:00] (한국시간)                     │ │
│  │ 선수별 연동 현황                                        │ │
│  │  김민준  ✓ 연결됨  마지막 싱크 오늘 09:01             │ │
│  │  이지훈  ✓ 연결됨  마지막 싱크 오늘 09:01             │ │
│  │  박성현  ✕ 미연결  [초대 링크 발송]                   │ │
│  │  [전체 지금 싱크]                                      │ │
│  └────────────────────────────────────────────────────────┘ │
│                                                             │
│  데이터 관리                                                │
│  [선수 데이터 JSON 내보내기]  [원시 CSV 보관함]            │
└─────────────────────────────────────────────────────────────┘
```

---

### Screen 7 — 선수 측 모바일 뷰

#### 7a. 선수 홈

```
┌─────────────────────────────┐
│  안녕하세요, 김민준님       │
│  2026.11.16 (월)            │
├─────────────────────────────┤
│ ┌─────────────────────────┐ │
│ │  오늘 코치 처방          │ │
│ │  🟡 기술 훈련 중심       │ │
│ │  볼륨 -15%, 강도 moderate│ │
│ │  전력 질주 삼가세요      │ │
│ │  [T2] ● medium          │ │
│ │                         │ │
│ │  코치 메모: "오늘 팀 훈 │ │
│ │  련 후 개인 피지컬 10분" │ │
│ └─────────────────────────┘ │
│                             │
│ ┌─── 오늘 컨디션 입력 ───┐ │
│ │  아직 미입력             │ │
│ │  [컨디션 입력하기 →]    │ │
│ └─────────────────────────┘ │
│                             │
│ ┌─── 다가오는 일정 ──────┐ │
│ │  D-3  11/19 경기         │ │
│ │  D-6  11/22 VALD 테스트  │ │
│ └─────────────────────────┘ │
│                             │
│ [홈] [캘린더] [내 테스트]  │
└─────────────────────────────┘
```

**T3/T4 선수 홈 추가 요소**:
```
┌─────────────────────────────┐
│ ⬆ WHOOP 연결 시             │
│   confidence 2단계 승격     │
│   [지금 연결하기]           │
└─────────────────────────────┘
```

#### 7b. 컨디션 입력 화면 (Daily Input)

```
┌─────────────────────────────┐
│ ← 오늘 컨디션 입력          │
│  2026.11.16                 │
├─────────────────────────────┤
│                             │
│ 오늘 훈련 종류              │
│ ┌──┐ ┌──┐ ┌──┐ ┌──┐ ┌──┐ │
│ │필│ │짐│ │경│ │재│ │회│ │
│ │드│ │  │ │기│ │활│ │복│ │
│ └──┘ └──┘ └──┘ └──┘ └──┘ │
│  (SessionTypePicker)        │
│                             │
│ 훈련 시간                   │
│  [-]  90 분  [+]           │
│  (DurationStepper)          │
│                             │
│ 오늘 힘든 정도 (RPE)        │
│  1 ──────●────── 10        │
│            7               │
│  (RPESlider)                │
│                             │
│ [T3 추가 항목: Wellness]    │
│ 수면시간 ★★★☆☆  7h       │
│ 기분     ★★★★☆           │
│ 근육통   ★★★☆☆           │
│ 스트레스 ★★☆☆☆           │
│                             │
│ 통증/부상 부위              │
│  [부위 선택 ▼] [직접 입력] │
│                             │
│      [저장하기]             │
│                             │
│ ⚡ 오프라인 모드 — 복원 대기│
└─────────────────────────────┘
```

---

## 4. Input UX Budget Audit

### 4.1 T2 선수 — 하루 입력 시간 측정 (목표 ≤ 20초)

| 단계 | 액션 | 추정 시간 | 비고 |
|---|---|---|---|
| 앱 열기 → 홈 | PWA 아이콘 탭 → 로드 | 3초 | 캐시 로드 가정 |
| "컨디션 입력하기" 탭 | 버튼 1회 탭 | 1초 | |
| SessionTypePicker | 세션 타입 아이콘 1탭 | 2초 | 6종 아이콘 중 선택 |
| DurationStepper | +/- 1-2회 (기본 90분에서 조정) | 3초 | 기본값 맞으면 0초 |
| RPESlider | 슬라이더 드래그 1회 | 3초 | |
| "저장하기" 탭 | 1탭 | 1초 | |
| **합계** | | **≈ 13초** | WHOOP 자동 → wellness 불필요 |

**결론**: T2 선수는 wellness 입력 없음(WHOOP 자동) → **13초로 ≤ 20초 달성 가능**.

---

### 4.2 T3 선수 — 하루 입력 시간 측정 (목표 ≤ 60초)

| 단계 | 액션 | 추정 시간 | 비고 |
|---|---|---|---|
| 앱 열기 → 홈 | PWA 아이콘 탭 → 로드 | 3초 | |
| "컨디션 입력하기" 탭 | 버튼 탭 | 1초 | |
| SessionTypePicker | 아이콘 1탭 | 2초 | |
| DurationStepper | +/- 조작 | 3초 | |
| RPESlider | 드래그 | 3초 | |
| Wellness 4문항 (각 별점 1탭) | 4회 탭 | 8초 | 1-5 별점 UI |
| 통증 부위 (없을 경우 스킵) | 선택 없음 | 0초 | |
| "저장하기" 탭 | 1탭 | 1초 | |
| **합계** | | **≈ 21초** | wellness 포함에도 여유 있음 |

**통증 부위 입력 시 추가 시간**: 드롭다운 선택 ~3초 → 합계 24초. 여전히 ≤ 60초.

**결론**: T3 선수 **≈ 21-24초로 ≤ 60초 달성 가능**. PRD §4 목표(≤ 60초) 대비 충분한 여유.

---

### 4.3 T4 선수 — 하루 입력 시간 측정 (목표 ≤ 15초)

| 단계 | 액션 | 추정 시간 |
|---|---|---|
| 앱 열기 | 3초 | |
| 컨디션 입력 탭 | 1초 | |
| SessionTypePicker | 2초 | |
| DurationStepper | 3초 | |
| RPESlider | 3초 | |
| 저장 | 1초 | |
| **합계** | **≈ 13초** | wellness 없음 |

**결론**: T4 **≈ 13초 ≤ 15초 달성 가능**.

---

### 4.4 M6 Fallback — Wellness 2문항 축약

PRD §9 R1: 70% compliance 미달 시 wellness 4문항 → 2문항 축약.

| 현행 (4문항) | M6 Fallback (2문항) |
|---|---|
| 수면시간 | 수면시간 (유지) |
| 기분 (1-5) | 기분 (1-5) (유지) |
| 근육통 (1-5) | 제거 |
| 스트레스 (1-5) | 제거 |

M6 적용 시 T3 입력 시간: 21초 → **≈ 15초**. 더욱 여유.

**`QuickWellnessPicker` 컴포넌트**를 미리 구현해두고, 설정에서 토글로 전환 가능하게 설계.

---

## 5. Tier-aware Behavior Matrix

### 5.1 Coach Home (선수 리스트)

| Tier | AthleteRow 표시 항목 |
|---|---|
| T1 | ACWR(EWMA/Rolling), Monotony, Strain, HRV, Recovery, GPS 지표 요약 |
| T2 | ACWR(WHOOP Strain), Monotony, HRV, Recovery, Sleep, Cross-check |
| T3 | ACWR(sRPE), Monotony, Wellness 점수, 테스트 base 참조 |
| T4 | ACWR(sRPE), Monotony, Strain — "advisory_only" 라벨 |
| T0 | "데이터 없음" 상태, [입력 요청 보내기] 버튼 |

### 5.2 선수 상세 — Daily Tab

| Tier | PrescriptionCard | 처방 어투 | 추가 UI |
|---|---|---|---|
| T1 | confidence: high, 오버레이 없음 | "오늘 회복 세션" (단정형) | GPS dual ACWR 표시 |
| T2 | confidence: medium, 오버레이 없음 | "오늘 기술 훈련 권고" (단정형 + badge) | WHOOP 지표 패널 |
| T3 | confidence: low, `AdvisoryOverlay` 표시 | "기술 훈련을 권고합니다" (권고 어투) | "GPS/WHOOP 추가 시 정확도 상승" 힌트 |
| T4 | confidence: advisory_only, `AdvisoryOverlay` 강조 | "참고용 — 데이터 더 필요" | 상단 큰 disclaimer 배너 |

### 5.3 선수 측 홈

| Tier | 처방 카드 | 추가 요소 |
|---|---|---|
| T1 | 단정형 처방 표시 | 없음 |
| T2 | 단정형 + medium badge | 없음 |
| T3 | "참고용" 오버레이 | TierUpgradeCTA ("WHOOP 연결 시 2단계 승격") |
| T4 | "참고용" 오버레이 강조 | TierUpgradeCTA + "데이터를 더 모으는 중입니다" |

### 5.4 컨디션 입력 화면

| Tier | 표시 필드 |
|---|---|
| T1 | SessionTypePicker + DurationStepper + RPESlider |
| T2 | 동일 (WHOOP 자동 → wellness 불필요) |
| T3 | T2 필드 + WellnessPicker(4문항) + InjuryAreaInput |
| T4 | SessionTypePicker + DurationStepper + RPESlider (최소) |

### 5.5 프로필 — 테스트 추세

| Tier | TestTrendChart 표시 | 비고 |
|---|---|---|
| T1 | 전체 (CMJ, Nordic, 30m, IMTP, Forceframe, FMS, 인바디) | |
| T2 | 동일 | |
| T3 | 전체 (테스트 있으면) | 테스트가 T3 → T4 승격 조건 |
| T4 | 없음 (테스트 미실시) | "테스트 추가 시 T3 승격" 안내 |

---

## 6. State Management

### 6.1 서버 상태 — TanStack Query

| Query Key | 대상 | 갱신 전략 |
|---|---|---|
| `['athletes']` | 선수 목록 (홈) | staleTime 60s, 홈 진입 시 refetch |
| `['daily-summary', playerId, date]` | 오늘 처방·ACWR·플래그 | staleTime 300s, 수동 "지금 싱크" 시 invalidate |
| `['athlete', playerId]` | 선수 프로필 | staleTime 10분 |
| `['schedule', playerId, month]` | 월별 일정 | staleTime 60s |
| `['tests', playerId]` | 테스트 결과 목록 | staleTime 10분 |
| `['settings']` | 임계값·설정 | staleTime 5분 |

**Optimistic Update 적용 대상**: 처방 override(수용/수정/기각) → 즉시 UI 반영 후 서버 확인.

### 6.2 클라이언트 상태 — Zustand

```
store/
├── uiStore.ts        — 모달 open/close, 활성 탭, Drawer 상태
├── offlineQueue.ts   — 오프라인 입력 큐 (IndexedDB 연동)
└── settingsStore.ts  — 임계값 로컬 캐시 (서버 동기화 전 임시)
```

### 6.3 폼 상태 — React Hook Form

선수 생성/편집 모달, 컨디션 입력 폼, 이벤트 생성 모달에 적용.
Zod 스키마로 클라이언트 사이드 검증.

### 6.4 오프라인 큐 (PWA)

```
오프라인 큐 플로우:
  선수 입력 폼 제출
    → navigator.onLine 체크
    → 오프라인: IndexedDB에 { player_id, date, payload, submission_id } 저장
              OfflineQueueIndicator에 카운트 표시
    → 온라인 복원: Service Worker background sync
              서버 idempotent POST (player_id + date + submission_id)
              성공 시 IndexedDB 항목 삭제
```

ASSUMPTION: Next.js PWA 설정은 `next-pwa` 또는 `@ducanh2912/next-pwa` 사용.

---

## 7. Tech Stack Recommendation

### 7.1 선택: Next.js 15 App Router + Vercel

| 항목 | 선택 | 근거 |
|---|---|---|
| 프레임워크 | **Next.js 15 App Router** | Vercel 호스팅 최적화, Server Components로 초기 로드 성능, PRD §6.5 NFR 충족 |
| 스타일 | **Tailwind CSS v4** | 디자인 토큰 CSS 변수 연동, 빠른 반응형 |
| 컴포넌트 | **shadcn/ui** | Radix UI 기반 접근성(WCAG 2.1) 보장, 커스터마이징 용이 |
| 차트 | **Recharts** | React 네이티브, 커스텀 레이어 추가 용이 (Tier/confidence 오버레이) |
| 서버 상태 | **TanStack Query v5** | 캐싱·무효화·Optimistic update 패턴 완성도 |
| 클라이언트 상태 | **Zustand** | 간단한 전역 상태 (오프라인 큐, UI 상태) |
| 폼 | **React Hook Form + Zod** | 성능, 타입 안전성 |
| PWA / 오프라인 | **@ducanh2912/next-pwa** | Service Worker + IndexedDB 통합 |
| 타입 | **TypeScript strict mode** | 전체 커버리지 |
| 패키지 관리 | **pnpm** | 빠른 install, monorepo 대비 |

### 7.2 bkend.ai 연동

- API 클라이언트: `lib/api/client.ts` — fetch wrapper (PRD §6.5 성능 목표 충족을 위해 connection keep-alive)
- 환경 변수: `NEXT_PUBLIC_API_URL` — Vercel 환경 변수로 관리
- bkend.ai BaaS 인증 토큰: `Authorization: Bearer` → 코치용 JWT, 선수용 URL 토큰 분리

### 7.3 디렉터리 구조

```
frontend/
├── app/
│   ├── (coach)/
│   │   ├── layout.tsx          — 코치 사이드바·헤더 레이아웃
│   │   ├── page.tsx            — Coach Home (선수 리스트)
│   │   ├── athletes/[id]/      — 선수 상세 (tabs)
│   │   └── settings/           — 설정
│   ├── (player)/p/[playerId]/
│   │   ├── layout.tsx
│   │   ├── page.tsx            — 선수 홈
│   │   ├── calendar/           — 선수 캘린더
│   │   └── tests/              — 내 테스트
│   └── layout.tsx
├── components/
│   ├── ui/                     — shadcn/ui primitives
│   ├── tier/                   — TierBadge, ConfidenceDot, AdvisoryOverlay
│   ├── prescription/           — PrescriptionCard, FlagChip, FlagBanner
│   ├── charts/                 — ACWRChart, HRVTrendChart, TestTrendChart
│   ├── input/                  — RPESlider, SessionTypePicker, WellnessPicker
│   ├── csv/                    — CSVDropzone, CSVMappingPreview, CSVUploadDrawer
│   ├── whoop/                  — WHOOPConnectFlow, WHOOPStatusBadge
│   ├── schedule/               — ScheduleCalendar, EventTypeTag
│   └── athlete/                — AthleteRow, AthleteCreateEditModal
├── hooks/
│   ├── useAthletes.ts
│   ├── useDailySummary.ts
│   ├── usePrescription.ts
│   ├── useOfflineQueue.ts
│   └── useCSVUpload.ts
├── lib/
│   ├── api/client.ts
│   └── utils.ts
├── store/
│   ├── uiStore.ts
│   └── offlineQueue.ts
├── types/
│   ├── athlete.ts
│   ├── dailySummary.ts         — §7.2 출력 스키마 타입
│   └── prescription.ts
└── public/
    └── manifest.json           — PWA 매니페스트
```

---

## 8. Design System

### 8.1 Color Tokens (CSS Variables)

```css
:root {
  /* Brand */
  --color-brand-primary:   #2563EB;   /* Blue 600 — 주 액션 */
  --color-brand-secondary: #1E40AF;   /* Blue 800 — hover */

  /* Status — ACWR */
  --color-status-good:     #16A34A;   /* Green 600 — sweet spot */
  --color-status-caution:  #CA8A04;   /* Yellow 600 — caution */
  --color-status-danger:   #DC2626;   /* Red 600 — danger */
  --color-status-empty:    #6B7280;   /* Gray 500 — T0 */

  /* Tier 배지 — 색맹 안전 (Okabe-Ito 팔레트 기반) */
  --color-tier-t1:         #0072B2;   /* 파랑 — T1 Full */
  --color-tier-t2:         #009E73;   /* 청록 — T2 Wearable */
  --color-tier-t3:         #E69F00;   /* 주황 — T3 Self-report */
  --color-tier-t4:         #CC79A7;   /* 분홍-보라 — T4 Minimal */
  --color-tier-t0:         #999999;   /* 회색 — T0 없음 */

  /* Confidence Dot */
  --color-conf-high:       #16A34A;   /* 초록 */
  --color-conf-medium:     #CA8A04;   /* 노랑 */
  --color-conf-low:        #EA580C;   /* 주황 */
  --color-conf-advisory:   #9CA3AF;   /* 회색 */

  /* 이벤트 타입 (캘린더) */
  --color-event-match:     #7C3AED;   /* 보라 — 경기 */
  --color-event-training:  #2563EB;   /* 파랑 — 훈련 */
  --color-event-test:      #EA580C;   /* 주황 — 테스트 */
  --color-event-rest:      #16A34A;   /* 초록 — 휴식 */
  --color-event-injury:    #DC2626;   /* 빨강 — 부상 */

  /* Surface / Background */
  --color-bg-base:         #F9FAFB;
  --color-bg-card:         #FFFFFF;
  --color-bg-advisory:     rgba(156, 163, 175, 0.15); /* advisory 오버레이 */
}
```

### 8.2 Typography

| 역할 | 폰트 | 크기 | 굵기 |
|---|---|---|---|
| Heading (페이지 제목) | Pretendard | 20px / 1.25rem | 700 |
| Subheading (섹션) | Pretendard | 16px | 600 |
| Body | Pretendard | 14px | 400 |
| Caption / 배지 | Pretendard | 11-12px | 500 |
| 기술 용어 (ACWR, CMJ 등) | 영문 그대로 | 동일 | 동일 |
| 모노스페이스 (수치) | JetBrains Mono / `font-mono` | 14px | 400 |

ASSUMPTION: Pretendard를 Google Fonts 또는 CDN에서 로드. 한국어 최적화 폰트.

### 8.3 Spacing Tokens

| 토큰 | 값 | 사용처 |
|---|---|---|
| `--space-1` | 4px | 아이콘 내부 패딩 |
| `--space-2` | 8px | chip 내부 |
| `--space-3` | 12px | 카드 내 섹션 간 |
| `--space-4` | 16px | 카드 패딩 |
| `--space-6` | 24px | 섹션 간 여백 |
| `--space-8` | 32px | 페이지 여백 (desktop) |

### 8.4 Tier 배지 색상 — 색맹 안전성 검토

Okabe-Ito 팔레트 기반 선택. 색맹 시뮬레이션(Deuteranopia / Protanopia / Tritanopia) 모두에서 구분 가능.

| Tier | 색상 | Deuteranopia 대체 인식 | 추가 구분 보조 |
|---|---|---|---|
| T1 | #0072B2 (파랑) | 짙은 파랑 | 텍스트 "T1" 항상 표시 |
| T2 | #009E73 (청록) | 청록/밝은 색 | 텍스트 "T2" |
| T3 | #E69F00 (주황) | 황색 | 텍스트 "T3" |
| T4 | #CC79A7 (분홍보라) | 분홍 | 텍스트 "T4" |
| T0 | #999999 (회색) | 회색 | 텍스트 "T0" |

**원칙**: 색상만으로 정보를 전달하지 않음. 항상 텍스트 레이블 병기. (WCAG 1.4.1)

### 8.5 접근성 기준

- 색상 대비: WCAG 2.1 AA 준수 (텍스트 4.5:1, 큰 텍스트 3:1)
- 터치 타겟: 최소 44×44px (iOS HIG / Material 기준)
- RPESlider: `role="slider"`, `aria-valuemin/max/now` 속성
- 모달: `role="dialog"`, `aria-modal`, 포커스 트랩
- 색맹 대응: Okabe-Ito 팔레트 + 텍스트 레이블 병기

---

## 9. Open Questions — 타 트랙에 전달

| # | 대상 | 질문 | 필요 이유 |
|---|---|---|---|
| **FQ-1** | `bkend-expert` | WHOOP OAuth 콜백 URL 구조 — `/whoop/oauth/callback`이 bkend.ai 인증과 충돌하지 않는지 확인 필요. 선수 측 URL 토큰 (URL 파라미터 기반 인증) 형식 정의 요청. | WHOOP 연동 플로우 Step 1 초대 링크 생성에 필요 |
| **FQ-2** | `bkend-expert` | WHOOP 싱크 실패 시 프론트 알림 방법 — WebSocket push vs 폴링 중 무엇이 가능한지 확인. MVP에서는 폴링(60s)으로 가정하겠음. | WHOOPStatusBadge 실시간 반영 |
| **FQ-3** | `bkend-expert` | CSV 타입 자동 감지 로직이 백엔드에서 처리되는지, 아니면 프론트에서 헤더 파싱을 해야 하는지. | CSVUploadDrawer Step 1→2 전환 UX에 영향 |
| **FQ-4** | `bkend-expert` | `daily_summary` 계산 — on-demand 조회(GET 호출 시 계산) vs 사전 캐시 중 어느 모델인지. PRD §6.5 "≤ 500ms" 충족 가능 여부. | Daily Tab 로딩 스피너 처리 전략에 영향 |
| **FQ-5** | `sports-science-advisor` | PrescriptionCard에 표시할 `rationale` 문자열 길이 가이드라인 — 한 줄 요약 vs 2-3문장 중 어느 쪽을 처방 출력에서 기본으로 줄 것인지. | 카드 레이아웃 고정 높이 설정에 영향 |
| **FQ-6** | `qa-strategist` | 선수 입력 시간 측정 (M6) — Playwright로 RPESlider 드래그 시간을 어떻게 측정할지. 프론트에서 `form_open_ts` / `submit_ts` 로그를 심어두면 활용 가능한지 확인 요청. | M6 메트릭 측정 |
| **FQ-7** | PM | 선수 측 인증 방식 — URL 파라미터 토큰 (만료 없음 or 만료 있음). 보안과 선수 편의성 트레이드오프. 현재 ASSUMPTION: 토큰 만료 없음(코치가 재발급). | 선수 뷰 라우팅 구조에 영향 |

---

## 요약 (200단어)

### (a) 핵심 UX 결정

Next.js 15 App Router를 채택해 코치 뷰(데스크탑 우선)와 선수 뷰(모바일 우선)를 단일 앱으로 운영한다. 모든 수치 옆에 `TierBadge + ConfidenceDot`을 항상 병기해 데이터 신뢰도를 명확히 전달한다. confidence <= low인 처방 카드에는 `AdvisoryOverlay`(반투명 "참고용" 레이어)를 적용해 법적 책임 범위를 UI로 선언한다. T3/T4 선수 화면에는 `TierUpgradeCTA`("WHOOP 연결 시 2단계 승격")를 상시 노출해 Tier 승격을 유도한다. 오프라인 큐는 IndexedDB + Service Worker로 구현해 네트워크 단절 시에도 선수 입력이 유실되지 않는다.

### (b) ≤30초 입력 예산 달성 여부

**달성 가능**: T2 ≈ 13초, T4 ≈ 13초, T3 ≈ 21-24초로 모든 Tier에서 목표 충족. M6 fallback(wellness 4→2문항) 적용 시 T3도 ≈ 15초로 단축되며 추가 여유가 생긴다.

### (c) 타 트랙 오픈 질문

백엔드에: WHOOP 콜백 URL 충돌 여부(FQ-1), 싱크 실패 알림 방식(FQ-2), CSV 감지 위치(FQ-3), daily_summary 계산 모델(FQ-4). 스포츠 과학에: 처방 rationale 문자열 길이 가이드라인(FQ-5). QA에: M6 측정 방법 협의(FQ-6). PM에: 선수 URL 토큰 만료 정책(FQ-7).

---

*작성: frontend-architect — 2026-11-16*
