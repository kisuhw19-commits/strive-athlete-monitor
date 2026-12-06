# Strive Athlete Monitor — QA Strategy v1.0

> **작성일**: 2026-11-16 (v1.0.1 동기화 반영)
> **대상 버전**: sports-science-advisor **v1.0.1** / PRD v1.0
> **담당**: qa-strategist
> **최우선 리스크**: R5 공식 drift — 모든 fixture 설계의 1순위 방어 대상

---

## 1. 테스트 피라미드 (Test Pyramid)

```
         ┌─────────────────────┐
         │  E2E (Playwright)   │  ~15개
         │  시나리오 10 → 15   │
         └─────────────────────┘
       ┌────────────────────────┐
       │  Integration Tests     │  ~40개
       │  Tier · 폴백 · API      │
       └────────────────────────┘
     ┌──────────────────────────────┐
     │  Unit Tests (Formula)        │  ~80개
     │  ACWR · Monotony · sRPE 등   │
     └──────────────────────────────┘
```

| 계층 | 수량 (목표) | 설명 |
|------|-----------|------|
| **Unit** | ~80개 | 공식 계산 함수 단위 검증. `formulas.yaml` fixture와 bit-for-bit 비교. CI PR마다 실행. |
| **Integration** | ~40개 | Tier 자동 판정, 폴백체인, 처방 룰 조합, API 응답 형식. 서버 실행 필요. |
| **E2E** | ~15개 | Playwright 기반 선수 입력 시간(M6) · 상세뷰 로드(≤1.5s) · 오프라인 큐 · CSV 업로드 플로우. 야간(nightly) 실행. |
| **합계** | ~135개 | — |

---

## 2. Formula YAML Fixture 설계

### 2.1 `formulas.yaml` 스키마 제안

```yaml
# formulas.yaml
# sports-science-advisor v1.0 §5 공식의 단일 진실 버전
# 변경 시: spec 버전 범프 → CI fixture 갱신 → PR 머지 순서 필수

meta:
  spec_version: "sports-science-advisor@1.0.1"
  last_updated: "2026-11-16"
  authoritative_source: "agents/sports-science-advisor.md §5"

formulas:
  - id: string               # 고유 식별자 (kebab-case)
    name: string
    section: string          # spec 섹션 참조 (예: "§5.3")
    tier_required: [T1, T2, T3, T4]
    version: string

    inputs:
      field_name:
        value: number | string
        unit: string
        source: string       # "DAILY_GPS_DEMO.csv row 2" 등

    expected_output:
      field_name:
        value: number
        unit: string
        tolerance: number
        tolerance_type: "absolute" | "relative_pct"

    notes: string
```

### 2.2 Fixture 예시 4개 (실제 CSV 값 기반)

#### F-01: sRPE 계산 (§5.1)

```yaml
- id: srpe-basic
  name: "sRPE = RPE × duration_min"
  section: "§5.1"
  tier_required: [T1, T2, T3, T4]
  version: "1.0.0"

  inputs:
    rpe:
      value: 7
      unit: "CR-10 (0-10)"
      source: "가상 입력 — 현장 CR-10 중간 강도"
    duration_min:
      value: 75.5
      unit: "minutes"
      source: "DAILY_GPS_DEMO.csv row 2 (강몽규, 뛴 시간 75.5분)"

  expected_output:
    srpe_au:
      value: 528.5
      unit: "AU"
      tolerance: 0.01
      tolerance_type: "absolute"

  notes: |
    7 × 75.5 = 528.5 AU.
    DAILY_GPS_DEMO.csv에서 RPE="-" 필드는 선수가 미입력한 케이스 — RPE=null이면 sRPE=null 반환해야 함.
    이 fixture는 RPE가 존재하는 케이스.
```

#### F-02: WHOOP Day Strain → ACWR 입력 load 변환 (§5.3, Q13)

