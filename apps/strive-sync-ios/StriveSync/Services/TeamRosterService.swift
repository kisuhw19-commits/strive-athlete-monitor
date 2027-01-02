// TeamRosterService.swift — 팀 선수 로스터 조회 + GPS submit RPC 호출.

import Foundation

struct RosterPlayer: Codable, Identifiable, Hashable {
    let id: String
    let display_name: String?
}

struct RosterResponse: Codable {
    let ok: Bool
    let team_id: String?
    let players: [RosterPlayer]?
    let error: String?
}

struct GpsSubmitResponse: Codable {
    let ok: Bool
    let player_id: String?
    let date: String?
    let session_type: String?
    let error: String?
}

final class TeamRosterService {
    static let shared = TeamRosterService()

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

    // MARK: - 팀 로스터

    func fetchRoster(teamId: String) async throws -> [RosterPlayer] {
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw ServiceError.notLoggedIn
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/get_team_roster") else {
            throw ServiceError.networkError("invalid URL")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["p_team_id": teamId])

        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse else {
            throw ServiceError.networkError("응답 없음")
        }
        if http.statusCode != 200 {
            let body = String(data: data, encoding: .utf8) ?? "status \(http.statusCode)"
            throw ServiceError.apiError(body.prefix(200).description)
        }
        let decoded = try JSONDecoder().decode(RosterResponse.self, from: data)
        if !decoded.ok {
            throw ServiceError.apiError(decoded.error ?? "roster fetch failed")
        }
        return decoded.players ?? []
    }

    /// 파일 하나를 다 올린 뒤 저장된 선수들에게 한 번 알린다. 알리지 못해도 저장은 그대로 성공이다 (supabase/training-data.sql)
    func notifyUploaded(teamId: String, date: Date, playerIds: [String]) async {
        guard !playerIds.isEmpty, let token = await SupabaseAuth.shared.validAccessToken(),
              let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/notify_gps_uploaded") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: Any] = ["p_team_id": teamId, "p_date": DateFormatter.yyyyMMddSeoul.string(from: date), "p_period": NSNull(), "p_player_ids": playerIds]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        _ = try? await URLSession.shared.data(for: req)
    }

    // MARK: - GPS 세션 제출

    func submitGpsSession(
        playerId: String,
        date: Date,
        sessionType: String,
        gps: [String: Any],
        note: String?
    ) async throws -> GpsSubmitResponse {
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw ServiceError.notLoggedIn
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/submit_gps_session") else {
            throw ServiceError.networkError("invalid URL")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = TimeZone(identifier: "Asia/Seoul") ?? .current
        let dateStr = f.string(from: date)

        var body: [String: Any] = [
            "p_player_id": playerId,
            "p_date": dateStr,
            "p_session_type": sessionType,
            "p_gps": gps
        ]
        if let n = note { body["p_note"] = n }
        req.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse else {
            throw ServiceError.networkError("응답 없음")
        }
        if http.statusCode != 200 {
            let b = String(data: data, encoding: .utf8) ?? "status \(http.statusCode)"
            throw ServiceError.apiError(b.prefix(200).description)
        }
        return try JSONDecoder().decode(GpsSubmitResponse.self, from: data)
    }
}
