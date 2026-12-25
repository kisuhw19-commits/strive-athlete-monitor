// PlayerGpsService.swift — 선수 본인 GPS 데이터 업로드 (수치 입력 + 이미지).
// RPC: submit_my_gps_session, Storage bucket: gps-screenshots

import Foundation
import UIKit

struct PlayerGpsMetrics {
    var td_m: Double?
    var hsr_m: Double?
    var sprint_m: Double?
    var acc_count: Int?
    var dec_count: Int?
    var max_v_kph: Double?
    var duration_min: Double?

    var isEmpty: Bool {
        td_m == nil && hsr_m == nil && sprint_m == nil
        && acc_count == nil && dec_count == nil && max_v_kph == nil
    }

    func toJsonDict() -> [String: Any] {
        var d: [String: Any] = [:]
        if let v = td_m        { d["td_m"] = v }
        if let v = hsr_m       { d["hsr_m"] = v }
        if let v = sprint_m    { d["sprint_m"] = v }
        if let v = acc_count   { d["acc_count"] = v }
        if let v = dec_count   { d["dec_count"] = v }
        if let v = max_v_kph   { d["max_v_kph"] = v }
        if let v = duration_min{ d["duration_min"] = v }
        return d
    }
}

final class PlayerGpsService {
    static let shared = PlayerGpsService()

    enum ServiceError: LocalizedError {
        case notLoggedIn
        case networkError(String)
        case apiError(String)
        case storageError(String)
        case invalidImage

        var errorDescription: String? {
            switch self {
            case .notLoggedIn:        return "로그인이 필요합니다."
            case .networkError(let m):return "네트워크 오류: \(m)"
            case .apiError(let m):    return "서버 오류: \(m)"
            case .storageError(let m):return "이미지 업로드 실패: \(m)"
            case .invalidImage:       return "이미지를 쓸 수 없어요. 다른 이미지를 골라 주세요."
            }
        }
    }

    /// 수치만 제출 (이미지 없음)
    @discardableResult
    func submitMetrics(
        date: Date,
        period: SessionPeriod,
        metrics: PlayerGpsMetrics
    ) async throws -> SessionInputResponse {
        try await submit(date: date, period: period, metrics: metrics, imagePath: nil, source: "player_manual")
    }

    /// 이미지 + (선택적) 수치 제출. 이미지를 먼저 Storage 업로드.
    @discardableResult
    func submitImage(
        date: Date,
        period: SessionPeriod,
        image: UIImage,
        metrics: PlayerGpsMetrics
    ) async throws -> SessionInputResponse {
        // 1) 선수 playerId 조회 (Storage 폴더명)
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw ServiceError.notLoggedIn
        }
        let playerId = try await fetchMyPlayerId(token: token)
        // 2) JPEG 변환 (품질 0.6, 최대 2MB 제한)
        guard let jpeg = image.jpegData(compressionQuality: 0.6) else {
            throw ServiceError.invalidImage
        }
        if jpeg.count > 4 * 1024 * 1024 {
            throw ServiceError.invalidImage
        }
        let fmt = DateFormatter()
        fmt.dateFormat = "yyyy-MM-dd"
        fmt.timeZone = TimeZone.current
        let dateStr = fmt.string(from: date)
        let fileName = "\(dateStr)-\(UUID().uuidString.prefix(8)).jpg"
        let objectPath = "\(playerId)/\(fileName)"

        // 3) Storage upload
        try await uploadToStorage(token: token, path: objectPath, data: jpeg)

        // 4) RPC 호출
        return try await submit(
            date: date,
            period: period,
            metrics: metrics,
            imagePath: objectPath,
            source: "player_image"
        )
    }

    // MARK: - internal

    private func submit(
        date: Date,
        period: SessionPeriod,
        metrics: PlayerGpsMetrics,
        imagePath: String?,
        source: String
    ) async throws -> SessionInputResponse {
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw ServiceError.notLoggedIn
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/submit_my_gps_session") else {
            throw ServiceError.networkError("invalid URL")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let fmt = DateFormatter()
        fmt.dateFormat = "yyyy-MM-dd"
        fmt.timeZone = TimeZone.current
        let dateStr = fmt.string(from: date)

        var body: [String: Any] = [
            "p_date": dateStr,
            "p_session_type": "training",
            "p_session_period": period.rawValue,
            "p_source": source,
            "p_metrics": metrics.toJsonDict(),
        ]
        if let p = imagePath { body["p_image_path"] = p }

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

    private func fetchMyPlayerId(token: String) async throws -> String {
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/get_my_player_id") else {
            throw ServiceError.networkError("invalid URL")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = "{}".data(using: .utf8)
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
            throw ServiceError.networkError("player_id 조회 실패")
        }
        // RPC 는 string 반환
        if let s = try? JSONDecoder().decode(String.self, from: data) {
            return s
        }
        if let str = String(data: data, encoding: .utf8)?
            .trimmingCharacters(in: .init(charactersIn: " \n\t\"")) {
            return str
        }
        throw ServiceError.networkError("player_id 파싱 실패")
    }

    private func uploadToStorage(token: String, path: String, data: Data) async throws {
        let encoded = path.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? path
        guard let url = URL(string: "\(Config.supabaseURL)/storage/v1/object/gps-screenshots/\(encoded)") else {
            throw ServiceError.storageError("invalid url")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("image/jpeg", forHTTPHeaderField: "Content-Type")
        req.setValue("3600", forHTTPHeaderField: "Cache-Control")
        req.httpBody = data
        let (respData, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            let b = String(data: respData, encoding: .utf8) ?? ""
            throw ServiceError.storageError("status \((resp as? HTTPURLResponse)?.statusCode ?? 0) \(b.prefix(200))")
        }
    }
}