```yaml
- id: whoop-strain-to-load
  name: "WHOOP Day Strain → AU 변환 (T2 ACWR 입력)"
  section: "§5.3 Composite, Q13"
  tier_required: [T2]
  version: "1.0.0"

  inputs:
    day_strain:
      value: 14.7
      unit: "WHOOP 0-21 scale"
      source: "ASSUMPTION: 대표적 T2 선수 중강도 훈련일 Strain"
    duration_min:
      value: 75.5
      unit: "minutes"
      source: "DAILY_GPS_DEMO.csv row 2 세션 시간 차용"

  expected_output:
    load_au:
      value: 88.08
      unit: "AU"
      tolerance: 0.05
      tolerance_type: "absolute"

  notes: |
    공식: (day_strain / 21) × 100 × (duration_min / 60)
    = (14.7 / 21) × 100 × (75.5 / 60)
    = 0.7 × 100 × 1.25833
    = 88.083 AU → 88.08 (반올림)

  supplemental_case:
    name: "duration_min 결측 케이스"
    inputs:
      day_strain: 10.0
      duration_min: null
    expected:
      load_au: 47.62   # 60분 가정: (10/21)×100×1.0
      confidence_downgrade: 1   # 1단계 하향
```

> ASSUMPTION: `day_strain=14.7`은 실제 WHOOP CSV 미보유로 가정값. WHOOP API mock 응답으로 대체 예정.

#### F-03: Monotony / Strain 계산 (§5.3) — ✅ 단일 시계열 재작성 (D-05 해소)

```yaml
- id: monotony-7d-srpe
  name: "Monotony = 7일 평균 일일부하 / 7일 모집단 SD — 단일 지표(sRPE) 시계열"
  section: "§5.3 + §5.5 B-01/D-05"
  tier_required: [T1, T2, T3, T4]
  version: "1.0.1"

  inputs:
    daily_loads_7d:
      value: [500, 800, 300, 850, 200, 650, 100]
      unit: "AU (sRPE 단일 지표)"
      source: |
        T4 선수 가상 1주 (단일 지표 시계열 — spec §4.5.3 시계열 일관성 규칙 준수):
        월: 500 — 정규 필드 (RPE 5 × 100분)
        화: 800 — 하드 필드 (RPE 8 × 100분)
        수: 300 — 회복 세션 (RPE 3 × 100분)
        목: 850 — 경기 (RPE 8.5 × 100분)
        금: 200 — 짐 라이트 (RPE 2 × 100분)
        토: 650 — 필드 중강도 (RPE 6.5 × 100분)
        일: 100 — 능동 회복 (RPE 1 × 100분)

  expected_output:   # spec v1.0.1 §5.5 B-01 (모집단 SD, N=7) 적용
    sum_7d:
      value: 3400
      unit: "AU"
      tolerance: 0
      tolerance_type: "absolute"
    mean_7d:
      value: 485.714
      unit: "AU"
      tolerance: 0.001
      tolerance_type: "absolute"
    sd_7d:
      value: 273.488
      unit: "AU"
      tolerance: 0.01
      tolerance_type: "absolute"
    monotony:
      value: 1.7760
      unit: "dimensionless"
      tolerance: 0.001
      tolerance_type: "absolute"
    strain_7d:
      value: 6038.57
      unit: "AU"
      tolerance: 0.5
      tolerance_type: "absolute"
    monotony_high_flag_triggered:
      value: false
      notes: "1.7760 < 2.0 임계 → 플래그 미발생"

  notes: |
    sum = 500+800+300+850+200+650+100 = 3400
    mean = 3400/7 = 485.7143
    deviations²: 14.286², 314.286², 185.714², 364.286², 285.714², 164.286², 385.714²
                = 204.08, 98775.51, 34489.80, 132704.08, 81632.65, 26989.80, 148775.51
    Σdev² = 523571.43
    population variance (÷N=7) = 74795.92
    SD = √74795.92 = 273.488 (§5.5 B-01: 모집단 SD, N=7 확정)
    monotony = 485.714 / 273.488 = 1.7760
    strain = sum × monotony = 3400 × 1.7760 = 6038.4 → 6038.57 (더 정확한 monotony 1.77605 적용)

  supplemental_case_sd_zero:
    name: "SD=0 엣지 (§5.5 D-01)"
    inputs:
      daily_loads_7d: [500, 500, 500, 500, 500, 500, 500]
    expected:
      mean_7d: 500
      sd_7d: 0
      monotony: null       # D-01: null 저장·전송 (Infinity 금지)
      strain_7d: null
      flag_triggered:
        type: monotony_high
        severity: warn
        evidence: { reason: "sd_zero" }
      notes: "모든 일일부하 동일 → 수학적으로 단조성 최대. D-01 규칙으로 null + warn 플래그."

  supplemental_case_all_zero:
    name: "7일 전부 0 (§5.5 D-01)"
    inputs:
      daily_loads_7d: [0, 0, 0, 0, 0, 0, 0]
    expected:
      mean_7d: 0
      sd_7d: 0
      monotony: null
      strain_7d: 0        # D-01: 훈련 없음은 strain=0
      flag_triggered: false

  supplemental_case_missing_3:
    name: "결측일 ≥ 3 (§5.5 D-01)"
    inputs:
      daily_loads_7d: [500, null, null, 850, null, 650, 100]   # 3일 결측
    expected:
      monotony: null
      strain_7d: null
      flag_triggered: false
```

