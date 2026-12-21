// ScheduleService.swift — 선수 본인 일정 CRUD.
// RPC: submit_my_schedule / update_my_schedule / delete_my_schedule

import Foundation

enum ScheduleKind: String, CaseIterable, Identifiable, Codable {
    case training
    case match
    case rest
    case other

    var id: String { rawValue }
    var label: String {
        switch self {
        case .training: return "훈련"
        case .match:    return "경기"
        case .rest:     return "휴식"
        case .other:    return "기타"
        }
    }
    var icon: String {
        switch self {
        case .training: return "figure.run"
        case .match:    return "trophy.fill"
        case .rest:     return "moon.zzz.fill"
        case .other:    return "calendar"
        }
    }
}

struct ScheduleInput {
    var date: Date
    var kind: ScheduleKind
    var title: String?
    var startTime: Date?      // only time part used
    var durationMin: Int?
    var location: String?
    var opponent: String?     // kind=.match 전용
    var note: String?
}

final class ScheduleService {
    static let shared = ScheduleService()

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
    func submit(_ input: ScheduleInput) async throws -> Bool {
        try await call(rpc: "submit_my_schedule", body: inputToBody(input))
    }

    @discardableResult
    func update(id: String, _ input: ScheduleInput) async throws -> Bool {
        var body = inputToBody(input)
        body["p_id"] = id
        return try await call(rpc: "update_my_schedule", body: body)
    }

    @discardableResult
    func delete(id: String, kind: ScheduleKind) async throws -> Bool {
        try await call(rpc: "delete_my_schedule", body: ["p_id": id, "p_kind": kind.rawValue])
    }

    // MARK: - internal

    private func inputToBody(_ input: ScheduleInput) -> [String: Any] {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.timeZone = TimeZone.current
        var body: [String: Any] = [
            "p_date": f.string(from: input.date),
            "p_kind": input.kind.rawValue,
        ]
        if let t = input.title    { body["p_title"] = t }
        if let st = input.startTime {
            let tf = DateFormatter(); tf.dateFormat = "HH:mm"; tf.timeZone = TimeZone.current
            body["p_start_time"] = tf.string(from: st)
        }
        if let d = input.durationMin, d > 0 { body["p_duration_min"] = d }
        if let l = input.location { body["p_location"] = l }
        if let o = input.opponent { body["p_opponent"] = o }
        if let n = input.note     { body["p_note"] = n }
        return body
    }

    private func call(rpc: String, body: [String: Any]) async throws -> Bool {
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw ServiceError.notLoggedIn
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/\(rpc)") else {
            throw ServiceError.networkError("invalid URL")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
            let b = String(data: data, encoding: .utf8) ?? "status \((resp as? HTTPURLResponse)?.statusCode ?? 0)"
            throw ServiceError.apiError(b.prefix(200).description)
        }
        if let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let ok = j["ok"] as? Bool {
            if !ok {
                let err = (j["error"] as? String) ?? "실패"
                let msg = (j["message"] as? String) ?? ""
                throw ServiceError.apiError("\(err): \(msg)")
            }
            return true
        }
        return true
    }
}
