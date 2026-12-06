# 알파 파일럿 체크리스트 — 16세 소집 훈련

> 작성일: 2026-12-03 · 소집 예정: 2026-12 둘째주 (정확한 요일 확정 필요)
> 선수: 22명 · GPS: Catapult / Playertek · 디바이스: iOS + Android 혼재
> 과거 테스트 데이터: 코치 제공 가능 / 당일 테스트는 하지 않음

이 문서는 **다음 소집 때마다 재사용** 할 수 있도록 작성됨. 체크박스는 세션마다 복사·클리어.

---

## 🔴 블로커 — 먼저 확인

### B1. TestFlight Beta Review 승인 여부
- [ ] App Store Connect 접속 → TestFlight 탭 → 심사 상태 확인
- **대응**:
  - ✅ 승인됨 → 외부 테스터 그룹에서 **Public Link** 복사 → 선수 온보딩 가이드에 삽입
  - ❌ 거절/수정 요청 → 사유 확인 후 재제출 (평균 1-2일)
  - ⏳ 심사 중 → Android 선수 PWA 가이드 먼저 완성, iOS 는 승인 후 뿌리기
- **소요**: 2분 (확인) / 거절 시 1~2시간 대응

### B2. Catapult vs Playertek 중 뭐 + CSV 샘플 1개
- [ ] 실제 장비 모델 확인 (Catapult Vector S7? Playertek Pod?)
- [ ] 임의 세션의 CSV export 1개 공유 (`data/samples/gps-<vendor>-<date>.csv`)
- **대응**: 샘플 받으면 `packages/analysis/src/csv/gps-parser.ts` 에 헤더 매핑 추가 (평균 1-2시간)
- **왜 중요**: 벤더 포맷마다 열 이름/단위/소수점이 완전히 다름. 추측 금지 — 샘플 우선.

### B3. 소집 일시 + 장소
- [ ] 정확한 날짜/시간 (예: 2026-12-09 수 14:00)
- [ ] 장소
- [ ] 세션 유형 (훈련인지 평가 경기인지)
- **대응**: `match_schedule` 또는 `training_plan` 에 미리 insert → 선수 앱에 자동 D-day 노출
- **소요**: SQL 5분

---

## 🟡 데이터 셋업 — 금주 중

### D1. 선수 22명 일괄 등록 SQL
- [ ] 선수 ID 규칙 확정 (예: `U16-01` ~ `U16-22` / 이니셜 / 등번호 기반)
- [ ] 팀 ID 확정 (현 `fc-strive` 재사용? 아니면 `u16-select`?)
- [ ] 선수 명단 입력 (이름, 포지션, 생년월일, 연락 이메일)
- [ ] `supabase/seed-pilot-roster.sql` 생성:
  - `players` 22 row
  - `player_configs` 기본값 (Tier 자동판정에 맡기므로 최소만)
  - `team_members` 22 row (role=player)
- [ ] Supabase SQL Editor 적용 → 조회 확인
- **소요**: 30분~1시간 (명단 받으면)

### D2. 과거 테스트 데이터 import
- [ ] 코치에게서 과거 테스트 데이터 받기 (엑셀/Google Sheets)
- [ ] 포맷 통일: `(player_id, test_date, test_type, value, unit)` 열 구조
- [ ] 변환 스크립트 `scripts/import-past-tests.ts` 또는 수동 SQL
- [ ] `test_events` 에 insert → `get_latest_test_snapshots` RPC 로 확인
- **테스트 유형**: Nordic / CMJ / Yo-Yo / Sprint — 어느 걸 몇 년치 받을 수 있는지 사전 질의
- **소요**: 1~2시간

### D3. Catapult/Playertek 파서 확장
- [ ] B2 블로커 해제 후 샘플 보고 헤더 매핑
- [ ] `packages/analysis/src/csv/gps-parser.ts` 에 vendor case 추가 (현재 10 CSV 시나리오)
- [ ] 단위 통일: 거리(m), 속도(m/s 또는 km/h), HSR/Sprint 임계값
- [ ] 테스트 fixture `__tests__/fixtures/gps/<vendor>-sample.csv` + unit test
- **소요**: 2~3시간 (샘플 받으면)

---

## 🟢 선수 온보딩 — 훈련 2~3일 전