#### F-04: Nordic 불균형 계산 (§6.2, Q9)

```yaml
- id: nordic-imbalance
  name: "Nordic L/R Max Force 불균형 비율"
  section: "§6.2 Q9"
  tier_required: [T1, T2, T3]
  version: "1.0.0"

  inputs:
    l_max_force_n:
      value: 385
      unit: "N"
      source: "Nordboard.csv row 2 (이찬희, L Max Force)"
    r_max_force_n:
      value: 398.25
      unit: "N"
      source: "Nordboard.csv row 2 (이찬희, R Max Force)"

  expected_output:
    imbalance_pct:
      value: 3.33
      unit: "%"
      tolerance: 0.05
      tolerance_type: "absolute"
    flag_triggered:
      value: false
      notes: "3.33% < 10% 기본 임계 → 플래그 미발생"

  supplemental_case:
    name: "불균형 10% 초과 케이스"
    l_max_force_n: 300
    r_max_force_n: 340
    expected:
      imbalance_pct: 11.76
      flag_triggered: true
      threshold_used: 10.0
    notes: |
      ✅ spec v1.0.1 §5.5 B-05 확정: |L-R|/max(L,R) × 100 (L/R 재계산 원칙)
```

---

## 3. 처방 룰 Fixture 설계

### 3.1 `prescription_rules.yaml` 스키마

```yaml
meta:
  spec_version: "sports-science-advisor@1.0.1"
  source: "§6.1 (ACWR 구간) + §6.2 (다변량 플래그) + §6.0 (Tier별 활성 룰셋)"

rule_cases:
  - id: string
    description: string
    tier: T1 | T2 | T3 | T4
    confidence: high | medium | low | advisory_only

    input_state:
      acwr_ewma: number
      flags_active: []
      consecutive_flag_days: integer
      injury_reported: boolean

    expected_prescription:
      state: regular | technical | recovery | off_day
      volume_adjustment_pct: integer
      intensity_cap: low | moderate | high
      medical_referral_banner: boolean
      confidence_disclaimer_shown: boolean
```

### 3.2 처방 룰 Matrix 예시 6행

| ID | Tier | ACWR (EWMA) | 활성 플래그 | 연속 flag일 | 통증 입력 | 기대 state | volume_adj | intensity_cap | 의료 배너 | disclaimer |
|----|------|------------|-----------|-----------|---------|-----------|------------|--------------|---------|-----------|
| R-01 | T1 | 1.1 (sweet) | 없음 | 0 | false | `regular` | 0% | `high` | false | false |
| R-02 | T2 | 1.42 (caution) | hrv_low | 2 | false | `technical` | -15% | `moderate` | false | false |
| R-03 | T3 | 1.6 (danger) | wellness_low | 3 | false | `recovery` | -30% | `low` | false | true |
| R-04 | T1 | 1.1 (sweet) | — | — | true (무릎) | `recovery` | -20% | `low` | **true** | false |
| R-05 | T2 | 1.6 (danger) | recovery_red | 3/7 | false | `off_day` | -30% | `low` | **true** | false |
| R-06 | T4 | 2.1 (danger) | monotony_high | — | false | `recovery` | -30% | `low` | false | **true** |

