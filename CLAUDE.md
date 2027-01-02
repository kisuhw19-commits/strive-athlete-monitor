# Strive Athlete Monitor: Claude 작업 안내

축구 선수의 훈련 부하·컨디션·부상 리스크를 모니터링하는 시스템. 화면 브랜드는 SH PERFORMANCE LAB, 앱 이름은 Strive Monitor.
기준: 2026-12-22, 커밋 `f6a8eee`. README.md는 2026-11-24 기준이라 현재 상태는 이 문서와 `git log`를 우선한다.

## 작업 규칙

1. **기준은 GitHub `main`이다.** 시작할 때 `git fetch` 후 최신 `main`인지 확인한다. 코드를 고치는 곳은 한 번에 한 군데다(아래 "작업하는 곳").
2. 요청받은 웹 화면 수정은 시험을 통과하면 바로 `main`에 푸시한다. 시험에서 문제가 나오면 푸시하지 않고 먼저 알린다.
3. 아래는 진행 전에 승인받는다: 데이터 삭제, 로그인·권한 변경, DB 수정, 요청 범위 밖의 파일 변경. DB SQL은 소유자가 Supabase SQL Editor에서 실행하고, 보안 관련 SQL은 실행이 끝난 뒤 푸시한다.
4. `git add .` / `git add -A` 금지. 파일을 하나씩 지정한다. **이 저장소는 공개다.**
5. 비밀번호, service_role 키, API 키, 선수 실명·건강 데이터를 코드·문서·명령어 인자에 넣지 않는다. 비밀값은 `.env.local`이나 Supabase/GitHub Secrets에만 둔다.
6. **iPhone 앱을 고치면 안드로이드 앱에도 같은 내용을 함께 넣는다.** 소유자는 안드로이드를 직접 확인하지 않으므로 `ScreenTest.kt`·`LogicTest.kt` 에 시험을 더하고 빌드까지 확인한다. 빌드 번호(`versionCode`)도 iPhone과 맞춘다. 한쪽만 할 수 있는 기능이면 이유를 알린다.
7. 소유자는 피지컬 코치이고 개발 초보다. 한국어 존댓말로, 무엇이 달라지는지 결과부터 설명한다.
8. **작업 상태는 프로젝트 문서 `claude/00-strive-작업-현황판.md` 하나로 관리한다**(2026-12-31, 소유자). 이 저장소에는 두지 않는다.
   - 시작하기 전에 읽는다. 표에 없는 요청은 한 줄을 더한다.
   - 적용하면 그날 바로 상태, 커밋 번호, 남은 것을 고친다. 일부만 했으면 "3 일부"다. 앱 작업은 빌드 번호를 적고, 스토어에 올리기 전에는 "선수에게 보임"이라고 쓰지 않는다.
   - 소유자가 할 일이 생기거나 끝나면 맨 위 표를 고친다. "5 확인"은 소유자가 직접 보았거나 실제 기록으로 확인했을 때만 쓴다.
   - 다른 파트도 고치므로 고치기 직전에 다시 읽고 바꿀 줄만 고친다. 선수 이름과 건강 정보는 적지 않는다.
   - 프로젝트 문서를 열 수 없는 곳(Mac의 클로드 코드 등)에서는 시작할 때 소유자에게 현황판의 그 줄과 요청서를 붙여 달라고 하고, 끝나면 현황판에서 바꿀 줄을 그대로 복사할 수 있게 답변에 적는다.

## 작업하는 곳

대화(claude.ai 프로젝트)와 Mac의 클로드 코드 어느 쪽에서든 이어서 할 수 있다. 두 곳에서 동시에 고치지 않고, 옮기기 전에 하던 일을 `main`이나 GitHub 브랜치에 올린다.

| | 대화(클라우드) | Mac의 클로드 코드 |
|---|---|---|
| 코드 | 자기 복사본에서 고치고 푸시한다. 소유자의 Mac 폴더는 고치지 않는다 | `~/Desktop/strive-athlete-monitor`에서 바로 고친다. 시작할 때 `git status`가 깨끗한지 보고 `git pull --ff-only origin main` |
| 앱 확인 | `claude/app-check`로 GitHub에서 빌드 | Mac에서 직접 빌드하고 iPhone 시뮬레이터로 화면을 본다. 안드로이드 시험은 `./gradlew :app:testDebugUnitTest` |
| 앱 올리기 | 소유자에게 Mac 명령을 준다 | APK 만들기와 Release 올리기는 소유자가 시키면 직접 한다. TestFlight 올리기(Archive → Distribute)는 소유자가 Xcode에서 한다 |
| 함수 배포 | Supabase 연결로 배포 | `supabase functions deploy <이름> --project-ref <구단 또는 센터>`. 배포 전에 어느 쪽인지 밝히고 승인받는다 |

- Mac에서 `xcodegen generate`를 돌리면 `project.yml`의 빈 `DEVELOPMENT_TEAM`이 서명 팀을 지운다. 돌린 뒤 `git diff`로 `project.pbxproj`의 팀 값 두 줄이 남아 있는지 보고, 지워졌으면 되돌린다.
- DB를 바꿀 때: 시험용 DB에서 함수 본문의 `md5(regexp_replace(prosrc,'\s+','','g'))`를 구해 적용 SQL 끝의 `do` 블록에서 비교한다. 다르면 예외를 내서 전부 취소되게 한다.
- SQL 시험은 로컬 PostgreSQL(17 권장)에서 `PGHOST`·`PGPORT`·`PGUSER`를 정하고 돌린다. Mac에 없으면 GitHub의 `DB install check`·`Center check`로 확인한다.
- 아직 `main`에 넣지 않은 브랜치: `training-notify`(코치 웹의 GPS 업로드 알림. 선수들이 63을 받은 뒤 소유자가 켜 달라고 하면), `personal-activity`(08번 개인 운동. DB 승인 뒤).
- 선수 공지 이미지는 `qa/guide/notice.py`, 설치 안내 확인과 PDF는 `qa/guide/check.py`로 만든다.

## 구조

