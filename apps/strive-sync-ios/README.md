# Strive Monitor (iOS 네이티브 앱)

> 앱 디스플레이 이름: **Strive Monitor** · 코드명 (Product Name): StriveSync
> Bundle ID: `com.sitng13.StriveSync2026` · 최소 iOS: 17.0 · iPhone 전용

Apple Watch / Apple HealthKit 데이터 (HRV · 안정시 심박 · 수면) 를 Supabase 로 자동 전송하는 선수용 iOS 앱.

## 현재 상태 (2026-11-30)

- ✅ 실 e2e 녹색: Apple Watch → iPhone HealthKit → `submit_my_wearable_data` RPC → Supabase (A-Minjun HRV SDNN · RHR · Sleep 전부 apple_health 소스로 노출)
- ✅ App Store Connect 등록 완료
- ⏳ **TestFlight 외부 테스팅 Beta App Review 심사 대기 중** (2026-11-30 제출)

## 프로젝트 셋업 (XcodeGen)

Xcode UI 로 프로젝트를 만들면 대소문자 꼬임·Info.plist 경로 문제가 반복 발생. **반드시 XcodeGen 으로 생성**.

### 1. 1회 설치
```bash
brew install xcodegen
```

### 2. 프로젝트 재생성
```bash
cd apps/strive-sync-ios
rm -rf StriveSync.xcodeproj           # 기존 있으면 지움 (안전)
xcodegen generate
open StriveSync.xcodeproj
```

### 3. Xcode 열고 1회만 수동 설정
- **Signing & Capabilities** → Team 선택 (본인 Apple Developer 계정)
- Bundle Identifier 가 `com.sitng13.StriveSync2026` 로 보이는지 확인
- Signing 자동이 아니면 체크 ON

> ⚠️ `xcodegen generate` 를 다시 돌리면 Team 이 비워질 수 있음 → 재선택.

### 4. 실 iPhone 빌드
- USB 로 iPhone 연결 → 상단 디바이스에서 선택 → ▶️
- 처음에는 iPhone 설정 → 일반 → VPN 및 기기 관리 → 개발자 앱 → **신뢰** 필요
- "앱을 확인할 수 없음" 뜨면 Wi-Fi 끄고 **셀룰러** 로 재시도 (캡티브 포털 회피)

## 파일 구조

```
apps/strive-sync-ios/
├── README.md               — 이 문서
├── project.yml             — XcodeGen 프로젝트 스펙 (Info.plist 키 포함)
├── app-icon-1024.png       — 1024×1024 AppStore 아이콘
└── StriveSync/
    ├── StriveSyncApp.swift                 — @main · BGTask 등록
    ├── Config.swift                        — Supabase URL/anon key/BGTask ID
    ├── Info.plist                          — ⚠️ XcodeGen 이 매번 덮어씀 (project.yml 의 info.properties 가 single source of truth)
    ├── StriveSync.entitlements             — HealthKit capability
    ├── Assets.xcassets/AppIcon.appiconset/ — 1024 아이콘
    ├── Models/AuthSession.swift            — 세션 + DTO
    ├── Services/
    │   ├── SupabaseAuth.swift              — 로그인·refresh token Keychain·만료 5분 전 자동 갱신
    │   ├── HealthKitService.swift          — HRV SDNN + RHR + Sleep (24h) 읽기
    │   ├── SyncService.swift               — submit_my_wearable_data RPC
    │   └── BackgroundSyncScheduler.swift   — BGAppRefreshTask (8h 간격 재예약)
    └── Views/
        ├── RootView.swift                  — 로그인/메인 라우팅
        ├── LoginView.swift                 — 이메일/비번 폼
        └── MainView.swift                  — Health 권한 · 최신 지표 · 동기화 토글/버튼 · 로그아웃
```

## XcodeGen 지뢰 — Info.plist 커스텀 키

