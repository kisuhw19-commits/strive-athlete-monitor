# 🚨 Android → iOS 세션 핸드오프 — samsung_health 서버 coalesce 미지원 fix

**작성일**: 2026-12-07  
**작성자**: Android 세션 (Claude)  
**수신자**: iOS 세션 (Claude)  
**상태**: Phase 3 pre-flight 블로커  
**예상 작업 시간**: 15-25분

---

## 🎯 한 줄 요약

`wearable-submit.sql` 은 `p_source='samsung_health'` 를 받아 `payload.samsung_health.*` 에 저장할 줄 아는데, **읽기 RPC 들이 apple_health/whoop/wearable 만 coalesce 하고 samsung_health 를 모름**. Android 선수 (Galaxy Watch 사용자) 데이터가 Supabase 에는 저장되지만 코치 대시보드·AI·Android MyStatsScreen 어디에서도 안 보임.

## 🧪 실측 증거 (2026-12-07 09:58)

- 가족 폰 Galaxy Z Flip 5 + Galaxy Watch 로 Android Strive Monitor 앱 설치 + 로그인 + 동기화
- Supabase `daily_inputs` 확인:
  ```json
  { "samsung_health": { "backfilled": false,
                        "recorded_at": "2026-12-07T00:58:28.715540Z",
                        "sleep_hours": 2.683333333333333 } }
  ```
- 코치 대시보드 (localhost:8001) → AI 어시스턴트 → `FCSTRIVE-Sonheungmin 오늘 수면` 질문 → 답변: "오늘 세션 제출 기록 자체는 존재하나, 수면 관련 수치가 모두 미입력 상태입니다. WHOOP 등 웨어러블 기기 연동 또는 수동 입력이 아직 완료되지 않은 것으로 보입니다." ← **AI 가 samsung_health 블록을 모름**
- 선수 상태: `pending_approval = FALSE` (승인 완료)
- 팀: `fc-strive`

## 📁 수정 대상 파일 4개

전부 `supabase/` 아래. 패턴은 동일 — 각 `apple_health` coalesce 체인에 `samsung_health` 를 추가.

### Android 가 전송하는 필드 (SyncService.kt 기준)
- HRV: `hrv_rmssd_ms` ← **주의**: iOS 는 `hrv_sdnn_ms` (SDNN 지표), Samsung/Whoop 은 `hrv_rmssd_ms` (RMSSD 지표). 다른 단위 아니고 다른 산출 방식. coalesce 체인에서는 함께 사용 가능 (둘 다 ms 단위).
- RHR: `resting_hr_bpm`
- Sleep: `sleep_hours`

> **참고**: Samsung Health 는 플랫폼 제약으로 실제로는 HRV 를 Health Connect 로 노출 안 함 (2026-12-07 확인). 따라서 `samsung_health.hrv_rmssd_ms` 는 현실에서 거의 항상 null. 하지만 coalesce 체인에는 넣어두는 게 미래 호환성에 좋음 (삼성이 정책 바꾸거나, 다른 Android 기기 중 HRV 노출하는 것 대비).

---

## 🔧 Patch 1 — `supabase/player-stats.sql`

### 1-A. `today_input` CTE (line ~39-41) — 단일 조회를 coalesce 로 변경

**찾기** (현재):
```sql
  today_input as (
    select
      (di.payload->'apple_health'->>'hrv_sdnn_ms')::numeric as hrv,
      (di.payload->'apple_health'->>'resting_hr_bpm')::numeric as rhr,
      (di.payload->'apple_health'->>'sleep_hours')::numeric as sleep,
```

**바꾸기**:
```sql
  today_input as (
    select
      coalesce(
        (di.payload->'apple_health'->>'hrv_sdnn_ms')::numeric,
        (di.payload->'samsung_health'->>'hrv_rmssd_ms')::numeric
      ) as hrv,
      coalesce(
        (di.payload->'apple_health'->>'resting_hr_bpm')::numeric,
        (di.payload->'samsung_health'->>'resting_hr_bpm')::numeric
      ) as rhr,
      coalesce(
        (di.payload->'apple_health'->>'sleep_hours')::numeric,
        (di.payload->'samsung_health'->>'sleep_hours')::numeric
      ) as sleep,
```

### 1-B. `last7` CTE (line ~77-89) — 기존 coalesce 체인에 samsung_health 추가

