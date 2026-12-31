# 센터용 (퍼포먼스 센터)

구단용(`frontend/`, `supabase/`, `apps/`)과 **DB, 로그인 계정, 화면을 나누고** 계산 공식은 같은 저장소에서 함께 쓴다.
기획과 규칙은 프로젝트 문서 `strive-센터용-기획.md`, `strive-센터용-DB-설계.md`, `strive-센터용-1차-작업요청서.md`. 코드는 메인 세션이 맡는다.

- 센터용 화면과 SQL 에 구단용 DB 주소를 넣지 않는다. 주소가 없으면 가상 회원으로만 작동하고 아무것도 저장하지 않는다.
- 실제 회원 이름, 건강정보, 키를 이 저장소에 넣지 않는다. 공개 저장소다.
- 화면 주소: https://kisuhw19-commits.github.io/strive-athlete-monitor/center/index.html (2026-12-28 성환 승인). 주소를 아는 사람은 누구나 볼 수 있다. 로그인해야 회원이 보인다(2026-12-28 성환 승인). 주소 끝에 `?demo`를 붙이면 가상 회원으로 연습하는 화면이고 저장되지 않는다.
- `main` 에 올리면 바로 이 주소에 반영된다. `config.js` 의 주소와 키를 바꾸는 일은 성환이 승인한 뒤에만 한다.

## 파일

| 파일 | 역할 |
|---|---|
| `index.html`, `app.js`, `center.css` | 코치 화면: 홈(이름·포지션·상태 한 줄, 누르면 한 명만 펼침)과 회원 차트 |
| `../frontend/notify.js`, `notify-sw.js` | 운동 요청 알림 켜기·끄기와 알림 받기. 화면 파일은 저장하지 않는다 |
| `condition-score.js` | 컨디션 점수 계산. `my-condition/score.ts`를 묶은 자동 생성 파일. 고치면 `bun center/tools/build-condition-score.ts` |
| `center.webmanifest`, `icons/` | 홈 화면에 저장할 때의 이름과 아이콘(SH 센터) |
| `ui.js` | 작은 화면 그리기 도구. 글은 모두 텍스트로만 넣는다 |
| `config.js` | 센터용 주소와 공개 키(publishable). 비밀 키는 넣지 않는다 |
| `api.js` | 읽기·저장. 가상 회원용과 Supabase용이 같은 이름의 함수를 가진다 |
| `demo-data.js` | 시안의 가상 회원 24명. 오늘은 2026-12-29 로 고정 |
| `suggest.js` | 제안 규칙, 통증 확인. AI 를 부르지 않는다 |
| `member.js` | 컨디션 상태, 일정, ACWR, 통증 이력. "챙길 차례" 기준은 `CARE_DAYS` |
| `tests/` | 화면 규칙 시험 |
| `exercises.js` | 처음 넣어 줄 운동 34개. **성환이 확인하지 않은 예시** |
| `tools/build-exercises.cjs` | 위 목록을 `supabase/exercises-default.sql` 로 바꾼다 |
| `supabase/01-tables.sql` | 센터용 표 11개와 읽기 권한 |
| `supabase/02-functions.sql` | 저장, 보내기, 확인, 회원 앱 함수 |
| `supabase/03-more-functions.sql` | 회원 상세, 운동 목록 읽기, 레슨 일정 등록·수정·삭제 |
| `supabase/check.sh`, `check.py` | 빈 시험용 DB 에서 하는 시험 |

## 화면 열기

```bash
python3 -m http.server 8000      # 저장소 맨 위 폴더에서
# → http://localhost:8000/center/index.html?demo   (가상 회원)
```

컨디션 판정과 ACWR 은 `frontend/morning-check.js`, `sessions.js`, `acwr-table.js` 를 그대로 불러온다. 복사하지 않으므로 구단용과 기준이 달라지지 않는다. 화면을 올릴 때는 `center/` 만 따로 떼지 말고 `frontend/` 와 함께 올린다.

- ACWR: 회원이 소속팀 훈련을 넣은 주에만 빈 날을 쉰 날로 본다. 레슨만 있는 주는 세지 않는다(`member.js` 의 `schedule`).
- 통증 확인은 `suggest.js` 의 `risk` 와 서버의 `center_risk` 가 같은 답을 내야 한다. `check.py` 가 비교한다.
- 입력 중인 내용은 `sessionStorage` 에만 두고 로그아웃하면 지운다.

