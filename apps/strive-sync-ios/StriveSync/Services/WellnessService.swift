// WellnessService.swift — 선수 본인 아침 웰니스 입력.
// RPC: submit_my_wellness (자기 player_id 고정, daily_inputs.payload.wellness_self_report 에 저장)

import Foundation

struct WellnessInput {
    var sleepHours: Double?
    var fatigue: Int?
    var soreness: Int?
    var stress: Int?
    var mood: Int?
    var weightKg: Double?
    var note: String?
    var pain: Bool?            // nil = 답하지 않음
    var painAreas: [String] = []
    var painDetail: String?

    static let painAreaOptions = ["허벅지 앞", "햄스트링", "사타구니", "엉덩이", "종아리", "무릎", "발목", "발", "허리", "어깨", "기타"]
}

final class WellnessService {
    static let shared = WellnessService()

    enum ServiceError: LocalizedError {
        case notLoggedIn
        case networkError(String)
        case apiError(String)

        var errorDescription: String? {
            switch self {
            case .notLoggedIn:        return "로그인이 필요합니다."
            case .networkError(let m):return "네트워크 오류: \(m)"
            case .apiError(let m):    return "서버 오류: \(m)"
            }
        }
    }

    @discardableResult
    func submit(_ input: WellnessInput, date: Date = Date()) async throws -> SessionInputResponse {
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw ServiceError.notLoggedIn
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/submit_my_wellness") else {
            throw ServiceError.networkError("invalid URL")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.timeZone = TimeZone.current
        var body: [String: Any] = [ "p_date": f.string(from: date) ]
        if let v = input.sleepHours { body["p_sleep_hours"] = v }
        if let v = input.fatigue    { body["p_fatigue"] = v }
        if let v = input.soreness   { body["p_soreness"] = v }
        if let v = input.stress     { body["p_stress"] = v }
        if let v = input.mood       { body["p_mood"] = v }
        if let v = input.weightKg   { body["p_weight_kg"] = v }
        if let n = input.note, !n.isEmpty { body["p_note"] = n }
        if let pain = input.pain {
            body["p_pain"] = pain
            if pain {
                body["p_pain_areas"] = input.painAreas
                body["p_pain_detail"] = input.painDetail ?? ""
            }
        }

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