> R-04: 통증 입력 1회 → 의료 배너 즉시 발동 (§6.2 Q8).
> R-05: danger 7일 중 3회 → 의료 배너 발동 (§6.2 Q8).
> R-06: T4 advisory_only → disclaimer 필수, 처방 단정형 금지 검증.

---

## 4. 시나리오별 테스트 계획 (10개 시나리오)

### Scenario 1 — 공식 Regression

**목적**: 코드 변경 시 수식 silently drift 차단 (R5 방어 핵심)

| 항목 | 내용 |
|------|------|
| **입력** | `formulas.yaml` 전 fixture |
| **기대 동작** | 계산 결과가 expected_output과 tolerance 이내 일치 |
| **검증 방법** | `calculateSrpe(7, 75.5)` === 528.5 ± 0.01 |
| **공식 목록** | sRPE / ACWR Rolling / ACWR EWMA / Monotony / Strain / TRIMP Edwards / HRV ln-RMSSD baseline / HRV 7d SWC / WHOOP Strain→AU |
| **엣지 케이스** | (a) RPE=0, (b) duration=0, (c) 7일 미만 데이터 ACWR, (d) 모든 일일부하 동일 (SD=0 → null + `monotony_high` warn — §5.5 D-01 확정) |
| **CI 주기** | PR마다 |

---

### Scenario 2 — Tier 자동 판정 (§4.5.2)

| external_load | whoop | test+rpe | rpe+duration | 기대 Tier |
|--------------|-------|---------|-------------|---------|
| YES | YES | — | — | T1 |
| YES | NO | — | — | T1' (HRV 결측 명시) |
| NO | YES | — | — | T2 |
| NO | NO | YES + YES | — | T3 |
| NO | NO | NO | YES | T4 |
| NO | NO | NO | NO | T0 |
| YES | YES (cap T2) | — | — | T2 (cap 적용) |

**엣지**: (a) `default_tier_cap=T2`인 선수에게 GPS → T1 아닌 T2 반환 + "Tier 승격 가능" 알림, (b) T3 선수의 테스트가 31일 전 → T4로 하향

---

### Scenario 3 — 폴백 체인 (§4.5.3)

| Tier | primary | cross_check |
|------|---------|-------------|
| T1 | GPS ACD Load (또는 HSR+Sprint 가중합) | sRPE 보조 ACWR |
| T2 | WHOOP Day Strain → AU | sRPE 교차검증 |
| T3 | sRPE | — |
| T4 | sRPE | — |

**엣지**: T1 선수 GPS 미업로드일 → T2처럼 WHOOP 폴백. `load_metric_source.primary=whoop_day_strain`으로 변경 확인.

---

### Scenario 4 — Dual ACWR 불일치 (>30%)

| 케이스 | GPS ACWR | sRPE ACWR | diff % | 기대 플래그 |
|-------|---------|----------|--------|-----------|
| 경고 | 1.4 | 0.9 | 35.7% | dual_acwr_mismatch |
| 정상 | 1.2 | 1.0 | 16.7% | 없음 |
| 경계 (=30.0%) | 1.4 | 0.98 | 30.0% | 없음 (>30% 조건) |
| 경계 (>30.0%) | 1.4 | 0.978 | 30.14% | 발생 |

---

### Scenario 5 — 처방 룰 행렬

| 케이스 | ACWR | Tier | 추가 플래그 | 기대 state |
|------|------|------|-----------|---------|
| 5-A | under (<0.8) | T3 | 없음 | regular + 주당 +10% |
| 5-B | sweet (1.1) | T1 | HRV OK | regular |
| 5-C | caution (1.42) | T2 | Sleep<70 (2일) | recovery |
| 5-D | danger (1.6) | T1 | 없음 | recovery |
| 5-E | danger (1.6) | T4 | monotony>2.0 | recovery + advisory disclaimer |
| 5-F | sweet (0.95) | T3 | wellness<60 (3일) | technical (T3 대체 플래그) |
| 5-G | caution (1.35) | T1 | HRV low (2일, 임계 3일) | technical (플래그 미발생 boundary) |

---

### Scenario 6 — 의료진 상담 트리거 (Q8)

