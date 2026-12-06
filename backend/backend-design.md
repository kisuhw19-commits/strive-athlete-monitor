# Strive Athlete Monitor — Backend Design v1.0

> **작성일**: 2026-11-16
> **작성자**: bkend-expert (backend track)
> **입력 근거**: sports-science-advisor v1.0, PRD v1.0, worklog/2026-11-16.md
> **플랫폼**: bkend.ai BaaS (MongoDB 기반, REST Service API)
> **스코프**: Starter 개인 MVP — 코치 1인 + 선수 ≤ 20명

---

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
    player ||--o{ daily_record : "has"
    player ||--o{ test_event : "has"
    player ||--o{ schedule_event : "has"
    player ||--o{ daily_summary : "has"
    player ||--o{ whoop_connection : "has"
    player ||--o{ tier_cap_history : "has"

    daily_record ||--o| daily_summary : "computes_into"
    daily_summary ||--o{ prescription_log : "receives"

    csv_upload ||--o{ test_event : "generates"
    csv_upload ||--o{ daily_record : "generates"

    player {
        string id PK
        string coach_id FK
        string name
        date dob
        string team
        string position
        string sport
        string default_tier_cap
        string periodization_model
        boolean sprint_pct_peak_calibration
        date created_at
    }

    tier_cap_history {
        string id PK
        string player_id FK
        string coach_id FK
        string old_cap
        string new_cap
        date changed_at
        string note
    }

    daily_record {
        string id PK
        string player_id FK
        string coach_id FK
        date date
        object external_load
        object internal_load
        object whoop
        object wellness_self_report
        object self_report_load
        string notes
        string idempotency_key
    }

    test_event {
        string id PK
        string player_id FK
        string coach_id FK
        date date
        string test_type
        object raw_data
        string source_file_ref
        string csv_upload_id FK
    }

    schedule_event {
        string id PK
        string player_id FK
        string coach_id FK
        date date
        string type
        string title
        string notes
    }

    daily_summary {
        string id PK
        string player_id FK
        string coach_id FK
        date date
        string tier
        string confidence
        object load_metric_source
        object computed
        array flags
        object prescription
        object weekly_context
        date computed_at
        string compute_version
    }

    prescription_log {
        string id PK
        string daily_summary_id FK
        string coach_id FK
        string action
        string note
        date timestamp
    }

    whoop_connection {
        string id PK
        string player_id FK
        string coach_id FK
        string access_token_encrypted
        string refresh_token_encrypted
        date expires_at
        string scope
        date connected_at
        date last_synced_at
        string sync_status
    }

    csv_upload {
        string id PK
        string coach_id FK
        string player_id FK
        date upload_date
        string csv_type
        string mapping_version
        string original_filename
        string file_ref
        string status
        string error_message
    }
```

---

## 2. 테이블별 스키마 상세

> bkend.ai 공통 자동 필드: `id` (String, PK), `createdBy` (String), `createdAt` (Date), `updatedAt` (Date)
> bkend.ai-equivalent: bkend.ai MCP `backend_table_create` + `backend_field_manage` 로 생성

### 2.1 player

| 컬럼 | 타입 | 제약 | 비고 |
|------|------|------|------|
| `coach_id` | String | required | 멀티 코치 확장 대비 (MVP에서는 단일값 고정) |
| `name` | String | required | 선수 이름 |
| `dob` | Date | required | 생년월일 |
| `team` | String | | 소속팀 |
| `position` | String | | 포지션 |
| `sport` | String | required, default="football" | football / baseball / basketball / volleyball / other |
| `default_tier_cap` | String | default="auto" | auto / T1 / T2 / T3 / T4 |
| `periodization_model` | String | required, default="TP" | TP / FP / Concurrent / Microdosing / None |
| `sprint_pct_peak_calibration` | Boolean | default=false | Q4 결정: 기본 OFF |
| `is_active` | Boolean | default=true | 소프트 삭제용 |

**인덱스**: `coach_id`, `coach_id + is_active`

### 2.2 tier_cap_history

Q12 결정: `default_tier_cap` 변경 이력 보관 테이블

| 컬럼 | 타입 | 제약 | 비고 |
|------|------|------|------|
| `player_id` | String | required | |
| `coach_id` | String | required | |
| `old_cap` | String | | 변경 전 |
| `new_cap` | String | required | 변경 후 |
| `changed_at` | Date | required | |
| `note` | String | | 변경 사유 |

**인덱스**: `player_id + changed_at`

### 2.3 daily_record

sports-science-advisor §7.1 optional-block 구조 그대로 반영. 블록 전체가 선택적 — T0 (전체 null) 가능.

| 컬럼 | 타입 | 제약 | 비고 |
|------|------|------|------|
| `player_id` | String | required | |
| `coach_id` | String | required | |
| `date` | String | required | YYYY-MM-DD 형식 |
| `external_load` | Object | | GPS 블록 — 아래 서브필드 참조 |
| `internal_load` | Object | | sRPE 블록 |
| `whoop` | Object | | WHOOP/웨어러블 블록 |
| `wellness_self_report` | Object | | T3/T4 자가보고 블록 |
| `self_report_load` | Object | | 메모성 — 처방 비반영 (Q10) |
| `notes` | String | | 자유 텍스트 |
| `idempotency_key` | String | unique | `player_id:date:submission_id` 오프라인 큐 중복 방지 |
| `input_source` | String | | coach_web / athlete_app / api_sync |

**external_load 서브필드** (Object 내부):

| 필드 | 타입 | 비고 |
|------|------|------|
| `session_duration_min` | Number | |
| `total_distance_m` | Number | |
| `hsr_distance_m` | Number | |
| `sprint_distance_m` | Number | |
| `sprint_count` | Number | |
| `mean_acc_count` | Number | |
| `mean_dec_count` | Number | |
| `acd_load` | Number | PlayerLoad |
| `peak_velocity_kmh` | Number | |
| `source` | String | catapult / statsports / playertek / manual_upload |

**internal_load 서브필드**:

| 필드 | 타입 | 비고 |
|------|------|------|
| `rpe` | Number | 0-10, CR-10 |
| `duration_min` | Number | |
| `srpe_au` | Number | rpe × duration_min — 클라이언트 계산 후 저장 |
| `session_type` | String | field / gym / field_gym / match / rehab / technical / recovery |

**whoop 서브필드** (Q14: source enum 미리 확장):

| 필드 | 타입 | 비고 |
|------|------|------|
| `recovery_score` | Number | 0-100 |
| `day_strain` | Number | 0-21 raw 저장 (Q13: 매핑 연산은 summary compute에서) |
| `sleep_performance` | Number | 0-100 |
| `hrv_rmssd_ms` | Number | |
| `resting_hr_bpm` | Number | |
| `respiratory_rate` | Number | |
| `source` | String | whoop_api / garmin_api / oura_api / manual |

**wellness_self_report 서브필드**:

| 필드 | 타입 | 비고 |
|------|------|------|
| `sleep_hours` | Number | |
| `mood` | Number | 1-5 |
| `muscle_soreness` | Number | 1-5 |
| `stress` | Number | 1-5 |
| `injury_areas` | Array | string[] |

**인덱스**: `player_id + date` (unique compound), `coach_id + date`, `idempotency_key` (unique)

ASSUMPTION: `player_id + date` unique 인덱스로 하루 1건 보장. 동일 날짜 2차 제출은 PATCH로 처리.

### 2.4 test_event

sports-science-advisor §7.1.1 이벤트 기반 구조.

| 컬럼 | 타입 | 제약 | 비고 |
|------|------|------|------|
| `player_id` | String | required | |
| `coach_id` | String | required | |
| `date` | String | required | YYYY-MM-DD |
| `test_type` | String | required | CMJ / CMRJ / Nordic / IMTP / Forceframe / FMS / sprint30m / inbody / lactate |
| `raw_data` | Object | required | 각 테스트별 원본 필드 — Mixed 타입 (테스트 종류마다 구조 다름) |
| `source_file_ref` | String | | csv_upload.id 참조 (파일 업로드 출처) |
| `csv_upload_id` | String | | csv_upload.id FK |
| `interpretation` | Object | | z_score / change_vs_previous / asymmetry_pct / flags (compute job 채움) |

**인덱스**: `player_id + date + test_type`, `coach_id`, `csv_upload_id`

**raw_data 구조 예시 (테스트 종류별)**:

- `CMJ`: `{ jump_height_cm, rsi_mod, contraction_time_ms }`
- `Nordic`: `{ left_max_force_n, right_max_force_n, left_rfd_50ms, right_rfd_50ms, ... }`
- `sprint30m`: `{ splits: [{distance_m, split_time_s, cumulative_time_s, velocity_ms}] }`
- `inbody`: `{ weight_kg, body_fat_pct, muscle_mass_kg, bmi, ... }`

ASSUMPTION: `raw_data`는 Mixed 타입(bkend.ai Object)으로 선언하고, CSV 매핑 결과를 그대로 저장. 타입 검증은 애플리케이션 레이어.

### 2.5 schedule_event

| 컬럼 | 타입 | 제약 | 비고 |
|------|------|------|------|
| `player_id` | String | required | |
| `coach_id` | String | required | |
| `date` | String | required | YYYY-MM-DD |
| `type` | String | required | match / training / test / rest / injury |
| `title` | String | required | |
| `notes` | String | | |
| `end_date` | String | | 다일 이벤트용 (부상 기간 등) |

**인덱스**: `player_id + date`, `coach_id + date`

### 2.6 daily_summary

§7.2 출력 계산값 캐시. PRD §10.1 "저장(쿼리 단순성), 재계산 cron 매일 1회" 확정.

| 컬럼 | 타입 | 제약 | 비고 |
|------|------|------|------|
| `player_id` | String | required | |
| `coach_id` | String | required | |
| `date` | String | required | YYYY-MM-DD |
| `tier` | String | required | T0 / T1 / T2 / T3 / T4 |
| `confidence` | String | required | high / medium / low / advisory_only |
| `load_metric_source` | Object | | primary / cross_check / dual_acwr_discrepancy_pct |
| `computed` | Object | | 아래 서브필드 |
| `flags` | Array | | flags[] — type/severity/evidence/active_in_tier |
| `prescription` | Object | | 아래 서브필드 |
| `weekly_context` | Object | | chronic_load_trend / consecutive_flags / tier_history_7d |
| `computed_at` | Date | | 마지막 계산 시각 |
| `compute_version` | String | | 공식 버전 태그 (회귀 추적용) |
| `is_stale` | Boolean | default=false | 입력 변경 시 cron 재계산 전까지 stale 표시 |

**computed 서브필드**:

| 필드 | 타입 | 비고 |
|------|------|------|
| `srpe_au` | Number | |
| `acwr_rolling` | Number | null 가능 |
| `acwr_ewma` | Number | null 가능 — 처방 룰 입력 (Q1) |
| `monotony_7d` | Number | |
| `strain_7d` | Number | |
| `hrv_vs_baseline_delta` | Number | T1-T2만 |
| `session_wellness_score` | Number | T3-T4만 |
| `test_fitness_index` | Number | 최근 테스트 있을 때 (Q11: 월별 체력 base) |

**prescription 서브필드**:

| 필드 | 타입 | 비고 |
|------|------|------|
| `state` | String | regular / technical / recovery / off_day |
| `volume_adjustment_pct` | Number | -30 ~ 0 |
| `intensity_cap` | String | low / moderate / high |
| `avoid` | Array | string[] |
| `rationale` | String | |
| `periodization_overlay` | String | |
| `confidence_disclaimer` | String | confidence ≤ low 시 |

**인덱스**: `player_id + date` (unique), `coach_id + date`, `is_stale + coach_id` (stale 재계산 큐용)

### 2.7 prescription_log

| 컬럼 | 타입 | 제약 | 비고 |
|------|------|------|------|
| `daily_summary_id` | String | required | |
| `player_id` | String | required | |
| `coach_id` | String | required | |
| `action` | String | required | accept / modify / reject |
| `note` | String | | 수정/기각 사유 |
| `modified_prescription` | Object | | action=modify 시 변경된 처방 스냅샷 |
| `timestamp` | Date | required | |

**인덱스**: `daily_summary_id`, `player_id + timestamp`, `coach_id + timestamp`

### 2.8 whoop_connection

| 컬럼 | 타입 | 제약 | 비고 |
|------|------|------|------|
| `player_id` | String | required, unique | 선수당 1개 연결 |
| `coach_id` | String | required | |
| `access_token_encrypted` | String | required | at-rest 암호화 필수 (§6.1 건강정보 민감정보) |
| `refresh_token_encrypted` | String | required | |
| `expires_at` | Date | required | access_token 만료 |
| `refresh_expires_at` | Date | | refresh_token 만료 (WHOOP 정책 확인 필요) |
| `scope` | String | | 부여된 OAuth scope |
| `whoop_user_id` | String | | WHOOP 측 user ID |
| `connected_at` | Date | | |
| `last_synced_at` | Date | | |
| `sync_status` | String | default="active" | active / failed / revoked |
| `consecutive_fail_count` | Number | default=0 | 연속 실패 횟수 (백오프 계산) |

**인덱스**: `player_id` (unique), `sync_status + last_synced_at` (동기화 큐용)

### 2.9 csv_upload

| 컬럼 | 타입 | 제약 | 비고 |
|------|------|------|------|
| `coach_id` | String | required | |
| `player_id` | String | | 매핑 완료 후 채움 |
| `upload_date` | Date | required | |
| `csv_type` | String | required | gps / cmj / cmrj / nordic / imtp / forceframe / sprint30m / inbody / lactate / unknown |
| `mapping_version` | String | required | 매핑 프로필 버전 — 아래 §5 참조 |
| `original_filename` | String | required | |
| `file_ref` | String | required | bkend.ai Storage fileId |
| `status` | String | default="pending" | pending / mapped / partial / failed |
| `mapped_record_ids` | Array | | 생성된 test_event 또는 daily_record ID 목록 |
| `unmapped_columns` | Array | | 매핑 실패 컬럼명 보존 (R8 완화) |
| `error_message` | String | | 실패 시 |

**인덱스**: `coach_id + upload_date`, `status`

---

## 3. API Endpoint Spec

> Base URL: `get_context` MCP 도구로 동적 조회. 일반적으로 `https://api-client.bkend.ai/v1`
> 필수 헤더: `x-project-id`, `x-environment`, `Authorization: Bearer {accessToken}`
> 인증: bkend.ai 내장 JWT (coach = `user` 그룹, athlete = `user` 그룹, 세분화는 `coach_id` 필터로)

### 3.1 Player CRUD

| 메서드 | 경로 | 설명 | 권한 |
|--------|------|------|------|
| `GET` | `/data/player` | 선수 목록 (`?filter[coach_id]=...`) | coach |
| `POST` | `/data/player` | 선수 생성 | coach |
| `GET` | `/data/player/{id}` | 선수 상세 | coach / self |
| `PATCH` | `/data/player/{id}` | 선수 수정 (tier_cap 변경 시 tier_cap_history 자동 기록) | coach |
| `DELETE` | `/data/player/{id}` | 소프트 삭제 (`is_active: false`) | coach |

**POST /data/player Request body**:
```json
{
  "coach_id": "...",
  "name": "김민준",
  "dob": "2008-03-15",
  "team": "대전하나시티즌 U18",
  "position": "CM",
  "sport": "football",
  "default_tier_cap": "auto",
  "periodization_model": "TP",
  "sprint_pct_peak_calibration": false
}
```

PATCH `default_tier_cap` 시 서버 사이드(또는 클라이언트)에서 `tier_cap_history`에 변경 레코드를 반드시 생성.

### 3.2 Daily Record CRUD

| 메서드 | 경로 | 설명 |
|--------|------|------|
| `GET` | `/data/daily_record?filter[player_id]=...&filter[date][$gte]=...` | 날짜 범위 조회 |
| `POST` | `/data/daily_record` | 일일 기록 생성 (idempotency_key 필수) |
| `GET` | `/data/daily_record/{id}` | 단건 조회 |
| `PATCH` | `/data/daily_record/{id}` | 블록 단위 부분 업데이트 |

**POST /data/daily_record Request body** (optional block 구조 그대로):
```json
{
  "player_id": "...",
  "coach_id": "...",
  "date": "2026-11-16",
  "idempotency_key": "player123:2026-11-16:uuid-v4",
  "internal_load": {
    "rpe": 7,
    "duration_min": 90,
    "srpe_au": 630,
    "session_type": "field"
  },
  "whoop": {
    "recovery_score": 72,
    "day_strain": 14.3,
    "sleep_performance": 81,
    "hrv_rmssd_ms": 68.5,
    "resting_hr_bpm": 52,
    "respiratory_rate": 15.2,
    "source": "whoop_api"
  }
}
```

**응답**: `409 Conflict` — `idempotency_key` 중복 시. 기존 레코드 ID 반환.

새 `daily_record` POST/PATCH 성공 시 해당 선수·날짜의 `daily_summary.is_stale = true`로 설정 (트리거).

### 3.3 Test Event CRUD

| 메서드 | 경로 | 설명 |
|--------|------|------|
| `GET` | `/data/test_event?filter[player_id]=...&filter[test_type]=...` | 조회 |
| `POST` | `/data/test_event` | 수동 생성 |
| `GET` | `/data/test_event/{id}` | 단건 |
| `PATCH` | `/data/test_event/{id}` | 수정 |
| `DELETE` | `/data/test_event/{id}` | 삭제 |

### 3.4 Schedule Event CRUD

| 메서드 | 경로 | 설명 |
|--------|------|------|
| `GET` | `/data/schedule_event?filter[player_id]=...&filter[date][$gte]=...&filter[date][$lte]=...` | 월 뷰 |
| `POST` | `/data/schedule_event` | 이벤트 생성 |
| `PATCH` | `/data/schedule_event/{id}` | 이동/수정 |
| `DELETE` | `/data/schedule_event/{id}` | 삭제 |

### 3.5 CSV Upload

| 메서드 | 경로 | 설명 |
|--------|------|------|
| `POST` | `/v1/files/presigned-url` | bkend.ai Storage presigned URL 획득 |
| `PUT` | `{presigned_url}` | 파일 바이너리 직접 업로드 |
| `POST` | `/data/csv_upload` | 메타데이터 등록 + 자동 매핑 트리거 |
| `GET` | `/data/csv_upload/{id}` | 매핑 결과 폴링 |

**POST /data/csv_upload Request body**:
```json
{
  "coach_id": "...",
  "player_id": "...",
  "file_ref": "bkend-storage-file-id",
  "original_filename": "DAILY_GPS_DEMO.csv",
  "csv_type": "auto_detect"
}
```

`csv_type: "auto_detect"` 시 §5 헤더 감지 로직 실행. 결과는 `GET /data/csv_upload/{id}` 폴링으로 확인.

### 3.6 Daily Summary

| 메서드 | 경로 | 설명 |
|--------|------|------|
| `GET` | `/data/daily_summary?filter[player_id]=...&filter[date]=...` | 단일 날짜 조회 |
| `GET` | `/data/daily_summary?filter[player_id]=...&filter[date][$gte]=...` | 범위 조회 (그래프용) |

응답이 없거나 `is_stale: true`이면 프론트가 on-demand 재계산 요청 가능.

**On-demand 재계산 (추가 엔드포인트)**:

| 메서드 | 경로 | 설명 |
|--------|------|------|
| `POST` | `/data/daily_summary/compute` | 단일 선수·날짜 즉시 재계산 요청 |

Request body: `{ "player_id": "...", "date": "2026-11-16" }`
응답: `{ "job_id": "...", "status": "queued" }` → 완료 후 `GET /data/daily_summary` 재조회.

ASSUMPTION: bkend.ai는 커스텀 서버리스 함수 또는 외부 compute worker를 지원한다고 가정. 처방 계산 로직(sports-science-advisor §5-§6)은 별도 compute 레이어에서 실행.

### 3.7 Prescription Log

| 메서드 | 경로 | 설명 |
|--------|------|------|
| `POST` | `/data/prescription_log` | 코치 수용/수정/기각 기록 |
| `GET` | `/data/prescription_log?filter[player_id]=...` | 이력 조회 |

**POST /data/prescription_log Request body**:
```json
{
  "daily_summary_id": "...",
  "player_id": "...",
  "coach_id": "...",
  "action": "modify",
  "note": "경기 전날이라 볼륨 추가 감소",
  "modified_prescription": {
    "state": "recovery",
    "volume_adjustment_pct": -40
  },
  "timestamp": "2026-11-16T08:30:00+09:00"
}
```

### 3.8 WHOOP Integration

| 메서드 | 경로 | 설명 |
|--------|------|------|
| `GET` | `/whoop/oauth/start?player_id=...` | OAuth 시작 — WHOOP 인증 URL 반환 |
| `GET` | `/whoop/oauth/callback` | WHOOP redirect 처리 — token 저장 |
| `POST` | `/whoop/sync/{player_id}` | 수동 즉시 싱크 |
| `GET` | `/data/whoop_connection?filter[player_id]=...` | 연결 상태 조회 |
| `DELETE` | `/data/whoop_connection/{id}` | 연결 해제 |

ASSUMPTION: `/whoop/oauth/*` 엔드포인트는 bkend.ai 외부 edge function 또는 별도 proxy 서버로 구현. bkend.ai native OAuth client 기능이 WHOOP을 직접 지원하지 않을 경우.

---

## 4. WHOOP OAuth 플로우

### 4.1 시퀀스 다이어그램

```
코치 브라우저          Strive 서버              WHOOP API
     |                      |                       |
     |─ 선수 프로필에서 ───→|                       |
     |  "WHOOP 연결" 클릭   |                       |
     |                      |─ state = player_id    |
     |←─ 302 Redirect ──────|  + coach_id 서명 토큰 |
     |   to WHOOP Auth URL  |                       |
     |                      |                       |
     |──────────────────────────────────────────→  |
     |   WHOOP 로그인 + 권한 동의 (선수가 직접)       |
     |←─────────────────────────────────────────── |
     |   redirect to /whoop/oauth/callback           |
     |   ?code=AUTH_CODE&state=SIGNED_TOKEN         |
     |                      |                       |
     |──────────────────→  |                       |
     |  GET /whoop/callback |                       |
     |                      |─── POST /token ──────→|
     |                      |   code + client_secret|
     |                      |←── access_token ──────|
     |                      |    refresh_token       |
     |                      |    expires_in          |
     |                      |                       |
     |                      |─ 암호화 후 저장        |
     |                      |  whoop_connection 테이블|
     |←──── 연결 완료 ───── |                       |
     |      화면 표시        |                       |
```

### 4.2 선수 초대 플로우 (코치 → 선수)

1. 코치가 선수 프로필에서 "WHOOP 연결 링크 복사" 클릭
2. Strive 서버가 `state = JWT(player_id + coach_id + exp:1h)` 서명 토큰 생성
3. 선수에게 링크 공유 (카카오톡/SMS 등 외부 채널 — 앱 범위 밖)
4. 선수가 링크 클릭 → WHOOP 인증 → callback → 연결 완료

**Redirect URI 등록**: WHOOP Developer Portal에 `https://{strive-domain}/whoop/oauth/callback` 등록 필요.

### 4.3 Token 생명주기

| 상태 | 처리 |
|------|------|
| `expires_at - now < 5분` | access_token 자동 갱신 (동기화 job 실행 전 체크) |
| refresh_token 만료 | `sync_status = "revoked"`. 선수에게 재연결 요청 (코치 알림) |
| 동기화 연속 실패 3회 | `sync_status = "failed"`. 코치 대시보드에 경고 배지 |
| WHOOP 측 revoke | webhook 또는 401 응답 감지 시 `sync_status = "revoked"` |

**token 저장**: `access_token`, `refresh_token`은 bkend.ai 환경변수 encryption key로 AES-256 암호화 후 저장.

### 4.4 일일 동기화 Job 설계

```
매일 09:00 KST (cron: "0 0 * * *" UTC)
  
  1. whoop_connection 조회
     WHERE sync_status = 'active'
     ORDER BY last_synced_at ASC
  
  2. 각 연결에 대해:
     a. token 유효성 체크 → 필요 시 refresh
     b. WHOOP API GET /v1/cycle (어제 날짜)
        GET /v1/recovery
        GET /v1/sleep
     c. 응답 → daily_record.whoop 블록으로 upsert
        (player_id + date unique key)
     d. daily_summary.is_stale = true 설정
     e. last_synced_at 갱신
  
  3. 실패 시:
     a. consecutive_fail_count ++
     b. 지수 백오프 (다음 시도: 1h, 4h, 24h)
     c. 3회 연속 실패 → sync_status = 'failed' + 코치 알림
  
  4. Rate limit 준수:
     선수 20명 × API 3호출 = 60 호출/일 (§6.2 목표 60 이내)
     호출 간 500ms 딜레이 적용
```

**수동 싱크 엔드포인트**: `POST /whoop/sync/{player_id}`
- 하루 최대 수동 싱크 횟수 제한: **선수당 3회/일** (rate limit 보호)
- 마지막 싱크 후 10분 내 재요청: `429 Too Many Requests`

---

## 5. CSV 자동 매핑 설계

### 5.1 타입 자동 감지 (Detection Heuristics)

파일명 또는 헤더 집합으로 CSV 타입을 자동 감지.

| CSV 타입 | 감지 우선순위 | 감지 규칙 |
|----------|--------------|----------|
| `gps` | 1 | 헤더에 `뛴 거리` 또는 `ACD Load` 또는 `HSR 거리` 포함 |
| `nordic` | 2 | 헤더에 `Max Force` + (`Left` 또는 `Right` 또는 `좌` 또는 `우`) |
| `cmj` | 3 | 헤더에 `Jump Height` 또는 `RSI` 또는 `Contraction Time` |
| `cmrj` | 4 | 헤더에 `CMRJ` 또는 (`CMR` + `Jump Height`) |
| `imtp` | 5 | 헤더에 `Peak Vertical Force` 또는 `Net Force` 또는 `IMTP` |
| `forceframe` | 6 | 헤더에 `Shoulder` + (`IR` 또는 `ER`) 또는 `Forceframe` |
| `sprint30m` | 7 | 헤더에 `Split` + `Cumulative` 또는 `30m` 파일명 |
| `inbody` | 8 | 헤더에 `체지방률` 또는 `체지방량` 또는 `Body Fat` 또는 `BMI` |
| `lactate` | 9 | 헤더에 `Lactate` 또는 `젖산` |

감지 실패 시: `csv_type = "unknown"`, `status = "pending"`, 코치에게 수동 타입 선택 요청.

### 5.2 GPS CSV 한글 헤더 매핑 프로필

`mapping_version: "gps_korean_v1"` — 현장 CSV 기반 (worklog §4 조사 결과)

| CSV 헤더 (한글) | 매핑 대상 필드 | 단위 변환 |
|----------------|--------------|----------|
| `뛴 거리` | `external_load.total_distance_m` | m (그대로) |
| `HSR 거리` | `external_load.hsr_distance_m` | m |
| `Sprint 거리` | `external_load.sprint_distance_m` | m |
| `Sprint 횟수` | `external_load.sprint_count` | 정수 |
| `Medium Acc 횟수` | `external_load.mean_acc_count` | 정수 |
| `Medium Dec 횟수` | `external_load.mean_dec_count` | 정수 |
| `ACD Load` | `external_load.acd_load` | 숫자 |
| `분당 뛴 거리` | `external_load.peak_velocity_kmh` 아님, 별도 필드로 | m/min |
| `최고 속도 (km/h)` | `external_load.peak_velocity_kmh` | km/h |
| `세션 시간` / `총 시간` | `external_load.session_duration_min` | min |

ASSUMPTION: 컬럼 순서 변경에 대응 — 헤더 이름으로만 매핑, 순서 무관 (§9 R8 완화).

### 5.3 VALD CSV 헤더 매핑 프로필

`mapping_version: "vald_english_v1"` — VALD 출력 포맷 기준

**Nordic (`vald_nordic_v1`)**:

| CSV 헤더 | 매핑 대상 |
|----------|----------|
| `Left Max Force (N)` | `raw_data.left_max_force_n` |
| `Right Max Force (N)` | `raw_data.right_max_force_n` |
| `Left RFD 50ms (N/s)` | `raw_data.left_rfd_50ms` |
| `Right RFD 50ms (N/s)` | `raw_data.right_rfd_50ms` |
| `Left Impulse (N·s)` | `raw_data.left_impulse_ns` |
| `Right Impulse (N·s)` | `raw_data.right_impulse_ns` |

**CMJ (`vald_cmj_v1`)**: `Jump Height (cm)`, `RSI-mod`, `Contraction Time (ms)` → `raw_data.*`

**IMTP (`vald_imtp_v1`)**: `Peak Vertical Force (N)`, `Net Force 100ms (N)`, `Net Force 200ms (N)`, `Impulse (N·s)` → `raw_data.*`

### 5.4 Mapping Version 전략

```
mapping_version 형식: "{csv_type}_{language}_{version}"
  예: gps_korean_v1, vald_nordic_v1, vald_cmj_v1

버전 관리:
  - 현장 CSV 헤더가 변경되면 새 버전 프로필 추가 (예: gps_korean_v2)
  - 구 버전 프로필은 삭제하지 않고 보관 (기존 upload 재처리 가능)
  - csv_upload.mapping_version 필드로 어떤 프로필로 매핑됐는지 추적

매핑 실패 처리:
  - 알 수 없는 컬럼 → csv_upload.unmapped_columns[]에 보존
  - 필수 컬럼 누락 시 → status = 'partial' + 코치에게 경고
  - 전체 매핑 실패 시 → status = 'failed'
```

---

## 6. Daily Summary Compute Job

### 6.1 실행 아키텍처

```
트리거 1 — 일일 cron (매일 02:00 KST):
  모든 활성 선수의 전일(YYYY-MM-DD) daily_summary 계산
  순서: WHOOP 싱크(09:00) 이전이므로, 02:00 cron은 전일분 처리
  
  ASSUMPTION: cron 실행 순서: 02:00 compute → 09:00 WHOOP 싱크 → 09:05 compute(WHOOP 반영)

트리거 2 — 데이터 변경 시 (is_stale 플래그):
  daily_record POST/PATCH 성공 → daily_summary.is_stale = true
  이후 on-demand 재계산 요청 또는 다음 cron에서 처리

트리거 3 — 수동 (코치 "지금 계산" 버튼):
  POST /data/daily_summary/compute → 즉시 큐 처리
```

### 6.2 계산 단계

```
단계 1: 입력 수집
  - daily_record (대상 날짜)
  - daily_record 과거 28일 (ACWR chronic window)
  - 최근 test_event 30일 (test_fitness_index용, Q11)
  - schedule_event (D-day/D+1 체크)
  - player 마스터 (default_tier_cap, periodization_model)

단계 2: Tier 자동 판정 (sports-science-advisor §4.5.2)
  - external_load, whoop, test_event, internal_load 블록 존재 여부 체크
  - default_tier_cap 초과 시 cap으로 하향

단계 3: 부하 지표 선택 (§4.5.3 폴백 체인)
  - T1: GPS acd_load (또는 hsr+sprint 가중합) → primary
  - T2: WHOOP Day Strain 매핑 공식 적용 (§5.3: (day_strain/21)×100×(duration_min/60))
  - T3-T4: sRPE

단계 4: 복합 지표 계산 (§5.3)
  - ACWR Rolling (7:28일)
  - ACWR EWMA (α_A=2/8, α_C=2/29) → 처방 룰 입력
  - Monotony (7일 평균/7일 SD)
  - Strain (7일 총부하 × Monotony)
  - HRV ln-RMSSD baseline (28일 평균)
  - T2 Dual ACWR 불일치 체크 (>30% 경고)

단계 5: 플래그 평가 (§6.2 — Tier별 활성 룰셋)
  - 각 플래그 임계값은 coach 설정 테이블에서 조회 (§6.5 참조)
  - 의료진 상담 트리거: 7일 중 danger 3회 OR 통증 1회 (Q8)

단계 6: 처방 생성 (§6.1-§6.4)
  - ACWR 구간 분류 → 1차 처방 state
  - 다변량 플래그 → 처방 다운그레이드
  - periodization_overlay: player.periodization_model + 요일 매핑
  - schedule_event D-day/D+1 → 저부하 오버라이드

단계 7: 저장
  - daily_summary upsert (player_id + date unique)
  - compute_version = 현재 공식 버전 태그
  - computed_at = now()
  - is_stale = false
```

### 6.3 Idempotency 및 실패 처리

| 상황 | 처리 |
|------|------|
| 동일 선수·날짜 중복 compute | upsert — 기존 레코드 덮어씀 |
| 과거 28일 데이터 부족 | ACWR = null, confidence 하향 |
| compute 중 오류 | `is_stale = true` 유지, 오류 로그, 다음 cron에서 재시도 |
| 공식 버전 변경 | `compute_version` 불일치 레코드를 일괄 `is_stale = true`로 표시 → 재계산 |

### 6.4 Coach 설정 테이블 (플래그 임계값)

ASSUMPTION: 별도 `coach_settings` 테이블 또는 player_settings로 임계값 저장. compute job이 이 테이블에서 임계값을 읽어 처방 룰 적용.

| 설정 키 | 기본값 | 범위 | 비고 |
|---------|-------|------|------|
| `flag_duration_days` | 3 | 1-7 | HRV 연속 N일 (Q7) |
| `nordic_imbalance_pct` | 10 | 5-20 | L/R 불균형 임계 (Q9) |
| `danger_consec_for_medical` | 3 | 1-7 | 의료진 상담 트리거 (Q8) |

---

## 7. 오프라인 큐 (Offline Write Queue)

### 7.1 아키텍처

선수 모바일/웹 앱에서 네트워크 단절 시 입력 보존. PWA 수준 (PRD §1.3).

```
클라이언트 (브라우저 localStorage / IndexedDB)
  ↓ 네트워크 복원 시 자동 flush
서버 POST /data/daily_record (idempotency_key 포함)
  ↓ 409 Conflict = 이미 있음 (무시)
  ↓ 201 Created = 성공 → 로컬 큐에서 제거
```

### 7.2 Idempotency Key 전략

```
형식: {player_id}:{date}:{submission_uuid}

예: "player_abc123:2026-11-16:550e8400-e29b-41d4-a716-446655440000"

규칙:
  - submission_uuid = 클라이언트에서 UUID v4 생성 (오프라인에서도 가능)
  - date = 입력 시점의 선수 로컬 날짜 (Asia/Seoul 기준)
  - 동일 player_id + date라도 submission_uuid가 다르면 별도 제출로 취급
  - 서버에서 idempotency_key unique 인덱스로 중복 차단 → 409 반환
  
중복 처리 흐름:
  - 클라이언트가 409 받으면: 로컬 큐 항목 "submitted" 표시 후 제거
  - 클라이언트가 201 받으면: 로컬 큐 항목 제거
  - 타임아웃/연결 끊김: 로컬 큐 유지, 재시도 (지수 백오프)
```

### 7.3 큐 플러시 정책

| 조건 | 동작 |
|------|------|
| 앱 온라인 복귀 감지 | 큐 항목 순서대로 flush (FIFO) |
| 플러시 중 개별 항목 실패 | 최대 3회 재시도 후 "수동 확인 필요" 표시 |
| 큐 항목 최대 보관 | 7일 (그 이후는 "오래된 입력" 경고 후 삭제) |
| 동일 날짜 재입력 | PATCH — 기존 레코드 업데이트 (새 submission_uuid 아님) |

---

## 8. Row-Level Security (RLS) 설계

MVP는 코치 1인이지만, 멀티 코치 확장 대비 (`coach_id` 모든 테이블 포함).

| 테이블 | 읽기 권한 | 쓰기 권한 |
|--------|----------|----------|
| `player` | coach (본인 coach_id), athlete (본인만) | coach |
| `daily_record` | coach, athlete (본인만) | coach + athlete (본인 기록) |
| `daily_summary` | coach, athlete (본인만) | 시스템(compute job)만 |
| `test_event` | coach, athlete (본인만) | coach |
| `schedule_event` | coach, athlete (본인만) | coach |
| `prescription_log` | coach | coach |
| `whoop_connection` | coach, 시스템 | 시스템 (OAuth callback) |
| `csv_upload` | coach | coach |
| `tier_cap_history` | coach | 시스템 (player PATCH 트리거) |

bkend.ai RBAC: coach = `user` 그룹 + `coach_id` 필터. athlete = `user` 그룹 + `self` 정책 (`createdBy` 또는 `player_id = auth.userId`).

ASSUMPTION: bkend.ai의 `self` RBAC 그룹은 `createdBy` 필드 기반. 선수가 본인 `daily_record`만 읽도록 하려면 `player_id = auth.userId` 패턴이 추가로 필요. 선수 계정은 bkend.ai 인증을 통해 별도 가입하고, `player.user_account_id` 필드로 연결.

---

## 9. Open Questions — 타 트랙에 반환

| # | 질문 | 대상 트랙 | 필요 이유 |
|---|------|----------|----------|
| **B1** | WHOOP Developer Portal 접근 권한 및 `client_id` / `client_secret` 발급 여부 | PM / 사용자 | OAuth 플로우 구현 전 필수. WHOOP Developer 가입 + 앱 등록 + 승인 대기 기간 존재 |
| **B2** | Strive 서비스 도메인 확정 여부 | PM / 프론트 | WHOOP redirect_uri 등록에 필요. 미확정 시 `localhost` + staging URI 임시 등록 |
| **B3** | Daily summary compute 실행 환경 | PM / bkend.ai 플랜 | bkend.ai가 cron job / serverless function을 지원하는지 확인 필요. 미지원 시 외부 worker(AWS Lambda, Supabase Edge Function 등) 필요 |
| **B4** | 선수 계정 인증 방식 | PM / 프론트 | 선수가 별도 계정으로 로그인해야 하는지, 코치가 대신 입력하는지 확인 필요. 선수 자가입력(오프라인 큐)이 MUST인 경우 선수 계정 필수 |
| **B5** | GPS CSV 선수 매핑 방법 | PM / 코치 | 하나의 GPS CSV 파일이 단일 선수인지, 팀 전체인지. 팀 전체면 파일 내 선수 식별 컬럼이 필요 |
| **B6** | `whoop.duration_min` 결측 처리 (Q13 폴백) | 스포츠 과학 | WHOOP Day Strain → ACWR 매핑 시 duration_min이 없으면 "60분 가정 + confidence 1단계 하향" (§5.3). 이 fallback이 compute job의 confidence 계산에 얼마나 자주 발생할지 추정 필요 |
| **B7** | test_fitness_index 가중치 테이블 | 스포츠 과학 | CMJ·Nordic·30m·IMTP·FMS·인바디 각각의 z-score 가중치 정의 필요 (Q11 월별 체력 base 계산용). §5.3에 "z-score 가중합"만 명시, 가중치 미정 |
| **B8** | bkend.ai Storage presigned URL 파일 크기 제한 | bkend.ai | 대형 GPS CSV(시즌 전체 묶음)가 20MB 초과 가능성. multipart upload 필요 여부 확인 |

---

## 부록: bkend.ai 구현 체크리스트

| 항목 | MCP 도구 | 비고 |
|------|----------|------|
| 프로젝트 생성 | `backend_project_create` | Strive Athlete Monitor |
| 환경 생성 | `backend_env_create` | dev, staging, prod |
| 테이블 9개 생성 | `backend_table_create` × 9 | §2 스키마 순서대로 |
| 인덱스 생성 | `backend_index_manage` | §2 인덱스 목록 참조 |
| RBAC 설정 | bkend console | coach/athlete 그룹 분리 |
| Storage 설정 | bkend console | CSV 파일 업로드용 버킷 |
| .mcp.json 설정 | 로컬 파일 | `type: http, url: https://api.bkend.ai/mcp` |

---

*이 문서는 bkend.ai BaaS 기반 설계 문서입니다. 공식 구현 순서: 테이블 생성 → WHOOP OAuth proxy → compute worker → 프론트 연결.*
