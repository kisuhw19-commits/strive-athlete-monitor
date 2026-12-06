// PlayerStatsService.swift — 선수 본인 자기 데이터 조회.
// 호출: get_my_stats() RPC
// §6.2 Q8: 처방 결정은 응답에 포함 X. Tier/raw 지표/추세만.

import Foundation

final class PlayerStatsService {
    static let shared = PlayerStatsService()

    enum StatsError: LocalizedError {
        case notLoggedIn
        case networkError(String)
        case apiError(String)
        case decodeError(String)

        var errorDescription: String? {
            switch self {
            case .notLoggedIn: return "로그인이 필요합니다."
            case .networkError(let m): return "네트워크 오류: \(m)"
            case .apiError(let m): return "서버 오류: \(m)"
            case .decodeError(let m): return "응답 해석 실패: \(m)"
            }
        }
    }

    func fetch() async throws -> PlayerStats {
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw StatsError.notLoggedIn
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/get_my_stats") else {
            throw StatsError.networkError("invalid URL")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = "{}".data(using: .utf8)

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse else {
                throw StatsError.networkError("응답 없음")
            }
            if http.statusCode != 200 {
                let bodyStr = String(data: data, encoding: .utf8) ?? "status \(http.statusCode)"
                throw StatsError.apiError(bodyStr.prefix(200).description)
            }
            do {
                return try JSONDecoder().decode(PlayerStats.self, from: data)
            } catch {
                let bodyStr = String(data: data, encoding: .utf8) ?? ""
                throw StatsError.decodeError("\(error) · body=\(bodyStr.prefix(200))")
            }
        } catch let e as StatsError {
            throw e
        } catch {
            throw StatsError.networkError(error.localizedDescription)
        }
    }
}

// MARK: - 응답 모델

struct PlayerStats: Codable {
    let ok: Bool
    let error: String?
    let today_iso: String?
    let player: PlayerInfo?
    let today: TodayInput?
    let report_today: TodayReport?
    let last_7d: [DayPoint]?
    let injuries_30d: [InjuryEntry]?
}

struct PlayerInfo: Codable {
    let id: String?
    let display_name: String?
    let team_id: String?
    let position: String?
    let jersey: String?
}

struct TodayInput: Codable {
    let hrv: Double?
    let rhr: Double?
    let sleep: Double?
    let hrv_wearable: Double?
    let rhr_wearable: Double?
    let sleep_wearable: Double?
    let session_type: String?
    let rpe: Double?
    let duration_min: Double?
    let srpe_au: Double?
    let injury_reported: Bool?

    /// 소스 우선순위로 집계
    var displayHRV: Double? { hrv ?? hrv_wearable }
    var displayRHR: Double? { rhr ?? rhr_wearable }
    var displaySleep: Double? { sleep ?? sleep_wearable }
}

struct TodayReport: Codable {
    let tier: String?
    let confidence: String?
    let acwr: Double?
    let monotony: Double?
    let wellness_score: Double?
}

struct DayPoint: Codable, Identifiable {
    let date: String
    let hrv: Double?
    let rhr: Double?
    let sleep: Double?
    let rpe: Double?
    let srpe_au: Double?

    var id: String { date }
}

struct InjuryEntry: Codable, Identifiable {
    let date: String
    let pain_areas: [String]?

    var id: String { date }
}