`project.yml` 의 `targets.StriveSync.info.path: StriveSync/Info.plist` 는 **매 재생성 시 Info.plist 를 덮어씀**. 커스텀 키 (UILaunchScreen · CFBundleIconName · NSHealthShareUsageDescription · BGTaskSchedulerPermittedIdentifiers · ITSAppUsesNonExemptEncryption 등) 를 Info.plist 파일에 직접 써봤자 재생성하면 전부 날아감.

**정답**: 모든 커스텀 키를 `project.yml` 의 `info.properties:` 블록에 선언. 거기서 재생성 때마다 Info.plist 로 재주입됨. 현재 `project.yml` 에 이미 다음이 들어 있음:
- `CFBundleDisplayName: Strive Monitor`
- `CFBundleIconName: AppIcon`
- `UILaunchScreen` (빈 dict — 흰 배경)
- `NSHealthShareUsageDescription` + `NSHealthUpdateUsageDescription`
- `BGTaskSchedulerPermittedIdentifiers`
- `UIBackgroundModes: [fetch, processing]`
- `UISupportedInterfaceOrientations: [Portrait]`
- `UIRequiredDeviceCapabilities: [arm64]`
- `ITSAppUsesNonExemptEncryption: false` (Export Compliance 자동 통과)

## Archive · TestFlight 업로드

### 사전 체크
```bash
cd apps/strive-sync-ios
xcodegen generate           # project.yml 변경 후 매번
open StriveSync.xcodeproj
```
Xcode → Product → **Clean Build Folder** (⇧⌘K)

### Archive
- 상단 디바이스에서 "Any iOS Device (arm64)" 선택
- **Product → Archive**
- 끝나면 Organizer 자동 열림

### Validate (업로드 전 검증)
- Organizer → Distribute App → **App Store Connect → Validate App**
- 검증 통과해야 Upload 가능

### Upload
- Validate 통과 → Distribute → Upload
- App Store Connect 에 Processing 상태로 5~30분 대기

## 트러블슈팅

### "App ID cannot be registered"
Bundle ID 가 이전 삭제된 프로젝트에서 Apple 측에 남아있음 → 뒤에 suffix 붙여 유니크하게 (`StriveSync2026` 같은 식).

### "App name already in use"
App Store Connect 의 App Name 이 본인 계정 내에서 중복. `CFBundleDisplayName` 를 다른 이름으로 바꿔서 우회 (현재 "Strive Monitor" 사용).

### "Missing launch screen / CFBundleIconName / 120x120 icon"
`project.yml` 의 `info.properties` 와 `ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon` 재확인. **Assets.xcassets 는 반드시 `StriveSync/` 폴더 안에 있어야 함** (바깥에 있으면 빌드에 포함 안 됨).

### "앱을 확인할 수 없음 — 인터넷 연결 필요"
Wi-Fi 가 캡티브 포털인 경우. Wi-Fi 끄고 **셀룰러** 로 재시도.

### "Developer disk image could not be mounted"
iPhone iOS 버전이 Xcode 보다 최신. 조치:
- iPhone: 설정 → 개인정보 보호 및 보안 → **개발자 모드 ON** → 재부팅
- Xcode: Window → Devices and Simulators → iPhone 선택 → "Preparing device" 10~30분 대기

### `not_a_player` 응답
`team_members` 테이블에 player role 로 매핑 안 됨:
```sql
insert into team_members (user_id, team_id, role, player_id) values
  ('<선수 user UUID>'::uuid, 'fc-strive', 'player', 'A-Minjun');
```

## 첫 실행 체크리스트

1. 로그인 → 선수 계정 이메일/비번
2. **"🏥 Health 접근 허용"** → HRV · RHR · Sleep 전부 허용
3. **"🔄 지금 동기화"** → `✓ 전송됨 (A-Minjun · 2026-XX-XX)` 떴으면 성공
4. (선택) **"매일 자동 동기화"** 토글 ON → BGAppRefreshTask 가 8시간 간격으로 재시도

## 관련 메모리
- [[xcodegen-infoplist-gotcha]] — info.path 덮어쓰기 패턴
- [[current-state]] — 전체 프로젝트 상태 (2026-11-30)