## 시험

```bash
bun test ./center/tests
# 시험용 Postgres 주소를 PGHOST, PGPORT, PGUSER 로 준다. 주소에 supabase 가 들어 있으면 멈춘다
bash center/supabase/check.sh
```

`main` 이나 화면 가지에 올리면 GitHub 의 "Center check" 가 Postgres 17 에서 같은 시험을 한다.

## 새 Supabase 프로젝트에 설치하는 순서

**2026-12-28 센터용 프로젝트 `sh-center`(서울, 무료)를 만들고 아래 1·2번을 끝냈다**(성환 승인, 커밋 `298e61f` 기준). 시험 DB와 함수 169개·권한 규칙·표 권한이 같다. 센터 `shlab`(SH PERFORMANCE LAB)을 만들고 5번 화면 연결도 했다. 성환 계정을 코치로 연결했다. 4번 기본 운동은 2026-12-31에 59개를 넣었다.
**서버 함수(2026-12-28):** `my-condition`, `account-password`, `whoop-oauth-callback`, `whoop-daily-pull`, `morning-sync-push`를 커밋 `e3f2ce5` 내용으로 배포했다. 구단용에서 이 함수들을 고치면 센터용에도 다시 배포한다. 2026-12-30: `whoop-oauth-callback`, `whoop-daily-pull`을 커밋 `85c286d`로 다시 배포하고, `05-whoop-schedule.sql`로 WHOOP 자동 수집을 켰다(휴대폰 알림은 켜지 않음). 아직 안 한 것: 알림 비밀값, `run-daily-analysis`, `send-push`. **구단용 프로젝트에는 아래 파일을 하나도 실행하지 않는다.**

1. 공통 SQL: `supabase/install/order.txt` 순서대로. **단 `analysis-schedule.sql` 과 `morning-schedule.sql` 은 건너뛴다.**
   두 파일에는 구단용 서버 함수 주소가 적혀 있어, 그대로 넣으면 센터용 DB 가 5분마다 구단용 함수를 부른다. 두 파일을 빼도 나머지와 센터용 SQL 이 모두 설치되는 것을 확인했다(2026-12-28).
   WHOOP 자동 수집은 센터용 함수를 배포한 뒤 주소를 바꾼 사본 `center/supabase/05-whoop-schedule.sql`로 켠다. `morning-schedule.sql`을 고치면 이 사본도 고친다. 자동 분석은 아직 돌지 않는다.
   `push-notifications.sql`, `whoop-connections.sql` 은 넣어도 스스로 도는 예약이 없다.
2. `center/supabase/01-tables.sql` → `02-functions.sql` → `03-more-functions.sql`. 한 번만 실행한다(다시 실행하면 "이미 있음" 오류로 멈춘다).
3. 센터 만들기: 관리자 화면의 새 팀 만들기와 같은 함수(`admin_create_team`)로 만든다. 센터마다 팀 하나다.
4. `center/supabase/exercises-default.sql`: 파일 안의 `여기에_센터_ID` 를 바꾼 뒤 실행한다. 부담 부위는 구단용과 같은 확인표다.
5. 화면 설정: `center/config.js` 에 센터용 주소와 공개 키(publishable)를 넣는다. service_role 키는 넣지 않는다.
6. 운동 요청·AI 처방·알림: `supabase/workout-requests.sql` → `center/supabase/06-requests.sql`(다시 실행해도 된다) → 함수 `center-prescribe`, `workout-push` 배포(`verify_jwt` 끔) → 비밀값 `ANTHROPIC_API_KEY`는 소유자가 Supabase의 Edge Functions > Secrets에 직접 넣는다. 알림 서명 열쇠는 함수가 스스로 만든다. 주소가 다른 프로젝트에 설치하면 `center_request_notify` 안의 함수 주소를 바꾼다.

**알아 둘 점**
- 공통 SQL 여러 파일에 관리자 이메일이 적혀 있어 센터용 DB 에도 같은 사람이 모든 센터의 관리자가 된다. 바꾸는 일은 따로 승인받는다.
- 무료 요금제에는 자동 백업이 없다. 실제 회원 자료를 넣기 전에 유료로 바꾼다.
