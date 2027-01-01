// SessionInputService.swift — 선수 본인 세션 입력 (간소화 버전).
// 입력: 오전/오후/야간, RPE (1-10), 특이사항. 센터 회원과 개인 선수는 그 시간대 GPS 가 없을 때 훈련 시간도 넣는다.
// RPC: submit_my_daily_input(p_date, p_payload, ...)

import Foundation

struct SessionInputResponse: Codable {
    let ok: Bool
    let player_id: String?
    let date: String?
    let error: String?
    let message: String?
}

enum SessionPeriod: String, CaseIterable, Identifiable {
    case morning = "morning"
    case afternoon = "afternoon"
    case evening = "evening"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .morning: return "오전"
        case .afternoon: return "오후"
        case .evening: return "야간"
        }
    }
    var icon: String {
        switch self {
        case .morning: return "sun.max.fill"
        case .afternoon: return "sun.horizon.fill"
        case .evening: return "moon.stars.fill"
        }
    }
}

final class SessionInputService {
    static let shared = SessionInputService()

    enum ServiceError: LocalizedError {
        case notLoggedIn
        case networkError(String)
        case apiError(String)

        var errorDescription: String? {
            switch self {
            case .notLoggedIn: return "로그인이 필요합니다."
            case .networkError(let m): return "네트워크 오류: \(m)"
            case .apiError(let m): return "서버 오류: \(m)"
            }
        }
    }

    /// 선수가 오늘 세션 저장. 날짜는 기기 로컬 TZ 기준.
    /// durationMin 은 GPS 가 없는 센터 회원과 개인 선수만 보낸다. GPS 가 올라오면 분석은 GPS 시간을 먼저 쓴다.
    func submit(
        date: Date,
        period: SessionPeriod,
        rpe: Int,
        durationMin: Int? = nil,
        note: String?
    ) async throws -> SessionInputResponse {
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw ServiceError.notLoggedIn
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/submit_my_daily_input") else {
            throw ServiceError.networkError("invalid URL")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        // 기기 로컬 TZ 사용 — 해외 소집 시 폰의 현지 시간대 자동 반영.
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = TimeZone.current
        let dateStr = f.string(from: date)

        var session: [String: Any] = [
            "session_period": period.rawValue,
            "rpe": rpe,
        ]
        if let n = note, !n.isEmpty {
            session["note"] = n
        }
        var load: [String: Any] = [
            "rpe": rpe,
            "session_period": period.rawValue,
        ]
        if let d = durationMin { load["duration_min"] = d }
        let payload: [String: Any] = [
            "session": session,
            "internal_load": load,
            "submitted_source": "ios_native",
        ]

        let body: [String: Any] = [
            "p_date": dateStr,
            "p_payload": payload,
        ]
        req.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse else {
            throw ServiceError.networkError("응답 없음")
        }
        if http.statusCode != 200 {
            let b = String(data: data, encoding: .utf8) ?? "status \(http.statusCode)"
            throw ServiceError.apiError(b.prefix(200).description)
        }
        return try JSONDecoder().decode(SessionInputResponse.self, from: data)
    }
}
