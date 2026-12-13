// BodyCompositionService.swift — 체성분 입력/조회 RPC.

import Foundation

struct BodyCompositionResponse: Codable {
    let ok: Bool
    let player_id: String?
    let date: String?
    let error: String?
    let message: String?
}

struct BodyCompositionEntry: Codable, Identifiable {
    let date: String
    let weight_kg: Double?
    let height_cm: Double?
    let fat_mass_kg: Double?
    let fat_pct: Double?
    let skeletal_muscle_kg: Double?
    let note: String?
    let submitted_at: String?

    var id: String { date }
}

struct BodyCompositionHistoryResponse: Codable {
    let ok: Bool
    let entries: [BodyCompositionEntry]?
    let error: String?
}

final class BodyCompositionService {
    static let shared = BodyCompositionService()

    enum ServiceError: LocalizedError {
        case notLoggedIn, networkError(String), apiError(String)
        var errorDescription: String? {
            switch self {
            case .notLoggedIn: return "로그인이 필요합니다."
            case .networkError(let m): return "네트워크 오류: \(m)"
            case .apiError(let m): return "서버 오류: \(m)"
            }
        }
    }

    func submit(
        date: Date,
        weightKg: Double?,
        heightCm: Double?,
        fatMassKg: Double?,
        fatPct: Double?,
        skeletalMuscleKg: Double?,
        note: String?
    ) async throws -> BodyCompositionResponse {
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw ServiceError.notLoggedIn
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/submit_my_body_composition") else {
            throw ServiceError.networkError("invalid URL")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = TimeZone.current

        var body: [String: Any] = ["p_date": f.string(from: date)]
        if let v = weightKg         { body["p_weight_kg"] = v }
        if let v = heightCm         { body["p_height_cm"] = v }
        if let v = fatMassKg        { body["p_fat_mass_kg"] = v }
        if let v = fatPct           { body["p_fat_pct"] = v }
        if let v = skeletalMuscleKg { body["p_skeletal_muscle_kg"] = v }
        if let n = note, !n.isEmpty { body["p_note"] = n }

        req.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse else {
            throw ServiceError.networkError("응답 없음")
        }
        if http.statusCode != 200 {
            let b = String(data: data, encoding: .utf8) ?? "status \(http.statusCode)"
            throw ServiceError.apiError(b.prefix(200).description)
        }
        return try JSONDecoder().decode(BodyCompositionResponse.self, from: data)
    }

    func history(limit: Int = 20) async throws -> [BodyCompositionEntry] {
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw ServiceError.notLoggedIn
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/get_my_body_composition_history") else {
            throw ServiceError.networkError("invalid URL")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["p_limit": limit])

        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
            throw ServiceError.apiError("status \((resp as? HTTPURLResponse)?.statusCode ?? 0)")
        }
        let decoded = try JSONDecoder().decode(BodyCompositionHistoryResponse.self, from: data)
        return decoded.entries ?? []
    }
}
