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
    let name_english: String?    // 옛 서버는 보내지 않는다
    let birthdate: String?       // "2008-03-12"

    /// HOME 상단의 둘째 줄: "HONG GILDONG · 2008.03.12"
    var headerDetail: String? {
        let parts = [name_english, birthdate?.replacingOccurrences(of: "-", with: ".")].compactMap { $0 }.filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

struct TodayInput: Codable {
    let hrv: Double?
    let rhr: Double?
    let sleep: Double?
    let hrv_wearable: Double?
    let rhr_wearable: Double?
    let sleep_wearable: Double?
    let session_type: String?
    let session_period: String?
    let rpe: Double?
    let duration_min: Double?
    let srpe_au: Double?
    let injury_reported: Bool?
    // GPS (코치 CSV 업로드)
    let total_distance_m: Double?
    let hsr_distance_m: Double?
    let sprint_distance_m: Double?
    let max_velocity_kmh: Double?
    let player_load: Double?
    let distance_per_min_m: Double?
    let gps_sessions: [GpsPeriod]?
    // 모닝 웰니스 (Google Sheets 유입)
    let wellness_sleep: Double?
    let wellness_fatigue: Double?
    let wellness_soreness: Double?
    let wellness_stress: Double?
    let wellness_mood: Double?
    let wellness_total: Double?
    let weight_kg: Double?

    /// 소스 우선순위로 집계
    var displayHRV: Double? { hrv ?? hrv_wearable }
    var displayRHR: Double? { rhr ?? rhr_wearable }
    var displaySleep: Double? { sleep ?? sleep_wearable }

    var hasGPS: Bool {
        total_distance_m != nil || player_load != nil || max_velocity_kmh != nil
    }

    var hasWellness: Bool {
        wellness_total != nil || wellness_sleep != nil || wellness_mood != nil
    }
}

/// 오늘 GPS 세션 중 시간대와 훈련 시간만 쓴다
struct GpsPeriod: Codable {
    let period: String?
    let duration_min: Double?
}

enum SessionTime {
    static let range = 5...240
    static let presets = [45, 60, 75, 90, 105, 120]

    /// 훈련 시간을 물어볼지. 센터 회원과 개인 선수이고 그 시간대의 GPS 시간이 없을 때만 (구단 선수는 코치가 GPS 를 올린다)
    static func shouldAsk(teamId: String?, center: Bool, gps: [GpsPeriod]?, period: String?) -> Bool {
        guard center || teamId == "personal", let period else { return false }
        return !(gps ?? []).contains { ($0.duration_min ?? 0) > 0 && ($0.period == nil || $0.period == period) }
    }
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
    let duration_min: Double?
    let session_period: String?
    let srpe_au: Double?
    // GPS 추세
    let total_distance_m: Double?
    let hsr_distance_m: Double?
    let sprint_distance_m: Double?
    let max_velocity_kmh: Double?
    let player_load: Double?
    // 모닝 웰니스 추세 (총점 + 5세부)
    let wellness_total: Double?
    let wellness_sleep: Double?
    let wellness_fatigue: Double?
    let wellness_soreness: Double?
    let wellness_stress: Double?
    let wellness_mood: Double?
    let weight_kg: Double?

    var id: String { date }
}

struct InjuryEntry: Codable, Identifiable {
    let date: String
    let pain_areas: [String]?

    var id: String { date }
}
