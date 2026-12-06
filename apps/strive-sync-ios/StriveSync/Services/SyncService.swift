// SyncService.swift — HealthKit 데이터를 Supabase 로 전송.
// 호출: submit_my_wearable_data(p_date, p_source="apple_health", p_data: jsonb)

import Foundation

final class SyncService {
    static let shared = SyncService()

    enum SyncError: LocalizedError {
        case notLoggedIn
        case networkError(String)
        case apiError(String)
        case noData

        var errorDescription: String? {
            switch self {
            case .notLoggedIn: return "로그인이 필요합니다."
            case .networkError(let m): return "네트워크 오류: \(m)"
            case .apiError(let m): return "서버 오류: \(m)"
            case .noData: return "HealthKit 에서 읽을 데이터가 없습니다."
            }
        }
    }

    struct SubmitResponse: Codable {
        let ok: Bool
        let player_id: String?
        let date: String?
        let source: String?
        let error: String?
        let message: String?
        let fields_received: [String]?
    }

    @discardableResult
    func syncNow() async throws -> SubmitResponse {
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw SyncError.notLoggedIn
        }
        let reading = await HealthKitService.shared.latestReading()
        if reading.hrvMs == nil && reading.rhrBpm == nil && reading.sleepHours == nil {
            throw SyncError.noData
        }
        return try await submit(reading: reading, jwt: token)
    }

    // MARK: - Backfill

    struct BackfillProgress {
        let current: Int   // 완료된 날짜 수
        let total: Int     // 총 날짜 수
        let lastDate: String?  // 방금 처리한 날짜 ISO
    }

    struct BackfillResult {
        let total: Int
        let succeeded: Int
        let noData: Int
        let failed: Int
        let errors: [String]
    }

    /// 지난 `days` 일 (오늘 제외) HealthKit 데이터를 날짜별로 Supabase 로 전송.
    /// - Parameter progress: 각 날짜 완료 시 호출 (Main 쪽에서 UI 업데이트용)
    func backfill(
        days: Int,
        progress: ((BackfillProgress) -> Void)? = nil
    ) async throws -> BackfillResult {
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw SyncError.notLoggedIn
        }
        let readings = await HealthKitService.shared.readingsForDaysBack(days)
        if readings.isEmpty { throw SyncError.noData }

        var succeeded = 0
        var noData = 0
        var failed = 0
        var errors: [String] = []

        for (idx, r) in readings.enumerated() {
            await MainActor.run {
                progress?(BackfillProgress(
                    current: idx, total: readings.count, lastDate: r.dateIso
                ))
            }

            if r.hrvMs == nil && r.rhrBpm == nil && r.sleepHours == nil {
                noData += 1
                continue
            }
            do {
                let resp = try await submitDay(
                    dateIso: r.dateIso,
                    dayStart: r.dayStart,
                    hrv: r.hrvMs, rhr: r.rhrBpm, sleep: r.sleepHours,
                    jwt: token
                )
                if resp.ok { succeeded += 1 } else {
                    failed += 1
                    if let e = resp.error { errors.append("\(r.dateIso): \(e)") }
                }
            } catch {
                failed += 1
                errors.append("\(r.dateIso): \(error.localizedDescription)")
            }
        }
        await MainActor.run {
            progress?(BackfillProgress(
                current: readings.count, total: readings.count, lastDate: nil
            ))
        }
        return BackfillResult(
            total: readings.count,
            succeeded: succeeded,
            noData: noData,
            failed: failed,
            errors: errors
        )
    }

    private func submitDay(
        dateIso: String, dayStart: Date,
        hrv: Double?, rhr: Double?, sleep: Double?,
        jwt: String
    ) async throws -> SubmitResponse {
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/submit_my_wearable_data") else {
            throw SyncError.networkError("invalid URL")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(jwt)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let iso = ISO8601DateFormatter()
        var dataDict: [String: Any] = [
            "recorded_at": iso.string(from: dayStart),
            "backfilled": true
        ]
        if let v = hrv { dataDict["hrv_sdnn_ms"] = v }
        if let v = rhr { dataDict["resting_hr_bpm"] = v }
        if let v = sleep { dataDict["sleep_hours"] = v }

        let body: [String: Any] = [
            "p_date": dateIso,
            "p_source": "apple_health",
            "p_data": dataDict
        ]
        req.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (respData, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse else {
            throw SyncError.networkError("응답 없음")
        }
        if http.statusCode != 200 {
            let bodyStr = String(data: respData, encoding: .utf8) ?? "status \(http.statusCode)"
            throw SyncError.apiError(bodyStr.prefix(200).description)
        }
        return try JSONDecoder().decode(SubmitResponse.self, from: respData)
    }

    private func submit(
        reading: HealthKitService.Reading,
        jwt: String
    ) async throws -> SubmitResponse {
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/submit_my_wearable_data") else {
            throw SyncError.networkError("invalid URL")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(jwt)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let iso = ISO8601DateFormatter()
        let today = DateFormatter.yyyyMMddSeoul.string(from: Date())

        var dataDict: [String: Any] = [
            "recorded_at": iso.string(from: reading.recordedAt)
        ]
        if let v = reading.hrvMs { dataDict["hrv_sdnn_ms"] = v }
        if let v = reading.rhrBpm { dataDict["resting_hr_bpm"] = v }
        if let v = reading.sleepHours { dataDict["sleep_hours"] = v }

        let body: [String: Any] = [
            "p_date": today,
            "p_source": "apple_health",
            "p_data": dataDict
        ]
        req.httpBody = try JSONSerialization.data(withJSONObject: body)

        do {
            let (respData, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse else {
                throw SyncError.networkError("응답 없음")
            }
            if http.statusCode != 200 {
                let bodyStr = String(data: respData, encoding: .utf8) ?? "status \(http.statusCode)"
                throw SyncError.apiError(bodyStr.prefix(200).description)
            }
            return try JSONDecoder().decode(SubmitResponse.self, from: respData)
        } catch let e as SyncError {
            throw e
        } catch {
            throw SyncError.networkError(error.localizedDescription)
        }
    }
}

extension DateFormatter {
    static let yyyyMMddSeoul: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = TimeZone(identifier: "Asia/Seoul") ?? .current
        return f
    }()
}