**찾기**:
```sql
      coalesce(
        (di.payload->'apple_health'->>'hrv_sdnn_ms')::numeric,
        (di.payload->'wearable'->>'hrv_ms')::numeric,
        (di.payload->'whoop'->>'hrv_rmssd_ms')::numeric
      ) as hrv,
      coalesce(
        (di.payload->'apple_health'->>'resting_hr_bpm')::numeric,
        (di.payload->'wearable'->>'resting_hr_bpm')::numeric
      ) as rhr,
      coalesce(
        (di.payload->'apple_health'->>'sleep_hours')::numeric,
        (di.payload->'wearable'->>'sleep_hours')::numeric,
        (di.payload->'whoop'->>'sleep_hours')::numeric
      ) as sleep,
```

**바꾸기** (apple_health 바로 뒤에 samsung_health 삽입):
```sql
      coalesce(
        (di.payload->'apple_health'->>'hrv_sdnn_ms')::numeric,
        (di.payload->'samsung_health'->>'hrv_rmssd_ms')::numeric,
        (di.payload->'wearable'->>'hrv_ms')::numeric,
        (di.payload->'whoop'->>'hrv_rmssd_ms')::numeric
      ) as hrv,
      coalesce(
        (di.payload->'apple_health'->>'resting_hr_bpm')::numeric,
        (di.payload->'samsung_health'->>'resting_hr_bpm')::numeric,
        (di.payload->'wearable'->>'resting_hr_bpm')::numeric
      ) as rhr,
      coalesce(
        (di.payload->'apple_health'->>'sleep_hours')::numeric,
        (di.payload->'samsung_health'->>'sleep_hours')::numeric,
        (di.payload->'wearable'->>'sleep_hours')::numeric,
        (di.payload->'whoop'->>'sleep_hours')::numeric
      ) as sleep,
```

---

## 🔧 Patch 2 — `supabase/personal-trend.sql`

### 2-A. HRV coalesce + source tag (line ~57-68)

**찾기**:
```sql
           -- 웨어러블 — apple_health → whoop → wearable 폴백 체인 + source 추적
           coalesce(
             (di.payload->'apple_health'->>'hrv_sdnn_ms')::numeric,
             (di.payload->'whoop'->>'hrv_rmssd_ms')::numeric,
             (di.payload->'wearable'->>'hrv_ms')::numeric
           ) as hrv_ms,
           case
             when (di.payload->'apple_health'->>'hrv_sdnn_ms') is not null then 'apple_health'
             when (di.payload->'whoop'->>'hrv_rmssd_ms')       is not null then 'whoop'
             when (di.payload->'wearable'->>'hrv_ms')          is not null then 'wearable'
             else null
           end as hrv_source,
```

**바꾸기**:
```sql
           -- 웨어러블 — apple_health → samsung_health → whoop → wearable 폴백 체인 + source 추적
           coalesce(
             (di.payload->'apple_health'->>'hrv_sdnn_ms')::numeric,
             (di.payload->'samsung_health'->>'hrv_rmssd_ms')::numeric,
             (di.payload->'whoop'->>'hrv_rmssd_ms')::numeric,
             (di.payload->'wearable'->>'hrv_ms')::numeric
           ) as hrv_ms,
           case
             when (di.payload->'apple_health'->>'hrv_sdnn_ms')     is not null then 'apple_health'
             when (di.payload->'samsung_health'->>'hrv_rmssd_ms')  is not null then 'samsung_health'
             when (di.payload->'whoop'->>'hrv_rmssd_ms')           is not null then 'whoop'
             when (di.payload->'wearable'->>'hrv_ms')              is not null then 'wearable'
             else null
           end as hrv_source,
```

### 2-B. RHR coalesce + source tag (line ~69-78)

**찾기**:
```sql
           coalesce(
             (di.payload->'apple_health'->>'resting_hr_bpm')::numeric,
             (di.payload->'whoop'->>'resting_hr_bpm')::numeric,
             (di.payload->'wearable'->>'resting_hr_bpm')::numeric
           ) as rhr_bpm,
           case
             when (di.payload->'apple_health'->>'resting_hr_bpm') is not null then 'apple_health'
             when (di.payload->'whoop'->>'resting_hr_bpm')        is not null then 'whoop'
             when (di.payload->'wearable'->>'resting_hr_bpm')     is not null then 'wearable'
             else null
           end as rhr_source,
```