| 경로 | 역할 |
|---|---|
| `frontend/` | 빌드 없는 HTML/JS. 화면마다 파일 하나 |
| `supabase/*.sql` | 테이블, RLS, RPC. 기능별 파일 (마이그레이션 번호 없음) |
| `supabase/functions/` | Deno Edge Functions: AI 질의·처방, 푸시, WHOOP, 팀 테마 |
| `apps/strive-sync-ios/` | SwiftUI 앱. HealthKit, WHOOP, GPS |
| `apps/strive-sync-android/` | Kotlin Compose 앱 + `wear/`. Health Connect, FCM |
| `packages/formulas/` | 순수 계산 공식 (ACWR, sRPE, HRV 등) |
| `packages/analysis/` | 일일 분석, 처방, CSV 파싱, 파이프라인 |
| `agents/sports-science-advisor.md` | 공식·임계값의 단일 기준 문서 |
| `qa/fixtures/*.yaml` | 공식·처방 회귀 테스트 기준값 |
| `center/` | 퍼포먼스 센터용(메인 세션 담당). DB·계정을 구단용과 나눈다. 구단용 운영 DB에 `center/supabase/*.sql`을 실행하지 않는다. 화면은 GitHub Pages로 공개돼 있다(`center/index.html`, 2026-12-28 소유자 승인). 센터용 DB(`sh-center`)에 연결돼 있어 로그인해야 회원이 보이고, 주소 끝 `?demo`는 가상 회원 연습용이다. **`center/config.js`의 주소와 키를 바꾸는 일은 소유자 승인 뒤에만 한다.** 안내는 `center/README.md`, 시험은 `bash center/supabase/check.sh` |
| `apps-script/` | 구글 시트 웰니스 → Supabase 동기화 |
| `.github/workflows/` | 파이프라인 매시간(전체 선수, 어제+오늘), WHOOP 수동 재수집. GitHub 예약은 수 시간 늦게 돌 수 있음. `app-check.yml`: 두 앱 빌드 확인 |

데이터 흐름: 앱·폼·시트·GPS CSV → Supabase RPC → `daily_inputs` → 파이프라인 → `daily_reports` → 코치 대시보드.

### 화면 파일

