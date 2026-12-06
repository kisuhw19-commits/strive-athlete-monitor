# Strive Monitor — Android

Galaxy Watch / Fitbit / Garmin 등의 Health Connect 데이터를 읽어 Supabase 로 자동 동기화하는 Android 네이티브 앱. iOS `strive-sync-ios` 와 대칭 구조.

## 📦 구조

```
strive-sync-android/
├── settings.gradle.kts
├── build.gradle.kts                  # top-level
├── gradle.properties
├── gradle/libs.versions.toml         # 버전 catalog
└── app/
    ├── build.gradle.kts
    └── src/main/
        ├── AndroidManifest.xml
        ├── java/com/sitng13/strivesync/
        │   ├── StriveSyncApp.kt      # Application + 서비스 싱글턴
        │   ├── MainActivity.kt
        │   ├── config/Config.kt
        │   ├── auth/
        │   │   ├── AuthSession.kt
        │   │   └── SupabaseAuth.kt
        │   ├── health/
        │   │   └── HealthConnectService.kt
        │   ├── sync/
        │   │   ├── SyncService.kt
        │   │   ├── SyncWorker.kt     # WorkManager CoroutineWorker — 자동 동기화
        │   │   └── SyncScheduler.kt  # 8시간 PeriodicWork 등록/취소
        │   ├── stats/
        │   │   └── PlayerStatsService.kt  # get_my_stats() RPC
        │   └── ui/
        │       ├── RootScreen.kt     # 로그인 ↔ Main 분기
        │       ├── LoginScreen.kt
        │       ├── MainTabScreen.kt  # TabView 구조
        │       ├── SyncScreen.kt     # 동기화 + 백필 + 권한 관리
        │       └── MyStatsScreen.kt  # 선수 자기 상태 — Tier · HRV/수면 7일 · RPE · 통증 · 조언
        └── res/
            ├── values/{strings,themes}.xml
            └── xml/{backup_rules,data_extraction_rules,network_security_config}.xml
```

## 🛠 Phase 상태

| Phase | 완료 | 내용 |
|---|---|---|
| **1** | ✅ (2026-12-06) | Gradle · AndroidManifest · Config · SupabaseAuth · HealthConnectService · SyncService (+ 백필) · Login/Sync UI |
| **2** | ✅ (2026-12-06) | MyStatsScreen 구현 (iOS MyStatsView 포팅: 프로필 · Tier · 오늘 지표 · HRV/수면 7일 sparkline · RPE 바 · 통증 · 조언) · PlayerStatsService (get_my_stats RPC) · WorkManager 8시간 자동 동기화 (SyncWorker + SyncScheduler) |
| **3** | ⏳ | Play Console 등록 · Internal Testing 트랙 · 선수 가이드 업데이트 |

## 🚀 빌드 & 실행

### 1. Android Studio 열기
```
File → Open → apps/strive-sync-android 디렉토리 선택
```
Gradle Sync 자동 실행. 처음엔 디펜던시 다운로드 5-10분.

### 2. Gradle Wrapper 초기화 (최초 1회)
Android Studio 가 wrapper 를 자동으로 생성하지 못하는 경우 터미널에서:
```bash
cd apps/strive-sync-android
gradle wrapper --gradle-version 8.9
```
또는 Android Studio 의 "Sync Project with Gradle Files" 를 한 번 더 실행.

### 3. 실제 폰 연결
1. 폰 **개발자 옵션 활성화**: 설정 → 휴대전화 정보 → "빌드번호" 7번 탭
2. **USB 디버깅 활성화**: 설정 → 개발자 옵션 → USB 디버깅
3. 맥에 USB 연결 → "이 컴퓨터를 신뢰하시겠습니까?" 허용
4. Android Studio 상단 디바이스 셀렉터에 폰 뜸

### 4. Health Connect 앱 설치
Play 스토어에서 **"Health Connect"** 검색 → 설치 (Android 13 이하). Android 14+ 는 시스템에 기본 통합.

### 5. 빌드 실행
Android Studio ▶ Run 또는 `Shift+F10`.
- 첫 실행: Health Connect 권한 요청 다이얼로그 뜸 → "허용"
- Samsung Health 연결 유도 (Galaxy Watch 사용자): Samsung Health 설정 → 연결된 앱 → Health Connect 활성화

## 🐛 디버그 체크리스트

### 로그인 안 됨
- 이메일/비번 오타 확인
- Supabase Site URL 에 **앱 package 등록 필요 없음** (REST API 라서) — 그래도 Auth 설정 재확인
- Logcat 에서 `[auth]` 로 필터 → 응답 코드 확인

### Health Connect 지원 안 함
- 폰이 Android 8.0+ 인지
- Play 스토어에서 Health Connect 앱 설치됐는지
- `HealthConnectClient.getSdkStatus()` 반환값이 `SDK_AVAILABLE(2)` 인지

### 권한 거부됨
- Health Connect 앱 열기 → 앱 및 권한 → Strive Monitor → 권한 재설정
- 특정 지표 (HRV 등) 가 Health Connect 에 저장되어 있어야 Grant 가능

### 동기화 실패 (apiError)
- Logcat `[Ktor]` 필터 → 응답 본문 확인
- JWT 만료 → 재로그인
- `submit_my_wearable_data` RPC 존재하는지 (`supabase/wearable-submit.sql`)

### '내 상태' 비어있음 / "데이터 불러오기 실패"
- Logcat `PlayerStatsService` 로 필터 → 응답 본문 확인
- `get_my_stats` RPC 존재 (`supabase/player-stats.sql`)
- 코치 승인 전 선수는 player row 가 없어 ok=false 응답 → 승인 후 재확인

### 자동 동기화 안 돌아가는 것 같음
- Logcat `SyncWorker` 필터 → 실행 로그
- `adb shell dumpsys jobscheduler | grep strive` 로 잡 상태 확인
- 조건: Wi-Fi/모바일 연결 + 배터리 저전력 아님. 둘 중 하나라도 어긋나면 지연
- 강제 실행: Android Studio → Debug → App Inspection → Background Tasks → PeriodicWorkRequest "SyncWorker" → "Run"

## 🔐 보안

- `anonKey` 는 publishable 이라 클라이언트 노출 OK (RLS 가 지켜줌)
- DataStore 는 백업에서 제외 (`backup_rules.xml`)
- Network Security Config 로 HTTP cleartext 차단

## 📱 Phase 3 — Play Console 알파 배포 (예정)

1. Google Play Developer 계정 ($25 일회성) 등록
2. App Signing 키 생성 (`keytool` 또는 Android Studio)
3. Release Build (`./gradlew bundleRelease`) → `.aab` 생성
4. Play Console → 내부 테스트 트랙 → `.aab` 업로드
5. 테스터 이메일 추가 → 초대 링크 공유

---

관련 파일:
- iOS 앱: `../strive-sync-ios/`
- 선수 PWA: `../../frontend/player-form.html`
- Supabase 선수 가입: `../../supabase/self-register.sql`
- Health Connect wearable RPC: `../../supabase/wearable-submit.sql`