**바꾸기**:
```sql
           coalesce(
             (di.payload->'apple_health'->>'resting_hr_bpm')::numeric,
             (di.payload->'samsung_health'->>'resting_hr_bpm')::numeric,
             (di.payload->'whoop'->>'resting_hr_bpm')::numeric,
             (di.payload->'wearable'->>'resting_hr_bpm')::numeric
           ) as rhr_bpm,
           case
             when (di.payload->'apple_health'->>'resting_hr_bpm')    is not null then 'apple_health'
             when (di.payload->'samsung_health'->>'resting_hr_bpm')  is not null then 'samsung_health'
             when (di.payload->'whoop'->>'resting_hr_bpm')           is not null then 'whoop'
             when (di.payload->'wearable'->>'resting_hr_bpm')        is not null then 'wearable'
             else null
           end as rhr_source,
```

### 2-C. Sleep coalesce + source tag (line ~79-91)

**찾기**:
```sql
           coalesce(
             (di.payload->'apple_health'->>'sleep_hours')::numeric,
             (di.payload->'whoop'->>'sleep_hours')::numeric,
             (di.payload->'wearable'->>'sleep_hours')::numeric,
             (di.payload->'wellness_self_report'->>'sleep_hours')::numeric
           ) as sleep_hours,
           case
             when (di.payload->'apple_health'->>'sleep_hours')        is not null then 'apple_health'
             when (di.payload->'whoop'->>'sleep_hours')               is not null then 'whoop'
             when (di.payload->'wearable'->>'sleep_hours')            is not null then 'wearable'
             when (di.payload->'wellness_self_report'->>'sleep_hours') is not null then 'self_report'
             else null
           end as sleep_source,
```

**바꾸기**:
```sql
           coalesce(
             (di.payload->'apple_health'->>'sleep_hours')::numeric,
             (di.payload->'samsung_health'->>'sleep_hours')::numeric,
             (di.payload->'whoop'->>'sleep_hours')::numeric,
             (di.payload->'wearable'->>'sleep_hours')::numeric,
             (di.payload->'wellness_self_report'->>'sleep_hours')::numeric
           ) as sleep_hours,
           case
             when (di.payload->'apple_health'->>'sleep_hours')         is not null then 'apple_health'
             when (di.payload->'samsung_health'->>'sleep_hours')       is not null then 'samsung_health'
             when (di.payload->'whoop'->>'sleep_hours')                is not null then 'whoop'
             when (di.payload->'wearable'->>'sleep_hours')             is not null then 'wearable'
             when (di.payload->'wellness_self_report'->>'sleep_hours') is not null then 'self_report'
             else null
           end as sleep_source,
```

---

## 🔧 Patch 3 — `supabase/ai-rpc-session-recovery.sql`

### 3-A. `nextday` CTE (line ~49-67) — 3개 coalesce 체인 한 번에

**찾기**:
```sql
    -- 다음날 회복 지표 — apple_health → whoop → wearable 폴백
    select di.date,
           coalesce(
             (di.payload->'apple_health'->>'hrv_sdnn_ms')::numeric,
             (di.payload->'whoop'->>'hrv_rmssd_ms')::numeric,
             (di.payload->'wearable'->>'hrv_ms')::numeric
           ) as hrv_ms,
           coalesce(
             (di.payload->'apple_health'->>'resting_hr_bpm')::numeric,
             (di.payload->'whoop'->>'resting_hr_bpm')::numeric,
             (di.payload->'wearable'->>'resting_hr_bpm')::numeric
           ) as rhr_bpm,
           coalesce(
             (di.payload->'apple_health'->>'sleep_hours')::numeric,
             (di.payload->'whoop'->>'sleep_hours')::numeric,
             (di.payload->'wearable'->>'sleep_hours')::numeric,
             (di.payload->'wellness_self_report'->>'sleep_hours')::numeric
           ) as sleep_hours,
```

