// Config.swift — Strive Sync iOS 앱 상수.
// Supabase 프로젝트 URL + anon key + background task identifier.

import Foundation

/// 구단용과 퍼포먼스 센터용은 DB와 계정이 따로다. 로그인할 때 고르고, 고른 값은 로그인 정보와 함께 저장한다.
/// 안드로이드 config/Config.kt 의 Server 와 같은 값
enum Server: String, Codable, CaseIterable {
    case club, center

    var url: String {
        switch self {
        case .club:   return "https://zxmminqdsmyoafpudtqr.supabase.co"
        case .center: return "https://ujddfrkvilnzoaomgfiz.supabase.co"
        }
    }
    /// 화면에 드러나도 되는 공개 키. 자료는 로그인과 DB 권한 규칙이 지킨다
    var anonKey: String {
        switch self {
        case .club:   return "sb_publishable__KqWDcJ_3-PIhwHIm6OzHg_9R2Fb6O5"
        case .center: return "sb_publishable_3v1g32GdjHXLq5HoTKEtug_yR04D40P"
        }
    }
    var label: String { self == .club ? "구단" : "센터" }
    var hint: String { self == .club ? "구단 선수와 개인 선수" : "퍼포먼스 센터에서 레슨받는 회원" }
}

enum Config {
    private static let serverKey = "loginServer"
    /// 지금 쓰는 서버. 로그인한 동안에는 바꾸지 않는다
    static var server = Server(rawValue: UserDefaults.standard.string(forKey: serverKey) ?? "") ?? .club {
        didSet { UserDefaults.standard.set(server.rawValue, forKey: serverKey) }
    }
    static var isCenter: Bool { server == .center }
    static var supabaseURL: String { server.url }
    static var anonKey: String { server.anonKey }

    /// 스태프에게 안내하는 웹 주소
    static var webURL: String {
        "https://kisuhw19-commits.github.io/strive-athlete-monitor/" + (isCenter ? "center/index.html" : "frontend/coach-dashboard.html")
    }

    /// 개인정보 처리방침. 안드로이드 config/Config.kt 와 같은 주소
    static let privacyURL = "https://kisuhw19-commits.github.io/strive-athlete-monitor/docs/privacy.html"

    // BGTaskSchedulerPermittedIdentifiers (Info.plist) 와 동일해야 함
    static let backgroundTaskIdentifier = "com.strive.athletemonitor.daily-sync"

    // WHOOP OAuth client ID (앱이 authorize URL 조립용).
    // Client Secret 은 Supabase Edge Function Secret 에만 존재.
    // ⚠ 사용자가 WHOOP Developer 에서 발급받은 Client ID 로 교체 필요.
    static let whoopClientId = "640f523e-ebbe-4686-9f4e-f878f6a342c5"
}