| 케이스 | 조건 | 기대 |
|-------|------|-----|
| A | 7일 중 danger 3회 | 코치 배너 발생 |
| B | 통증 1회 입력 | 즉시 배너 |
| C (비트리거) | 7일 중 danger 2회 | 미발생 |
| **선수 노출 금지** | 선수 API에 medical_referral_banner 필드 부재/false | 코치 vs 선수 API diff 검증 |
| **경계 1** | 정확히 3일 | 발생 |
| **경계 2** | 2일 | 미발생 |
| **비연속 3회** | 연속 아님 | 발생 (§5.5 D-02 확정) |

---

### Scenario 7 — Nordic 10% 불균형 (Q9)

| 케이스 | L | R | imbalance | 플래그 |
|-------|---|---|-----------|--------|
| 정상 | 385 | 398.25 | 3.33% | 없음 |
| 이상 | 300 | 340 | 11.76% | 발생 |
| 임계 설정 15% | 300 | 340 | 11.76% | 없음 (설정 반영) |

---

### Scenario 8 — WHOOP Day Strain → load 매핑 (Q13)

| 케이스 | strain | duration | 기대 load | 비고 |
|-------|--------|---------|---------|-----|
| 정상 | 14.7 | 75.5 | 88.08 AU | |
| duration 결측 | 10.0 | null | 47.62 AU | 60분 가정, confidence 1단계 하향 |
| WHOOP workout 폴백 | 10.0 | null (workout=90) | 71.43 AU | workout duration 사용 |
| 경계 strain=0 | 0 | 60 | 0 | |
| 경계 strain=21 | 21 | 60 | 100 | |

---

### Scenario 9 — 오프라인 큐 Idempotency

| 케이스 | 입력 | 기대 |
|-------|-----|-----|
| 동일 submission_id ×2 | `{player_id, date, submission_id}` POST×2 | DB row 1건, 2번째 200/409 (B-03 블로킹) |
| submission_id 없음 | 동일 player_id+date ×2 | 중복 방지 fallback |
| 복수 선수 큐 | 순서 불일치 | 모두 성공 |

**ASSUMPTION**: submission_id는 클라이언트 UUID. `upsert on conflict (player_id, date, submission_id)` 구조 가정.

---

### Scenario 10 — CSV 한글 헤더 매핑

**세부 매트릭스는 §5 참조.**

---

## 5. CSV 헤더 매핑 테스트 전략

### 5.1 DAILY_GPS_DEMO.csv 매핑 테이블

| 한글 헤더 | 내부 필드 | 타입 | 비고 |
|---------|---------|------|-----|
| 뛴 시간 (min) | `session_duration_min` | number | |
| 뛴 거리 (m) | `total_distance_m` | number | 쉼표 제거 ("5,233.1") |
| HSR 거리 (m) | `hsr_distance_m` | number | |
| Sprint 거리 (m) | `sprint_distance_m` | number | |
| Sprint 횟수 (times) | `sprint_count` | integer | |
| Medium Acceleration 횟수 (times) | `mean_acc_count` | integer | |
| Medium Deceleration 횟수 (times) | `mean_dec_count` | integer | |
| ACD Load | `acd_load` | number | |
| 최고 속도 (km/h) | `peak_velocity_kmh` | number | |
| 분당 뛴 거리 (m/min) | (computed, 저장 선택) | number | |
| RPE | `rpe` | number | "-" 는 null 처리 |

### 5.2 컬럼 순서 변경 테스트 Matrix

| ID | 조작 | 기대 |
|----|-----|-----|
| CSV-01 | 원본 순서 | 모든 컬럼 정상 매핑 |
| CSV-02 | ACD Load 첫 컬럼 이동 | 정상 (헤더명 기반) |
| CSV-03 | 모든 컬럼 역순 | 정상 |
| CSV-04 | 필수 컬럼 1개 제거 | 해당 필드 null, 나머지 정상 |
| CSV-05 | 미지 컬럼 추가 | unmapped_columns 반환 |
| CSV-06 | 숫자 쉼표 포함 | 파싱 성공 |
| CSV-07 | RPE "-" 값 | null 처리, sRPE=null |
| CSV-08 | 빈 CSV (헤더만) | 0건 처리, warning |
| CSV-09 | 헤더 없음 | mapping_error |
| CSV-10 | 다른 파일 (VALD CMJ) | test_type 자동 감지 or 오류 |