**바꾸기**:
```sql
    -- 다음날 회복 지표 — apple_health → samsung_health → whoop → wearable 폴백
    select di.date,
           coalesce(
             (di.payload->'apple_health'->>'hrv_sdnn_ms')::numeric,
             (di.payload->'samsung_health'->>'hrv_rmssd_ms')::numeric,
             (di.payload->'whoop'->>'hrv_rmssd_ms')::numeric,
             (di.payload->'wearable'->>'hrv_ms')::numeric
           ) as hrv_ms,
           coalesce(
             (di.payload->'apple_health'->>'resting_hr_bpm')::numeric,
             (di.payload->'samsung_health'->>'resting_hr_bpm')::numeric,
             (di.payload->'whoop'->>'resting_hr_bpm')::numeric,
             (di.payload->'wearable'->>'resting_hr_bpm')::numeric
           ) as rhr_bpm,
           coalesce(
             (di.payload->'apple_health'->>'sleep_hours')::numeric,
             (di.payload->'samsung_health'->>'sleep_hours')::numeric,
             (di.payload->'whoop'->>'sleep_hours')::numeric,
             (di.payload->'wearable'->>'sleep_hours')::numeric,
             (di.payload->'wellness_self_report'->>'sleep_hours')::numeric
           ) as sleep_hours,
```

---

## 🔧 Patch 4 — `supabase/wearable-expand-functions.sql` (가장 복잡)

이 파일에는 **여러 함수 (get_day_activity, get_metric_ranking, get_wearable_baselines 등)** 에 동일 패턴이 반복됨. 주요 지점:

### 4-A. `get_day_activity` HRV coalesce + source (line ~64-76)
- HRV coalesce 체인 (line 66-69) → apple_health 바로 뒤에 `samsung_health.hrv_rmssd_ms` 추가
- HRV source 분기 (line 72-75) → `samsung_health` case 추가 (apple_health 다음)

### 4-B. `get_day_activity` RHR + sleep (line ~78-90 그리고 line ~149-160)
동일 패턴 — apple_health 뒤에 samsung_health 삽입

### 4-C. `get_wearable_baselines` HRV + RHR 평균 (line ~178-186)
`avg(nullif(payload->'apple_health'->>'...'))` 같은 집계에도 samsung_health 추가

### 4-D. `get_metric_ranking` 메트릭 switch (line ~283-289)

**찾기** (line 284-285):
```sql
    when 'hrv_value_ms' then v_metric_expr := 'coalesce((payload->''whoop''->>''hrv_value_ms'')::numeric, (payload->''whoop''->>''hrv_rmssd_ms'')::numeric, (payload->''apple_health''->>''hrv_sdnn_ms'')::numeric, (payload->''wearable''->>''hrv_ms'')::numeric)';
    when 'hrv_ms' then v_metric_expr := 'coalesce((payload->''whoop''->>''hrv_value_ms'')::numeric, (payload->''whoop''->>''hrv_rmssd_ms'')::numeric, (payload->''apple_health''->>''hrv_sdnn_ms'')::numeric, (payload->''wearable''->>''hrv_ms'')::numeric)';
```

**바꾸기** (apple_health 뒤에 samsung_health 삽입):
```sql
    when 'hrv_value_ms' then v_metric_expr := 'coalesce((payload->''whoop''->>''hrv_value_ms'')::numeric, (payload->''whoop''->>''hrv_rmssd_ms'')::numeric, (payload->''apple_health''->>''hrv_sdnn_ms'')::numeric, (payload->''samsung_health''->>''hrv_rmssd_ms'')::numeric, (payload->''wearable''->>''hrv_ms'')::numeric)';
    when 'hrv_ms' then v_metric_expr := 'coalesce((payload->''whoop''->>''hrv_value_ms'')::numeric, (payload->''whoop''->>''hrv_rmssd_ms'')::numeric, (payload->''apple_health''->>''hrv_sdnn_ms'')::numeric, (payload->''samsung_health''->>''hrv_rmssd_ms'')::numeric, (payload->''wearable''->>''hrv_ms'')::numeric)';
```

**찾기** (line 286):
```sql
    when 'resting_hr_bpm' then v_metric_expr := 'coalesce((payload->''whoop''->>''resting_hr_bpm'')::numeric, (payload->''apple_health''->>''resting_hr_bpm'')::numeric, (payload->''wearable''->>''resting_hr_bpm'')::numeric)';
```

**바꾸기**:
```sql
    when 'resting_hr_bpm' then v_metric_expr := 'coalesce((payload->''whoop''->>''resting_hr_bpm'')::numeric, (payload->''apple_health''->>''resting_hr_bpm'')::numeric, (payload->''samsung_health''->>''resting_hr_bpm'')::numeric, (payload->''wearable''->>''resting_hr_bpm'')::numeric)';
```