### O1. iOS 선수 온보딩 가이드 (한글 1페이지)
- [ ] TestFlight 승인 전제 (B1)
- [ ] 1페이지 PDF/이미지:
  1. TestFlight 설치 (App Store 에서)
  2. 초대 링크 클릭 → Strive Monitor 설치
  3. 코치가 공유한 이메일/비번으로 로그인
  4. Health 권한 전부 허용
  5. "자동 동기화" 토글 ON
- **소요**: 30분 (디자인 포함)

### O2. Android 선수 온보딩 가이드
- [ ] 선수 PWA (`frontend/player-form.html`) URL 공유
- [ ] 1페이지 PDF/이미지:
  1. Chrome 으로 URL 접속
  2. 메뉴 → "홈 화면에 추가" (앱처럼 설치)
  3. 로그인
  4. 매일 저녁 하루 요약 입력 (RPE, 수면, 통증)
- [ ] Galaxy Health / Samsung Health → Health Connect 경로는 **베타**. 지금은 **수동 입력 중심**
- **소요**: 30분

### O3. 22명 로그인 계정 생성
- [ ] Supabase Dashboard → Authentication → Add user (bulk 또는 하나씩)
- [ ] 또는 Admin SQL 로 `auth.users` + `team_members` 매핑 자동화
- [ ] 초기 비밀번호: 공통값 (예: `strive2026!`) → 첫 로그인 후 변경 유도 안내
- [ ] 선수 이메일 수집 (D1 과 함께)
- **소요**: 1~2시간

---

## 🔵 당일 코치 운영 — 훈련 전날 준비

### C1. GPS CSV 업로드 UI
- [ ] 코치 대시보드 PERSONAL DATA 또는 GPS DATA 탭에 **📂 GPS CSV 업로드** 버튼
- [ ] 선수 매칭 모달 (벤더 식별된 선수 이름 ↔ 우리 player_id)
- [ ] 미리보기 → 확정 → `daily_inputs.payload.gps` 로 저장
- [ ] 벤더 CSV 내 "선수 이름" 이 우리 player_id 와 다르면 **매핑 테이블** 저장 (다음부터 자동)
- **소요**: 2~3시간

### C2. 훈련 세션 일괄 로깅
- [ ] 22명 각각 세션 입력은 느림 → 팀 공통 설정 모달
  - 세션 유형 (훈련/회복/휴식) · 총 duration · 공통 세션 노트
- [ ] 선수별 입력은 **RPE 만** (스마트폰으로 코치가 돌면서 입력 또는 선수 자가 입력)
- **소요**: 2시간

### C3. 당일 체크리스트 (출력물)
- [ ] 훈련 전: 선수 로그인 ✓ · GPS pod 수령 ✓ · 선수 상태 체크 (통증/부상)
- [ ] 훈련 중: GPS pod 작동 모니터링
- [ ] 훈련 후: CSV export ✓ · 업로드 ✓ · 파이프라인 실행 ✓ · AI 리포트 확인 ✓
- [ ] 저녁: 선수 자가 입력 리마인드 (단체 톡)
- **소요**: 30분 (출력물 디자인)

---

## 선택 — 있으면 좋음

- **S1. 코치 노트/코멘트** — 선수별 세션 코멘트 저장 기능 (다음 소집 때 참조)
- **S2. 팀 주간 리포트 자동 생성** — 소집 후 AI 가 팀 요약 리포트 markdown 생성
- **S3. Garmin / Galaxy 통합** — Health Connect 경유. 베타 작업.

---

## 교훈 / 반복 패턴 (다음 소집 때 재참조)
- *(소집 후 발견한 운영 이슈 · 센서 문제 · UI 개선점 등 여기 축적)*

---

## 관련 파일
- GPS parser: `packages/analysis/src/csv/gps-parser.ts`
- 선수 셋업 SQL: `supabase/seed-alpha.sql` (기존), `supabase/seed-pilot-roster.sql` (신규 예정)
- 테스트 이벤트: `supabase/schema.sql` · `test_events` 테이블
- iOS 앱: `apps/strive-sync-ios/`
- 선수 PWA: `frontend/player-form.html`
- 코치 대시보드: `frontend/coach-dashboard.html`