### 5.3 VALD CSV 타입 자동 감지

| CSV | 감지 기준 | test_type |
|-----|---------|-----------|
| CMJ.csv | "Jump Height (Imp-Mom) [cm]" | CMJ |
| CMRJ.csv | "Rebound RSI (Flight Time / Contact Time)" | CMRJ |
| Nordboard.csv | "L Max Force (N)" + Test 컬럼값 | Nordic / ISO Prone |
| IMTP.csv | "Peak Vertical Force [N]" + Test Type=IMTP | IMTP |
| Forceframe.csv | "Direction" + "Shoulder IR/ER" | Forceframe |
| 30m.csv | Split1 / Cumulative1 / Velocity1 | 30m_sprint |

---

## 6. 비기능 테스트

### 6.1 선수 입력 시간 (M6, ≤30초)

| Tier | 시나리오 | 목표 | 측정 |
|------|---------|-----|-----|
| T2 | RPE + 세션타입 + 제출 | ≤ 20초 | Playwright `performance.now()` |
| T3 | Wellness 4문항 + RPE + 세션타입 | ≤ 60초 | 동일 |
| T4 | RPE + 지속시간 | ≤ 15초 | 동일 |

**ASSUMPTION**: Playwright 조작은 사람보다 빠름 → 사람 기준 목표 70%로 설정, 실사용자 테스트로 보정.

**E2E 절차**: 로그인 → 홈 로드 TS 기록 → RPE 슬라이더 7 → 세션타입 field 선택 → 제출 TS 기록 → 경과 Assert

### 6.2 선수 상세 뷰 로드 p95 ≤ 1.5s

- 측정 대상: `GET /players/{id}/daily-summary/{date}` 응답 완료 → 화면 렌더
- 도구: Playwright `waitForLoadState("networkidle")` + performance.timing
- 데이터 볼륨: 선수 1명 × 28일치 사전 시딩
- 20회 측정 중 95th percentile ≤ 1500ms
- CI: nightly

### 6.3 WHOOP API Rate Limit 백오프 시뮬레이션

- Mock: 처음 2회 429 → 3번째 200
- 기대 1: 지수 백오프 (1s, 2s, 4s…)
- 기대 2: 재시도 초과 시 해당 선수 Tier 자동 하향 (T2→T3)
- 기대 3: 코치 UI에 "WHOOP 싱크 실패 — 수동 확인" 알림
- ASSUMPTION: 재시도 횟수/백오프 상수는 Backend 결정. QA는 동작만 검증.

---

## 7. Tier × Confidence 커버리지 매트릭스

| Tier | confidence | 조건 | Positive | Negative (경계 위반) |
|------|-----------|------|---------|-------------------|
| T1 | high | T1 + ≥21일 | 22일 → high | 20일 → medium |
| T1 | medium | T1 + <21일 | 15일 → medium | 21일 → high |
| T2 | medium | T2 | WHOOP 연결 선수 | — |
| T2 | low | T2 + <14일 | 10일 → low | 14일 → medium |
| T3 | low | T3 | sRPE+테스트 | — |
| T3 | advisory_only | T3 + <14일 | 7일 → advisory_only | 14일 → low |
| T4 | advisory_only | T4 | sRPE+duration | — |
| T0 | — | 전무 | 모든 블록 null | internal_load만 → T4 |

**추가 커버**:
- `default_tier_cap=T2`인 T1 선수 → cap 적용으로 confidence 재산출
- 7일간 Tier 혼재 → `tier_history_7d` 배열 올바르게 기록

---

## 8. CI 통합 계획

### 8.1 실행 주기

| 주기 | 포함 | 도구 | 목표 |
|------|-----|-----|-----|
| **PR마다** (pre-merge) | Unit: 공식 regression / 처방 룰 / Tier 판정 / 폴백체인 / Nordic / WHOOP 변환 / Dual ACWR | Jest / Vitest | ≤ 2분 |
| **PR마다** | Integration: Tier 판정 API / 처방 API / 오프라인 큐 / 의료 배너 | Supertest | ≤ 5분 |
| **야간** | E2E: 입력시간 M6 / 상세뷰 p95 / CSV 10케이스 / WHOOP 백오프 | Playwright + mock | ≤ 20분 |
| **주간** | Tier×Confidence 전체 / 처방 룰 전체 (100+) / 성능 기준선 | Vitest + k6 | ≤ 60분 |