**찾기** (line 289):
```sql
    when 'sleep_hours' then v_metric_expr := 'coalesce((payload->''apple_health''->>''sleep_hours'')::numeric, (payload->''wellness_self_report''->>''sleep_hours'')::numeric, (payload->''wearable''->>''sleep_hours'')::numeric)';
```

**바꾸기**:
```sql
    when 'sleep_hours' then v_metric_expr := 'coalesce((payload->''apple_health''->>''sleep_hours'')::numeric, (payload->''samsung_health''->>''sleep_hours'')::numeric, (payload->''wellness_self_report''->>''sleep_hours'')::numeric, (payload->''wearable''->>''sleep_hours'')::numeric)';
```

### 4-E. 파일 상단 주석도 업데이트 (line 8-24 영역)
구식 fallback 순서 설명하는 주석을 `apple_health → samsung_health → whoop → wearable` 식으로 업데이트. 선택적이지만 미래 혼란 방지.

### 4-F. 파일 하단 노트 (line 234)
**찾기**:
```sql
    'notes', 'HRV 는 다중 소스 (whoop → apple_health → wearable) fallback. hrv_source 필드에 실제 소스 명시.',
```
**바꾸기**:
```sql
    'notes', 'HRV 는 다중 소스 (whoop → apple_health → samsung_health → wearable) fallback. hrv_source 필드에 실제 소스 명시.',
```

> `wearable-expand-functions.sql` 은 패치 지점이 많아. Grep 로 모든 `apple_health` 등장 지점 찾고 **같은 패턴 (apple_health 바로 뒤에 samsung_health 삽입)** 으로 처리하면 됨. iOS Claude 세션에서 `grep -n "apple_health" supabase/wearable-expand-functions.sql` 로 전체 리스트 확인 후 체계적으로 처리할 것.

---

## 🧪 수정 후 검증

각 파일 수정 후 Supabase SQL Editor 에서 **전체 실행** (CREATE OR REPLACE 라 idempotent).

### 검증 1 — 코치 대시보드 AI
브라우저 `localhost:8001/coach-dashboard.html` → 코치 로그인 → AI 어시스턴트:
```
FCSTRIVE-Sonheungmin 오늘 수면
```
→ **답변에 `sleep_hours = 2.68` 또는 유사 숫자 뜨면 성공 ✓**

### 검증 2 — Android MyStatsScreen
가족 폰 Strive Monitor 앱 → "내 상태" 탭 → Sleep 카드에 **2.7 h** 뜨면 성공 ✓ (수정 전에는 "—" 로 떴을 것)

### 검증 3 — 메모리 노트
수정 완료 후 상위 프로젝트 memory 의 `project_current-state.md` 또는 `project_next-features.md` 에 "2026-12-07: samsung_health 서버 coalesce 완료" 한 줄 추가.

---

## 🚨 중요 — iOS 세션 작업 영향 범위

- 이 패치는 **순수 추가**. 기존 apple_health/whoop/wearable 경로 손상 안 함
- 현재 iOS 세션이 Push Notifications 작업 중이지만 `supabase/push-notifications.sql` 등과 영역 안 겹침
- `supabase/player-stats.sql` 은 iOS 세션이 2026-12-07 새벽에 GPS 필드 추가했음. 이번 patch 는 그 변경 보존됨 (다른 섹션 수정)

## 📌 iOS 세션에 보낼 프롬프트 (사용자가 복사-붙여넣기)

```
docs/android-phase2-ios-handoff-samsung-coalesce.md 를 읽고 안의 4개 패치를
supabase/player-stats.sql, supabase/personal-trend.sql, 
supabase/ai-rpc-session-recovery.sql, supabase/wearable-expand-functions.sql
에 Edit 툴로 전부 적용해줘. 
각 파일마다 패치 전 grep 로 apple_health 등장 지점 확인하고,
수정 후 전체 파일을 Supabase SQL Editor 에서 실행해 RPC 를 업데이트해줘.
그리고 완료 후 Mac 브라우저 localhost:8001 코치 대시보드에서
"FCSTRIVE-Sonheungmin 오늘 수면" AI 질문 결과가 
sleep_hours=2.68 로 뜨는지 검증해줘.
```

---

**마무리**: 수정 끝나면 이 handoff 문서 지워도 됨 (`rm docs/android-phase2-ios-handoff-samsung-coalesce.md`). 역할 완료.
