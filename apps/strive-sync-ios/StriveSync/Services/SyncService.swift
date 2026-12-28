// SyncService.swift — HealthKit 데이터를 Supabase 로 전송.
// 호출: submit_my_wearable_data(p_date, p_source="apple_health", p_data: jsonb)

import Combine
import Foundation

final class SyncService {
    static let shared = SyncService()

    enum SyncError: LocalizedError {
        case notLoggedIn
        case networkError(String)
        case apiError(String)
        case noData
        case noConsent

        var errorDescription: String? {
            switch self {
            case .notLoggedIn: return "로그인이 필요합니다."
            case .networkError(let m): return "네트워크 오류: \(m)"
            case .apiError(let m): return "서버 오류: \(m)"
            case .noConsent: return "개인정보 이용에 동의한 뒤 보낼 수 있습니다."
            case .noData: return "보낼 데이터가 없습니다. 워치를 차고 잤는지, 수면이 건강 앱에 올라왔는지 확인해주세요."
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
    func syncNow(background: Bool = false) async throws -> SubmitResponse {
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw SyncError.notLoggedIn
        }
        guard await ConsentService.shared.mayCollect() else { throw SyncError.noConsent }   // 건강 기록을 읽기 전에 확인한다
        await TimezoneReporter.report()
        let reading = try await HealthKitService.shared.latestReading()
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Asia/Seoul") ?? .current
        let nightReady = reading.sleepEnd.map {
            SleepNight.isFinished(
                end: $0, now: reading.recordedAt,
                hour: cal.component(.hour, from: reading.recordedAt), background: background
            )
        } ?? false
        if !nightReady && reading.rhrBpm == nil {
            throw SyncError.noData
        }
        return try await submit(reading: reading, nightReady: nightReady, jwt: token)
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
        guard await ConsentService.shared.mayCollect() else { throw SyncError.noConsent }   // 건강 기록을 읽기 전에 확인한다
        await TimezoneReporter.report()
        let readings = try await HealthKitService.shared.readingsForDaysBack(days)
        // 기간 전체에 수면이 하나도 없으면 권한이 꺼졌을 수 있다. 이때는 서버의 옛 값을 정리하지 않는다.
        let hasSleep = readings.contains { $0.sleepHours != nil }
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

            let empty = r.hrvMs == nil && r.rhrBpm == nil && r.sleepHours == nil
            if empty { noData += 1 }
            // 빈 날도 보내야 옛 방식으로 저장된 값이 정리된다.
            if empty && !hasSleep { continue }
            do {
                let resp = try await submitDay(
                    dateIso: r.dateIso,
                    dayStart: r.dayStart,
                    hrv: r.hrvMs, hrvSamples: r.hrvSamples, rhr: r.rhrBpm, sleep: r.sleepHours,
                    sleepBasis: hasSleep,
                    jwt: token
                )
                if resp.ok { if !empty { succeeded += 1 } } else {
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
        hrv: Double?, hrvSamples: Int, rhr: Double?, sleep: Double?,
        sleepBasis: Bool,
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
        // hrv_basis = "sleep": 수면 중 평균 기준. 서버가 옛 방식 값을 한 번 교체하는 신호 (wearable-submit.sql)
        if sleepBasis { dataDict["hrv_basis"] = "sleep" }
        if let v = hrv { dataDict["hrv_sdnn_ms"] = v; dataDict["hrv_samples"] = hrvSamples }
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
        nightReady: Bool,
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
        if nightReady {
            dataDict["hrv_basis"] = "sleep"
            if let v = reading.hrvMs { dataDict["hrv_sdnn_ms"] = v; dataDict["hrv_samples"] = reading.hrvSamples }
            if let v = reading.sleepHours { dataDict["sleep_hours"] = v }
        }
        if let v = reading.rhrBpm { dataDict["resting_hr_bpm"] = v }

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

/// 선수가 앱을 열면 오늘 수면·HRV·안정시 심박을 자동으로 보낸다.
/// iPhone 이 잠겨 있으면 건강 데이터를 읽을 수 없어, 앱을 여는 순간이 가장 확실하다.
@MainActor
final class AutoSync: ObservableObject {
    static let shared = AutoSync()

    enum State { case idle, needsPermission, sending, sent, noSleep, failed }
    @Published private(set) var state: State = .idle

    private nonisolated static let enabledKey = "autoSyncEnabled"
    private static let everSentKey = "autoSyncEverSentSleep"
    private var lastRun: Date?
    private var isRunning = false

    /// 선수가 직접 끈 적이 없으면 켜짐
    nonisolated static var isEnabled: Bool {
        UserDefaults.standard.object(forKey: enabledKey) as? Bool ?? true
    }

    /// 수면을 보낸 적이 있는 선수에게만 "아직 없음"을 알린다 (워치가 없는 선수에게는 띄우지 않음)
    var hasSentSleepBefore: Bool { UserDefaults.standard.bool(forKey: Self.everSentKey) }

    func run(force: Bool = false) async {
        guard Self.isEnabled, HealthKitService.shared.isAvailable, !isRunning else { return }
        if !force, let lastRun, Date().timeIntervalSince(lastRun) < 5 * 60 { return }
        isRunning = true
        defer { isRunning = false }
        if await HealthKitService.shared.needsAuthorizationRequest() {
            state = .needsPermission
            return
        }
        lastRun = Date()
        state = .sending
        do {
            let resp = try await SyncService.shared.syncNow()
            guard resp.ok else { state = .failed; return }
            UserDefaults.standard.set(Date(), forKey: "lastSyncDate")
            if resp.fields_received?.contains("sleep_hours") == true {
                UserDefaults.standard.set(true, forKey: Self.everSentKey)
                state = .sent
            } else {
                state = .noSleep
            }
        } catch SyncService.SyncError.noData {
            state = .noSleep
        } catch {
            lastRun = nil   // 다음에 열 때 바로 다시 시도
            state = .failed
        }
    }

    func requestPermission() async {
        try? await HealthKitService.shared.requestAuthorization()
        await run(force: true)
    }
}

/// 휴대폰 시간대를 서버에 알린다 (report_my_timezone). 위치 권한은 쓰지 않는다.
/// 앱을 열 때와 백그라운드 동기화 때 호출. 실패해도 다른 기능에 영향을 주지 않는다.
enum TimezoneReporter {
    private static let key = "lastReportedTimezone"

    static func report() async {
        let zone = TimeZone.autoupdatingCurrent.identifier
        guard let token = await SupabaseAuth.shared.validAccessToken(),
              let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/report_my_timezone") else { return }
        // 같은 계정·같은 시간대는 하루 1번만 보낸다
        let day = DateFormatter.yyyyMMddSeoul.string(from: Date())
        let account = await SupabaseAuth.shared.session?.email ?? ""
        let mark = "\(account)|\(zone)|\(day)"
        if UserDefaults.standard.string(forKey: key) == mark { return }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 10
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["p_timezone": zone])
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              json["ok"] as? Bool == true else { return }
        UserDefaults.standard.set(mark, forKey: key)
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