### 8.2 Fixture 버전 게이팅

```
PR Merge 조건:
1. sports-science-advisor.md version === formulas.yaml spec_version
2. 불일치 시 CI 블로킹 (공식 drift 방어)
3. 새 공식 추가 시 formulas.yaml 미업데이트 → PR 블로킹
```

### 8.3 Quality Gate 임계

| 지표 | 임계 | 미달 시 |
|------|-----|--------|
| Unit 통과율 | 100% | PR 블로킹 |
| Integration 통과율 | 100% | PR 블로킹 |
| E2E 통과율 | ≥ 90% | 알림 + 재실행 판단 |
| 선수 상세 p95 | ≤ 1500ms | 알림 (비블로킹) |
| 선수 입력 시간 | ≤ 20초 (T2) | 알림 + Frontend 협의 |

---

## 9. 오픈 질문 (타 트랙으로 반환)

### To Backend (`bkend-expert`)

| # | 질문 | 블로킹 |
|---|-----|-------|
| ~~B-01~~ | Monotony의 SD = population(N) vs sample(N-1)? | ✅ **종결 (spec v1.0.1 §5.5)**: 모집단 SD(N=7) |
| ~~B-02~~ | ACWR 데이터 부족 처리 | ✅ **종결 (§5.5 B-02)**: d<14 null / 14-27 가용일 환산 + confidence 하향 / acute 결측 ≥3 null |
| **B-03** | 오프라인 큐 submission_id 중복 처리: HTTP 200(멱등) vs 409(conflict)? | **블로킹** |
| ~~B-04~~ | WHOOP duration 폴백 | ✅ **종결 (§5.5 B-04)**: Workout 합산 → 60분 가정 |
| ~~B-05~~ | Nordic Imbalance 소스 | ✅ **종결 (§5.5 B-05)**: L/R 재계산 원칙, CSV값은 >1%p 차이 시 info 로그 |

### To Frontend (`frontend-architect`)

| # | 질문 | 블로킹 |
|---|-----|-------|
| F-01 | 입력 "폼 열림" 타임스탬프: 렌더 완료? 첫 필드 포커스? Playwright 측정 기준 통일. | 중 |
| F-02 | 오프라인 큐 수 UI 표시 여부 — E2E 검증 방법 협의 | 낮 |
| F-03 | confidence ≤ low 시 "참고용" 레이어: `confidence` 필드 직접 vs CSS 클래스? E2E assertion. | 중 |

### To Domain (`sports-science-advisor`)

| # | 질문 | 블로킹 |
|---|-----|-------|
| ~~D-01~~ | Monotony SD=0 | ✅ **종결 (§5.5 D-01)**: null + `monotony_high` warn (`sd_zero`), 전부 0이면 null·strain 0 |
| ~~D-02~~ | danger 3회 카운팅 | ✅ **종결 (§5.5 D-02)**: 비연속 합계, 날짜 단위 카운트 — 테스트 1벌 |
| ~~D-03~~ | HRV SWC 계산 순서 | ✅ **종결 (§5.5 D-03)**: ln 먼저 → 모집단 SD, baseline 유효 ≥14 |
| ~~D-04~~ | TRIMP Edwards | ✅ **종결 (§5.5 D-04)**: 50/60/70/80/90% HRmax, 가중치 1-5, HRmax 우선순위 |

---

## 변경 이력

| 버전 | 날짜 | 변경 |
|------|------|------|
| v1.0.1 | 2026-11-16 | spec v1.0.1 반영 — 블로킹 B-01/02/04/05, D-01~04 종결. F-03 단일 시계열 재작성 TODO 표기 |
| v1.0 | 2026-11-16 | 초안 — 테스트 피라미드, formulas.yaml/prescription_rules.yaml 스키마 + 예시 fixture, 10개 시나리오, CSV 매핑, 비기능 테스트, Tier×confidence 매트릭스, CI 통합, 오픈 질문 12개 (Backend 5 / Frontend 3 / Domain 4) |