- `coach-dashboard.html`: 코치 메인 (약 14,690줄)
- HOME 맨 위 "오늘"(`#dayCard`): 스태프 미팅용 요약. 날짜·MD·다음 경기는 `renderHomeToday()`, 부상·통증과 컨디션 조절 검토는 `morning-check.js`의 `summary()`가 채운다. **제안만 한다. 훈련 인원 확정·참가 명단·선수 알림은 만들지 않는다**(2026-12-26, 소유자).
- `home-calendar.js`: HOME 오른쪽 "이번 달 일정"(`#hcCard`, 1100px 이하에서는 오늘 요약 아래). 날짜를 누르면 펼쳐진다. **오늘 훈련 상세는 여기에만 둔다**(2026-12-28, 소유자). 불러오기는 `loadHomeWeekly()`·`loadHomeCal()`, 오늘 색은 `theme-colors.js`의 `--th-today-bg`·`--th-today-on`. 시험은 `bun test ./frontend/tests/home-calendar.test.ts`
- `week-entry.js`·`week-entry.css`: TRAINING "주간 일정 넣기"(한 주를 유형·시작·내용·장소로 한 번에 저장, 2026-12-31, 소유자). 저장된 일정은 보여주기만 한다. 비워 둔 날은 체크했을 때만 휴식으로 저장한다(휴식은 ACWR 부하 0). 한 주를 한 묶음(`group_id`)으로 만들지 않고 여러 명에게 넣은 같은 줄끼리만 묶는다. 경기와 훈련은 표가 달라 id를 화면에서 먼저 만들고, 한쪽이 실패하면 그 id로 되돌린다. **훈련·기타의 장소는 `description`의 `📍 장소` 줄**이며 `StriveRange.place`·`withPlace`로 읽고 쓴다. 시험은 `bun test ./frontend/tests/week-entry.test.ts`
- `morning-check.js`: HOME "아침 컨디션 확인". 신호 조합으로 먼저 확인 / 확인 / 참고 / 이상 없음 / 응답 없음을 나누며 훈련을 결정하지 않는다. HOME "훈련 부하 확인"은 `load_check`만 보여주는 별도 카드(`loadHomeLoad()`). `daily_inputs`를 직접 읽고 자동 분석을 기다리지 않는다. **기기 값은 공통 숫자(6시간, +7회)가 아니라 본인 평소와 본인 흔들림으로 본다**(`usual()`, 최근 7일을 뺀 앞선 28일. 2026-12-28, 소유자). 서서히 나빠지는 것은 `drift()`가 한 달 전, `longTerm()`이 지난 6개월 중앙값과 비교해 "참고"에 올린다(6개월 기록은 `loadOld()`가 수면·심박만 하루 한 번 읽는다). 기록 14일 전에만 `earlySleep()`이 이틀 연속 6시간 미만을 "참고"로 알린다. 기준은 명세 §6.2.1, 시험은 `bun test ./frontend/tests/morning-check.test.ts`
- `training-log.js`: 훈련일지 사진(TRAINING 훈련 입력 창에서 최대 5장, 하루 일정에만). 비공개 버킷 `training-logs`의 `{team_id}/{uuid}.jpg`, 경로는 `training_plan.log_paths`(`supabase/training-log.sql`). 올리면 그 훈련이 보이는 선수의 앱에 바로 보인다. **공개 시점·열람 확인은 만들지 않는다**(2026-12-26, 소유자). 앱은 iPhone `Views/PlayerScheduleView.swift`와 안드로이드 `ui/TrainingLog.kt`가 같은 동작
- `session-hr.js`: 활동별 심박 구간. PERSONAL DATA 표의 RPE 아래 ZONE 5~0(시간과 비율, 접기 가능)과 선수 상세 카드. 표는 드롭다운에서 고른 운동 한 종류만 보여주고 다른 종류끼리 합치지 않는다. **종류는 WHOOP에 적힌 것만 쓰고 추측하지 않는다**(없으면 "종류 미확인", 2026-12-28, 소유자). 새 종류 이름은 `SPORT`·`GYM`에 추가한다. 표는 `session_heart_rates`(`supabase/session-heart-rate.sql`, 활동 1건 = 1줄), 저장은 `whoop-daily-pull`만 한다. **참고용 표시만 하고 ACWR·처방·아침 확인에 쓰지 않는다.** 기록 없음(—)과 0초(0'00")를 구분한다. 시험은 `bun test ./frontend/tests/session-hr.test.ts`
- `gps-report.js`·`gps-report.css`: PHYSICAL > GPS > REPORT(데일리·위클리 A4, PDF는 브라우저 인쇄). 저장된 `gps_sessions`와 일정을 **읽기만 한다.** 계산(골키퍼 제외, 분당 거리 = 총거리 ÷ 총시간)은 데일리와 위클리가 `average()` 하나를 함께 쓴다(2026-12-29, 소유자). 위클리는 월~일 고정, 항상 A4 세로 한 장. MD 규칙은 `mdRank`와 같다. 세션 CSV, 창에 적은 글, 지표 설정은 아직 DB가 아니라 브라우저(`strive-gps-report:<팀>`)에만 있다. 컨디션·통증·RPE는 넣지 않는다. 시험은 `bun test ./frontend/tests/gps-report.test.ts`
- `fit.css`·`fit.js`: 화면 크기 맞춤. 어떤 크기에서도 글과 버튼이 잘리지 않는다. 숫자 표만 안에서 옆으로 민다(2026-12-31, 소유자). 화면을 고치면 `qa/fit-audit.js`로 320~1366px과 휴대폰 가로를 확인한다. GPS 차트(MATCH, PERIODISATION)는 범례를 위쪽 가운데에 두고 Y축 값 대신 점 위에 값을 쓴다(2026-12-31, 소유자)
- `home-app.js`: 두 대시보드 공통(홈 화면에 저장해 앱처럼 쓴다. 코치용 앱은 만들지 않는다, 2026-12-30, 소유자). 다시 열 때 새 화면을 불러온다. 같은 버전으로는 한 번만 자동으로 새로고침한다. 화면을 저장하는 대시보드용 서비스 워커는 만들지 않고(알림용 `notify-sw.js` 두 개만 예외), `sw.js`에는 선수용 파일만 둔다. 설정 파일은 `dashboard.webmanifest`·`center/center.webmanifest`이고 선수용 `manifest.webmanifest`와 섞지 않는다
- 센터 홈은 이름 | 포지션 | 상태만 보이고 누르면 한 명만 펼쳐진다(2026-12-31, 소유자). 점수는 `center/condition-score.js`(자동 생성). `score.ts`를 고치면 `bun center/tools/build-condition-score.ts`로 다시 묶는다
- 센터의 운동 요청·AI 처방(2026-12-31, 소유자. 앱은 빌드 58): 회원이 앱에서 요청하면 홈 맨 위와 회원 차트에 보이고 코치 휴대폰으로 알림이 간다. **AI는 코치가 "초안 만들기"를 누를 때만 부르고, 코치가 보내야 회원에게 간다.** 넣을 수 있는 운동은 `suggest.js`의 `cutBy`가 정하고 AI는 그 안에서만 고른다. 무게는 AI가 정하지 않는다. 함수는 `supabase/functions/center-prescribe`(규칙은 `plan.ts`)이고 **센터 프로젝트에만 배포한다.** `suggest.js`·`member.js`·`morning-check.js`를 고치면 `center-prescribe`도 다시 배포한다. SQL은 `center/supabase/06-requests.sql`
- **운동 요청·코치 알림·운동 도착 알림은 구단용과 센터용이 같은 것을 쓴다**(2027-01-01, 소유자. 앱은 빌드 58). SQL은 `supabase/workout-requests.sql`(센터는 그 뒤에 `center/supabase/06-requests.sql`), 함수는 `workout-push`(두 프로젝트에 모두 배포). 요청이 와도 AI를 부르지 않고, 코치가 저장하거나 보내야 선수에게 간다. 도착 알림은 구단은 `workout_prescriptions`, 센터는 `workouts`에 저장될 때 트리거가 부르며 5분에 한 번이다. 요청 글은 코치에게만 보인다(구단 관계자·의무 트레이너 제외). 알림에는 이름만 넣고 요청 글·운동 내용·건강 정보는 넣지 않는다. 시험은 `python3 supabase/install/workout-requests-check.py`
- 알림 켜기는 `frontend/notify.js` 공통(iPhone은 홈 화면에 저장한 아이콘으로 열어야 켤 수 있다). 알림만 받는 서비스 워커는 센터 `center/notify-sw.js`, 구단 `frontend/push/notify-sw.js`이고 화면 파일을 저장하지 않는다. 구단 것은 선수용 `sw.js`와 섞이지 않게 `push/` 폴더에 둔다. 구단 화면의 요청 카드는 `frontend/workout-requests.js`(HOME `#wrCard`)이고 "AI 처방 만들기"는 `openRxFor()`가 처방 창을 채워 연다. 시험은 `bun test ./frontend/tests/workout-requests.test.ts`
- 센터 운동 목록 `center/exercises.js`(59개)의 부위와 세트는 구단용 `_shared/rx-areas.ts`와 같다(시험이 어긋남을 잡는다). 고치면 `node center/tools/build-exercises.cjs`
- 센터 회원 앱은 받은 운동과 레슨 기록의 운동을 누르면 구단과 같은 "운동 크게 보기"로 하는 방법과 영상 찾기를 보여준다(2027-01-01, 소유자. 빌드 61). 글과 검색어는 `exercises.how_to`·`video_query`를 `center_workout_json`이 보낸다. 모양은 iPhone `CenterItem.rx`와 안드로이드 `CenterItem.rx`가 같다
- 센터 회원의 "한 주 일정"(2027-01-02, 소유자. 빌드 63): 훈련 / 경기 / 기타 / 없음. 경기는 홈·원정, 시작 시각, 상대팀(모두 비워도 됨), 기타는 내용(꼭 적음). 화면은 `center_my_week`로 채우고 `center_save_week`로 저장한다. 62까지의 앱이 보내는 `{date, kind}`는 적어 둔 내용을 지우지 않는다. 기타는 ACWR과 훈련 판정에 넣지 않고, 기타 내용과 상대팀은 AI에 보내지 않는다. 규칙은 iPhone `CenterDay`와 안드로이드 `CenterDay`가 같다
- 센터의 통증 확인: 홈 카드와 회원 차트의 "괜찮아요, 확인했습니다"(`fit`)·"지켜볼게요"(`watch`)가 `medical_review_pain`을 부른다(2026-12-31, 소유자). 확인해도 신고한 당일과 지켜보는 동안에는 그 부위 운동을 제안에서 뺀다(`member.js`의 `avoidOf()`, 당일은 서버 `center_risk`도 막는다). 부상 등록과 복귀 단계는 센터 화면에 없다
- `medical.js`: MEDICAL 탭(통증 분류, 부상 등록, 복귀 5단계). 시험은 `bun test ./frontend/tests/medical.test.ts`
- `admin.html`: 구단·코치 관리. 엠블럼은 저장할 때 `team-emblem.js`가 PNG 512px로 바꿔 `team-logos`에 올린다(앱은 SVG를 그리지 못함)
- `theme-colors.js`: 구단 테마의 흐린 글자·입력칸·경계선 색 계산. 대시보드와 `admin.html` 미리보기가 함께 쓴다. 새 화면에는 색을 직접 쓰지 않고 `--bg-card`, `--slate-*`, `--th-*` 변수를 쓴다. 상태를 구분하는 색은 구단 색으로 바꾸지 않는다. 상단은 구단 이름과 탭이 한 줄이고(`.topnav`), 들어가지 않으면 `fitTopnav()`가 두 줄로 바꾼다. 탭 글자와 선택 막대 색은 `nav()`가 정한다. 상태색 글자가 카드에서 묻히면 `--st-bad`·`--st-warn`·`--st-good`·`--st-info`(같은 색조, 밝기만 조정)를 쓴다. 카드는 불투명, 엠블럼은 상단 오른쪽 끝에만 둔다(2026-12-26, 소유자). 고치면 두 화면의 `?v=`를 함께 올린다. 시험은 `bun test ./frontend/tests/theme-colors.test.ts`
- `player-form.html`: 선수 입력 PWA. 선수가 모두 앱을 써서 더 개발하지 않는다(2026-12-24, 소유자). "아침 컨디션"(앱과 같은 3문항, `submit_my_wellness`)과 "훈련 후"(RPE, `submit_my_daily_input`)를 따로 저장한다. 문항은 앱과 맞춘다
- `staff-role.js`: 스태프 역할 이름, 역할별 화면, 열람 전용 처리. **저장·수정·삭제·업로드·승인 버튼을 새로 만들면 `data-write`를 붙인다**(구단 관계자에게 자동으로 숨음)
- `coach-join.html`: 스태프 가입(역할 필수 선택). `admin.html`에서 관리자가 역할을 확인하고 승인. `coach-approve.html`: 옛 선수 승인 화면. `join.html`: 선수용 앱 설치 안내(`?code=`), 가입은 앱에서만. `guide.html`: 선수에게 보내는 설치·가입·워치 연결 안내(iPhone과 안드로이드를 아예 나눠 보인다. `?os=iphone`·`?os=android`, `?code=` 가능, 2027-01-01부터 이것 하나. 옛 `docs/u16-player-onboarding.html`은 여기로 넘긴다). 앱의 버튼 이름을 바꾸면 함께 고친다. 안드로이드 새 버전을 올리면 `join.html`과 `guide.html`의 APK 주소를 함께 바꾼다
- `player-detail.html`: 선수 상세 (`?team=&player=`). 프로필·컨디션·GPS 동작(GPS는 60분 이상 뛴 경기 평균 대비 %), 주간 일정(팀+개별+보강 처방, 읽기 전용) 동작. 시간대 규칙은 아래 도메인 규칙 참고, AI는 자리만 있음
- `ai-lab.html`: AI 실험 화면

### coach-dashboard.html 읽는 법

통째로 읽지 않는다. `grep -n "// ─────"`로 구역을 찾고 그 부분만 읽는다.

- 순서: CSS → HTML → 샘플 JSON(약 1,800줄, 읽지 않음) → JS
- 탭 이름과 내부 이름이 다르다:

| 화면 탭 | data-section | 실제 섹션 |
|---|---|---|
| HOME | `team-overview` | `section-team-overview` |
| TRAINING | `schedule` | `section-schedule` |
| MEDICAL | `medical` | `section-medical` (`medical.js`·`medical.css` 가 그린다) |
| PHYSICAL | `physical` | 서브탭 `PHYSICAL_SUB`에 따라 `section-gps`, `section-personal`, `section-load`(훈련 부하, `#load`) |
| PLAYERS | `players` | `section-players` |

- 역할 분리: `coach-dashboard.html`은 팀 단위, `player-detail.html`은 선수 1명 단위.
- 탭을 추가하거나 이름을 바꿀 때 세 곳을 함께 고친다: 메뉴 버튼, `switchSection()`의 데이터 로드 분기, `initSection()`의 `valid` 목록.
- 탭별 데이터 로드는 `switchSection()`에 있다. 하단 `const`를 바로 참조하면 ReferenceError가 나므로 `setTimeout` 지연을 유지한다.

## 도메인 규칙

- 공식·임계값 변경 순서: `agents/sports-science-advisor.md` → `qa/fixtures` → 코드 → 테스트. 코드만 바꾸지 않는다.
- ACWR은 EWMA(명세 §5.5 D-07·D-08). 1.3·1.5 초과는 "확인" 표시만 하고 자동으로 줄이지 않는다. "위험"·"부상 위험"이라고 쓰지 않는다. 오늘 기록 전에는 어제 기준, 훈련 일정이 등록된 주의 빈 날은 부하 0. 입력 준비는 `packages/analysis/src/acwr-series.ts`.
- **같은 날 같은 시간대에 코치 GPS가 있으면 선수가 올린 GPS는 합계에서 뺀다**(명세 §5.5 D-10, 2026-12-30, 소유자). 원본은 지우지 않고, 코치 기록이 없으면 승인 전 선수 GPS도 넣는다. 같은 규칙이 `packages/analysis/src/gps-sessions.ts`, `frontend/sessions.js`의 `counted()`, `supabase/gps-submit.sql`의 `gps_sessions_counted` 세 곳에 있다. 고치면 `qa/fixtures/gps-overlap.json`부터 고치고 셋을 함께 맞춘다. GPS를 더하는 화면을 새로 만들면 `gps_sessions`를 바로 더하지 말고 이 함수를 거친다. 시험은 `bun test ./frontend/tests/gps-overlap.test.ts`, `python3 supabase/install/gps-overlap-check.py`
- PHYSICAL > GPS > ACWR 표(선수 × 14일)는 화면이 원본 기록으로 계산한다. `frontend/acwr-table.js`는 `packages/analysis/src/acwr-table.ts`를 묶은 자동 생성 파일이다. ACWR 공식이나 `acwr-series.ts`를 고치면 `bun packages/analysis/scripts/build-acwr-table.ts`로 다시 묶는다(시험이 어긋남을 잡는다).
- Tier는 입력 데이터로 매일 자동 판정: T1 GPS+웨어러블+테스트, T2 웨어러블, T3 자가입력, T4 RPE+시간.
- 처방은 권고이며, 의료 상담 배너는 코치에게만 보인다.
- 팀 ID는 소문자 연령(`mu16`), 개인 선수는 `personal`. `fc-strive`는 옛 이름이다.
- 웰니스 저장 형식은 3종이고 방향이 다르다(시트: 높을수록 좋음 / 앱 `*_1_10`: 피로·근육통·스트레스는 높을수록 나쁨 / 옛 웹 폼: 1~5, 2026-12-24부터 웹도 앱 형식). 표시할 때 `player-detail.html`의 `normalizeWellness()`처럼 통일한다.
- 자동 분석(`pipeline-team-runner.ts`)은 `daily_inputs`에 쓰지 않는다. 저장 형식이 바뀌면 `raw-input-normalizer.ts`와 테스트를 함께 고친다. Actions 로그도 공개이므로 선수 ID를 출력하지 않는다.
- 아침 수집 예약은 `supabase/morning-schedule.sql`(pg_cron, 5분마다). 선수 현지 시각 기준으로 `whoop-daily-pull`과 `morning-sync-push`를 부르고, 호출자 확인은 `_shared/cron-auth.ts`가 한다. WHOOP은 `merge_whoop_day`로만 저장한다(웰니스 보존). 화면에 뜨는 미입력 알림은 `morning_reminder_teams`에 넣은 팀에만 간다. WHOOP은 선수가 RPE를 입력한 직후에도 부르고, 그 시간대 훈련이 아직 없으면 10·30·60분 뒤 다시 부른다. 훈련이 아닌 활동 목록은 `session-hr.js`의 `NOT_TRAINING`과 같게 둔다(시험이 어긋남을 잡는다).
- 자동 분석은 `supabase/analysis-schedule.sql`(pg_cron, 5분마다)이 어제·오늘 기록이 바뀐 선수만 `run-daily-analysis`에 넘겨 다시 계산한다. GitHub 파이프라인은 예비다. `packages/analysis`·`packages/formulas`를 고치면 `bun supabase/functions/run-daily-analysis/build.ts`로 다시 묶고 함수를 배포한다(시험이 어긋남을 잡는다).
- 보강 처방(`workout_prescriptions`)은 `training_plan`에 복사하지 않는다. 선수 앱은 `get_my_week_schedule`이, 코치 화면은 `frontend/rx-days.js`가 같은 날짜 조건으로 보여준다. 한쪽을 고치면 다른 쪽도 고친다. `description`은 코치 메모라 앱에 내보내지 않고, 선수에게는 `player_note`를 쓴다. 완료 버튼·수행률은 만들지 않는다. 앱은 `exercises`(운동마다 나눈 값)를 목록과 "운동 크게 보기"로 보여준다: iPhone `Views/RxExerciseView.swift`, 안드로이드 `ui/RxExercises.kt`가 같은 동작. **운동 사진(yuhonas/free-exercise-db)은 저작권이 확인되지 않아 앱과 코치 화면 어디에도 쓰지 않는다**(2026-12-28, 소유자). `free_exercise_id`는 자료로만 남긴다. 그림은 직접 만들었거나 사용 허락을 받은 것만 `exercise_media.image_url`에 넣고, 비슷한 운동의 그림으로 대신하지 않는다. 영상 찾기는 그대로 둔다. `description`에 합친 글은 빌드 48까지의 앱이 쓰므로 지우지 않는다.
- 선수 동의(`supabase/consent.sql`, 센터는 `center/supabase/04-consent.sql`): 문구는 DB의 `consent_documents`에 있고 앱은 `get_consent_documents`로 받아 보여준다(앱에 글을 넣지 않는다). 공개한 문구는 고치지 않고 `version`을 올린다. **문구 공개(`published_at`)와 서버 차단(`enforce_from`)은 소유자 승인 뒤에만 켠다. 법률 전문가 확인 전에는 실제 선수에게 쓰지 않는다**(2026-12-28, 소유자). 앱 화면은 iPhone `Views/ConsentView.swift`·`Services/ConsentService.swift`와 안드로이드 `ui/ConsentScreen.kt`·`consent/ConsentService.kt`가 같은 동작이다. **"동의 관리" 화면은 만들지 않고 "내 정보"에 AI 스위치 하나만 둔다**(2026-12-29, 소유자). 앱에서 건강 기록을 읽거나 보내는 길을 새로 만들면 먼저 `mayCollect()`로 확인한다. 차단은 표의 트리거가 하므로 선수 기록을 저장하는 함수를 새로 만들어도 따로 넣지 않는다. 코치 입력은 막지 않는다. 시험은 `supabase/install/check.sh` 뒤 `python3 supabase/install/consent-check.py`
- 앱 안 계정 삭제(선수 본인): 순서는 `supabase/functions/account-delete/steps.ts`, 지우는 표는 `supabase/account-delete.sql`. 구단이 보던 기록까지 모두 지운다(2026-12-28, 소유자). **선수 기록 표를 새로 만들면 `players`에 `on delete cascade`로 연결한다.** 연결할 수 없으면 `delete_player_account`에 넣는다. 스태프 계정은 앱에서 지우지 않는다. 화면은 iPhone `Views/AccountDeleteView.swift`와 안드로이드 `ui/AccountDeleteScreen.kt`가 같은 동작. 시험은 `supabase/install/check.sh` 뒤 `python3 supabase/install/account-delete-check.py`(센터는 `center/supabase/check.sh`에 들어 있다)
- AI로 보내는 함수는 반드시 `_shared/ai-consent.ts`를 거친다: 동의하지 않은 선수를 빼고, 이름과 선수 ID를 번호(P01)로 바꿔 보내고, 답에서 이름으로 되돌린다. 동의를 확인하지 못하면 AI를 부르지 않는다. 자유 조회(SQL)는 볼 수 있는 선수가 모두 동의했을 때만 연다. 시험은 `bun test supabase/functions/tests/ai-consent.test.ts`
- AI 처방의 통증·부상 부위(명세 §6.8): AI가 고른 운동은 `_shared/rx-areas.ts`가 다시 확인해 아픈 부위에 부담이 가는 것을 뺀다. 머리·목·가슴·기타·부위 미입력이거나 상태를 읽지 못하면 자동으로 만들지 않는다. 경기 전날·당일은 액티베이션까지만. 표를 고칠 때는 명세 → `qa/fixtures/rx-areas.yaml` → 코드. 아픈 부위가 있으면 `player_note`에 "아프면 멈추고 알려 주세요"가 들어간다(2026-12-31, 소유자). 시험은 `bun test supabase/functions/tests/rx-areas.test.ts`
- 코치 대리 입력은 `coach_submit_wellness`(`submitted_source = coach_proxy`). 선수 답이 항상 우선한다.
- 통증 신고는 의무 트레이너·피지컬 코치가 분류할 때까지, 부상은 "전부 참가"까지 유지된다(명세 D-06·D-09). 상태 계산은 `supabase/medical.sql`의 `medical_state` 한 곳이며 `get_injury_status`(분석·AI 처방)와 `get_medical_board`(MEDICAL·HOME "오늘"·아침 컨디션)가 함께 쓴다. 단계를 자동으로 올리거나 복귀를 판정하지 않는다. 진단명·의무 메모(`injury_private`, `injury_notes`)는 `get_player_medical`로만 읽고 AI·처방·다른 화면에 넘기지 않는다. 통증을 저장하는 함수(`submit_my_wellness`, `submit_my_daily_input`, `coach_submit_wellness`)는 `injury_reported_at`과 `injury_areas`를 함께 남긴다.
- WHOOP 연결은 `start_my_whoop_link`가 주는 일회용 번호(15분, 한 번)로 한다(`supabase/whoop-link.sql`, 빌드 56부터). 로그인 값을 주소에 넣지 않는다. `whoop-oauth-callback`은 55까지의 앱이 보내는 로그인 값도 받으므로, 그 길은 선수가 모두 56으로 바꾼 뒤 소유자에게 확인받고 없앤다. iPhone은 실패한 뒤에만 "새 창으로 다시 연결하기"(쿠키 없이)를 보여준다. 안드로이드는 앱이 브라우저 쿠키를 지울 수 없어 안내문만 보인다. 시험은 `python3 supabase/install/whoop-link-check.py`
- WHOOP은 v2 API만 쓴다(v1 지원 종료). 날짜는 선수 현지의 기상일 기준이며 규칙은 `whoop-daily-pull/whoop-days.ts`, 시험은 `bun test supabase/functions/tests`. 두 기기 이상이면 WHOOP → Apple → Galaxy 순으로 쓴다(명세 §4.5.6). HRV는 기기마다 계산 방식이 달라 한 그래프에 섞지 않는다.
- 날짜는 KST 기준. `supabase/app-timezone.sql` 참고.
- 선수 앱 "일정" 탭은 구단은 월요일부터 시작하는 한 달 달력(2027-01-02, 소유자. 빌드 62), 센터는 한 주(일~토)다. 달력은 `get_my_week_schedule`을 월요일마다 불러 잇고, 한 주라도 못 읽으면 달력을 보이지 않는다. "오늘" 탭은 한 주만 부른다. 앱이 월요일 날짜를 보내며, **서버 기본값(일요일)은 옛 앱이 쓰므로 바꾸지 않는다.** 일정을 넣지 않은 날은 "등록된 일정 없음"(달력에는 빈 칸), 코치가 넣은 휴식만 "휴식", 기타만 있는 날은 적은 내용을 보인다. 규칙은 iPhone `Services/WeekRule.swift`와 안드로이드 `schedule/WeekRule.kt`가 같고 기준표는 `qa/fixtures/app-week.json`이다.
- 선수 앱 탭은 오늘 / 일정 / 기록 / 내 정보(2026-12-27, 소유자). 입력은 탭이 아니라 "오늘"의 카드에서 연다. iPhone `Views/TodayView.swift`와 안드로이드 `ui/TodayScreen.kt`가 같은 동작.
- 컨디션 점수(명세 §6.2.2)는 `supabase/functions/my-condition/score.ts` 한 곳에서 계산하고 앱은 보여주기만 한다. 코치 화면의 `morning-check.js`를 그대로 불러 쓰므로 그 파일의 기준을 고치면 이 함수도 다시 배포한다. 기준값은 `qa/fixtures/condition-score.yaml`, 시험은 `bun test supabase/functions/tests/condition-score.test.ts`. 답 14일 전에는 점수 대신 남은 날 수, 통증·재활 중에는 숨긴다. 처방·선발·순위에 쓰지 않는다.
- 선수 앱은 하나로 구단용과 센터용을 함께 쓴다(2026-12-28, 소유자. 빌드 53). 로그인 화면에서 "구단/센터"를 고르고, 고른 서버는 로그인 정보와 함께 저장한다. 서버 주소는 iPhone `Config.swift`와 안드로이드 `config/Config.kt`의 `Server` 한 곳에만 둔다. 센터 회원에게만 보이는 화면은 iPhone `Views/CenterView.swift`와 안드로이드 `ui/CenterScreens.kt`·`center/CenterService.kt`가 같은 동작이며 `Config.isCenter`일 때만 그린다.
- **가입은 초대 코드가 전부 정한다**(2026-12-29, 소유자. 빌드 55): 선수는 구단/센터를 고르지 않는다. 앱이 두 서버에 `resolve_invite_code`를 함께 묻고 맞는 서버로 가입시키며, `alpha_self_register`에 `p_code`를 보내면 서버가 기한과 인원을 다시 확인한다. "구단/센터" 선택은 로그인할 때만 쓴다. 규칙은 iPhone `Services/InviteCode.swift`와 안드로이드 `signup/InviteCode.kt`가 같다. 가입이 끊기거나 거절된 계정은 같은 화면에서 다시 신청한다. **코드 없는 가입을 서버에서 완전히 막는 일은 선수들이 55로 바꾼 뒤 소유자에게 확인받는다.** 시험은 `python3 supabase/install/signup-check.py`
- 건강 기록 허용 창은 iPhone은 처음 한 번, 안드로이드는 두 번 거절할 때까지만 뜬다(2027-01-01, 빌드 60). iPhone은 읽기 거절 여부를 알려 주지 않으므로 최근 7일 수면이 없을 때 켜는 방법을 보여 준다: iPhone `Views/MainView.swift`, 안드로이드 `ui/SyncScreen.kt`의 `HealthHelpDialog`. "허용됨"이라고 단정하는 글은 iPhone에 쓰지 않는다
- 선수 GPS 사진(`gps-screenshots`)의 폴더는 로그인 계정 ID다. 선수 ID에는 한글이 있어 저장 공간이 받지 않는다
- 선수 앱의 피로도·근육통은 선수가 답한 숫자 그대로 보인다(`11 - 서버 값`, 2026-12-26, 소유자). 코치 웹은 "높을수록 좋음" 점수를 쓴다. 오늘 답이 없으면 "아직 입력하지 않았어요"라고 하고 "좋은 하루"처럼 상태를 말하지 않는다.
- 앱 화면에 서버 오류 원문, 영어 코드, 선수·팀 ID를 보이지 않는다. iPhone `RootView.swift`의 `UserText`와 안드로이드 `net/UserText.kt`를 거친다. 두 파일은 같은 규칙이다.
- 앱 색은 구단 테마(`teams.theme`)를 따른다. 테마가 없는 팀과 개인 선수는 SH 기본(어두운 바탕 + 라임). 계산 기준은 `qa/app-theme/palette.js`이고 iPhone `Services/ThemeColors.swift`와 안드로이드 `theme/Palette.kt`가 같은 답을 내야 한다(기준표 `qa/fixtures/app-theme.json`). 고칠 때: 기준 → `bun qa/app-theme/palette.js` → 두 앱. 화면 코드에는 색을 직접 쓰지 않고 iPhone `Theme.*`, 안드로이드 `appColors.*`를 쓴다. iPhone 탭 첫 화면에는 `.themedHeader("제목")`, "오늘" 상단은 제목 대신 선수 이름, 아래 줄에 영문 이름·생년월일(2026-12-26, 소유자. 선수 카드는 없앰), 창과 다음 화면에는 `.themedBar()`, 창(sheet)의 맨 바깥에는 `.themed()`를 붙인다. 엠블럼은 상단 배경에 옅게 잘라 넣는다. iPhone 툴바에 그림을 넣지 않는다(iOS 26이 유리 버튼으로 감싼다). 당겨서 새로고침은 `Task { … }.value`로 감싼다(화면이 다시 그려지면 iOS가 취소한다)
- 앱에 입력칸을 더하면 키패드 위 "이전·다음·완료" 띠에 넣는다: iPhone은 화면에 `.keyboardBar($focused, 순서)`, 칸에 `.typing($focused, .이름)`(Form 한 줄에 이름과 함께 있으면 칸에 `.focused`, 줄에 `.id`). 안드로이드는 칸에 `.typing()`, 전체 화면 창(Dialog)은 `KeyboardFrame`으로 감싼다. iPhone 시스템 키패드 툴바는 쓰지 않는다
- 선수 앱 "훈련 데이터"(명세 §5.5 D-11, 2027-01-02, 소유자. 빌드 63): 오늘 탭의 요약과 기록 탭의 첫 항목. "훈련 결과"라고 쓰지 않는다. 숫자는 `supabase/training-data.sql`의 `get_my_training` 한 곳에서 계산하고 앱은 보여주기만 한다(구단·센터 DB에 같은 파일). 다른 선수 비교, 순위, "많음·부족·위험" 평가는 넣지 않는다. 코치가 GPS를 올리면 바로 보이고, 파일을 다 올린 뒤 `notify_gps_uploaded`를 한 번 불러 저장된 선수에게 "훈련 데이터가 업로드 되었습니다"를 보낸다(선수·날짜·시간대마다 한 번, 오늘과 어제만, `workout-push`). 화면은 iPhone `Views/TrainingView.swift`·`Services/TrainingRule.swift`와 안드로이드 `ui/TrainingSection.kt`·`stats/TrainingService.kt`가 같은 동작이고 시험 자료는 `qa/fixtures/app-training.json`이다. 시험은 `supabase/install/check.sh` 뒤 `python3 supabase/install/training-data-check.py`
- 앱 "기록" 탭 지표 차트는 iPhone `Views/TrendCharts.swift`와 안드로이드 `ui/TrendCharts.kt`가 같은 규칙을 쓴다. 가로축은 달력 날짜(빠진 날도 칸 유지), 막대·점·날짜는 같은 칸 가운데. 한쪽을 고치면 다른 쪽도 고친다.
- 비밀번호 변경·선수 초기화는 `account-password` 함수가 한다. 초기화 권한 확인과 기록은 `begin_player_password_reset`(`supabase/password-reset.sql`), 임시 비밀번호는 응답으로 한 번만 돌려주고 저장하지 않는다. 임시 비밀번호로 로그인한 계정은 `app_metadata.must_change_password` 가 true 이고, 세 화면(웹 `auth-client.js`, iPhone, 안드로이드) 모두 새 비밀번호를 정하기 전에는 못 쓴다.
- 하루 RPE·훈련 시간·sRPE는 DB의 `payload_day_load` 한 곳에서 낸다(선수 앱, PERSONAL DATA, 경기·주기 탭이 함께 쓴다, 2027-01-02). 마지막 RPE에 하루 전체 시간을 곱하지 않는다. 시험은 `supabase/install/check.sh` 뒤 `python3 supabase/install/training-load-check.py`
- 세션 입력은 하루에 오전·오후·야간 1건씩(`morning`·`afternoon`·`evening`, 2026-12-28, 소유자. 빌드 52). 같은 시간대에 다시 넣으면 교체된다. 화면에는 "저녁"이 아니라 "야간"이라고 쓴다. 앱이 RPE를 물어볼 때는 시작 시각 12시 전 오전, 19시 전 오후, 그 뒤 야간(2026-12-28, 소유자)으로 본다(iPhone·안드로이드 `SessionDue`가 같은 규칙). `session_heart_rates.period`는 오전·오후뿐이다.
- 일정 시간대(`supabase/player-timezone.sql`): `match_schedule`·`training_plan`의 날짜·시각은 `timezone`(일정 장소)의 현지 시각이다. null이면 개인 일정은 선수 활동 지역, 팀 일정은 한국. 활동 지역은 `player_configs.config.timezone`이며 선수 앱이 휴대폰 시간대로 갱신하고, `timezone_source`가 `manual`이면 코치가 고정한 값을 유지한다. 코치 화면 폼은 한국 시각으로 받아 장소 시각으로 바꿔 저장한다.

## Supabase 규칙

- 권한은 RLS와 RPC 내부 검사로 지킨다. 새 `security definer` 함수에는 호출자 검사, `revoke ... from public, anon`, 필요한 `grant`를 함께 넣는다.
- 스태프 역할은 `team_members.staff_role`(`supabase/staff-roles.sql`): 의무 트레이너(role `medical`, `player_id` 비움), 피지컬 코치·코치·감독(role `coach`), 구단 관계자(role `official`, 열람 전용).
  - 저장·삭제 권한은 `current_user_is_coach_of`(또는 `role='coach'`)로만 확인한다. 의무 트레이너와 구단 관계자를 여기에 넣지 않는다.
  - `current_user_can_view_team`, `current_user_can_read_player`는 읽기 전용이다. 이 조건으로 저장을 허용하는 함수를 만들지 않는다.
  - 진단명·의무 메모와 모든 부상 입력은 `current_user_can_manage_medical` 하나로 확인한다.
- 관리자는 모든 팀의 coach로 `team_members`에 등록하는 방식이다 (`admin-backfill-coach.sql`, 새 팀은 `admin_create_team`이 자동 등록).
- 관리자 판정은 `is_admin()` 외에 `rls.sql`, `schedule.sql`, `gps-trend.sql`, `team-branding.sql`, Edge Function, 화면에도 흩어져 있다. 바꿀 때 전부 찾는다.
- 아래 함수는 두 파일에 정의돼 있어, 나중에 실행한 쪽이 적용된다. 수정 전에 운영 DB의 정의를 확인한다.

| 함수 | 파일 |
|---|---|
| `alpha_self_register`, `alpha_approve_player` | `self-register.sql`, `self-register-v2.sql` |
| `get_coach_contexts` | `coach-contexts.sql`, `team-branding.sql` |
| `get_day_activity` | `ai-rpc-day-activity.sql`, `wearable-expand-functions.sql` |
| `get_metric_ranking` | `ai-rpc-metric-ranking.sql`, `wearable-expand-functions.sql` |
| `get_morning_readiness` | `ai-rpc-morning-readiness.sql`, `wearable-expand-functions.sql` |
| `save_gps_raw_upload` | `gps-raw-uploads.sql`, `gps-upload-batches.sql` |

- SQL 파일을 새로 만들면 `supabase/install/order.txt`에도 넣는다(시험이 빠진 것을 잡는다). 빈 DB 설치 확인은 `supabase/install/check.sh`. 운영 DB에는 바뀐 파일만 하나씩 적용한다.
- `*-sample.sql`, `seed.sql`, `ai-seed.sql`은 샘플 데이터다. 운영 DB에 실행하지 않는다.

## 명령어

```bash
# 화면 확인 → http://localhost:8000/coach-dashboard.html
python3 -m http.server 8000 --directory frontend

# 테스트 (Mac에서 실행)
npx -y pnpm@9.12.0 --filter @strive/formulas test
npx -y pnpm@9.12.0 --filter @strive/analysis test

# Android 빌드
cd apps/strive-sync-android && ./gradlew :app:assembleDebug

# 두 앱 빌드·안드로이드 시험 (GitHub 에서 실행, 배포 아님)
git push -f origin HEAD:claude/app-check   # 결과는 gh run list -b claude/app-check

# iOS 프로젝트 재생성
cd apps/strive-sync-ios && xcodegen generate
```

**코드의 빌드 번호는 두 앱 모두 63이다. 54는 쓰지 않았다**(2026-12-28, 소유자). Xcode가 올리면서 번호를 1 올린 적이 있어 TestFlight에 이미 54가 있다. 번호를 정하기 전에 TestFlight의 마지막 번호를 확인한다.

**앱 빌드 번호를 올리면 답변에 소유자가 Mac에서 실행할 명령을 항상 함께 적는다**(2026-12-28, 소유자). 번호를 채워 그대로 복사할 수 있게 준다.

```bash
# 1) 최신 코드 받기
cd ~/Desktop/strive-athlete-monitor && git pull origin main
# 2) iPhone: 열린 Xcode에서 Any iOS Device 선택 → Product > Archive → Distribute App
open apps/strive-sync-ios/StriveSync.xcodeproj
# 3) 안드로이드: 바탕화면에 APK가 생긴다. 서명이 바뀌면 덮어 설치가 안 되므로 늘 assembleDebug 로 만든다
cd ~/Desktop/strive-athlete-monitor/apps/strive-sync-android && ./gradlew :app:assembleDebug && cp app/build/outputs/apk/debug/app-debug.apk ~/Desktop/sh_lab-alpha-<번호>.apk
# 4) GitHub에 올리기: 태그 android-alpha-<번호>. "command not found: gh"가 나오면 아래 open 명령으로 페이지에서 올린다
gh release create android-alpha-<번호> ~/Desktop/sh_lab-alpha-<번호>.apk --repo kisuhw19-commits/strive-athlete-monitor --title "Android Alpha <번호>" --notes "<바뀐 점 한 줄>"
open "https://github.com/kisuhw19-commits/strive-athlete-monitor/releases/new?tag=android-alpha-<번호>&title=Android%20Alpha%20<번호>"
```

- `xcodegen generate`는 iPhone 앱에 파일을 더하거나 `project.yml`을 고쳤을 때 클로드가 결과까지 커밋한다. 소유자 명령에는 넣지 않는다.
- analysis 테스트는 `frontend/data/sample-overview.json`을 다시 쓴다. 실행 뒤 `git status`를 확인한다.
- `node_modules`는 Mac용이라 리눅스 셸에서는 vitest가 실행되지 않는다.
- iOS `Info.plist` 값은 `project.yml`의 `info.properties`에서 바꾼다. `xcodegen generate`가 plist를 덮어쓴다.
- `sw.js`는 캐시 우선 방식이다. 선수 PWA를 배포할 때 `CACHE_NAME` 버전을 올린다.

## 배포

- `main`에 푸시하면 GitHub Pages 화면에 반영된다. Vercel(`strive-player`) 주소도 함께 쓰이며, 자동으로 갱신되지 않아 옛 화면이 떠 있다(2026-12-24 확인). 공유 링크는 GitHub Pages 주소를 쓴다.
- Edge Function: `supabase functions deploy <이름>`. JWT 설정은 `supabase/config.toml`.
- SQL: Supabase SQL Editor에서 해당 파일 실행.
- 구단용 소개서 `docs/brochure-club.html`: 구단에 보일 만한 기능을 배포하면 **묻지 않고 같은 작업에서 함께 고친다**(2026-12-26, 소유자).
  - 고칠 곳: 기능 설명, `#status`(사용할 수 있는 기능 / 준비 중), `#updates`(최근 6개까지, 쉬운 말), 표지 날짜. 배포된 것만 "사용할 수 있는 기능"에 적는다.
  - 화면 사진(`docs/assets/club`)은 가상 선수로만 찍는다. 요금, 실제 선수·구단 이름, 확인하지 않은 성과, "부상 위험·예측" 표현은 넣지 않는다.
  - 인쇄하면 구역 하나가 A4 한 쪽이다. 고친 뒤 PDF로 뽑아 8쪽이 넘치지 않는지 확인한다.
- 선수·학부모용 `docs/brochure.html`과 `docs/brochure.md`는 갱신 여부를 묻는다.

## 완료 기준

1. 바꾼 화면이나 테스트를 실제로 확인하고, 못 했으면 못 했다고 말한다.
2. `git diff`로 의도한 파일만 바뀌었는지 본다.
3. 바뀐 점, 확인한 방법, 남은 일을 짧게 보고한다.
