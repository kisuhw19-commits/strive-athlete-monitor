// Config.swift — Strive Sync iOS 앱 상수.
// Supabase 프로젝트 URL + anon key + background task identifier.

import Foundation

enum Config {
    static let supabaseURL = "https://zxmminqdsmyoafpudtqr.supabase.co"
    static let anonKey = "sb_publishable__KqWDcJ_3-PIhwHIm6OzHg_9R2Fb6O5"

    /// 의무 트레이너·구단 관계자에게 안내하는 웹 주소
    static let webURL = "https://kisuhw19-commits.github.io/strive-athlete-monitor/frontend/coach-dashboard.html"

    // BGTaskSchedulerPermittedIdentifiers (Info.plist) 와 동일해야 함
    static let backgroundTaskIdentifier = "com.strive.athletemonitor.daily-sync"

    // WHOOP OAuth client ID (앱이 authorize URL 조립용).
    // Client Secret 은 Supabase Edge Function Secret 에만 존재.
    // ⚠ 사용자가 WHOOP Developer 에서 발급받은 Client ID 로 교체 필요.
    static let whoopClientId = "640f523e-ebbe-4686-9f4e-f878f6a342c5"
}
