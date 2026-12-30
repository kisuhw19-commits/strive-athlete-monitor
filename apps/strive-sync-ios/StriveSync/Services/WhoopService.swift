// WhoopService.swift — WHOOP OAuth 연결 상태 확인 + 연결 해제.
// OAuth 교환 자체는 Edge Function (whoop-oauth-callback) 서버에서 처리.

import Foundation

struct WhoopConnectionStatus: Codable {
    let ok: Bool
    let connected: Bool?
    let connected_at: String?
    let last_pull_at: String?
    let last_pull_error: String?
}

final class WhoopService {
    static let shared = WhoopService()

    // WHOOP OAuth authorize URL — iOS ASWebAuthenticationSession 가 열 주소
    // state 는 서버가 준 일회용 번호(supabase/whoop-link.sql). 로그인 값은 앱 밖으로 보내지 않는다
    func authorizeURL(state: String, clientId: String) -> URL? {
        var comps = URLComponents(string: "https://api.prod.whoop.com/oauth/oauth2/auth")!
        comps.queryItems = [
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "redirect_uri", value: "\(Config.supabaseURL)/functions/v1/whoop-oauth-callback"),
            URLQueryItem(name: "scope", value: "offline read:profile read:recovery read:cycles read:sleep read:workout read:body_measurement"),
            URLQueryItem(name: "state", value: state),
        ]
        return comps.url
    }

    /// 연결할 때마다 새 번호를 받는다. 15분 동안 한 번만 쓸 수 있다
    func startLink() async -> String? {
        struct Reply: Decodable { let ok: Bool; let state: String? }
        guard let token = await SupabaseAuth.shared.validAccessToken() else { return nil }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/start_my_whoop_link") else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = "{}".data(using: .utf8)
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let reply = try? JSONDecoder().decode(Reply.self, from: data), reply.ok else { return nil }
        return reply.state
    }

    func fetchStatus() async -> WhoopConnectionStatus? {
        guard let token = await SupabaseAuth.shared.validAccessToken() else { return nil }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/is_my_whoop_connected") else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = "{}".data(using: .utf8)
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else { return nil }
            return try JSONDecoder().decode(WhoopConnectionStatus.self, from: data)
        } catch {
            return nil
        }
    }

    @discardableResult
    func disconnect() async -> Bool {
        guard let token = await SupabaseAuth.shared.validAccessToken() else { return false }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/disconnect_my_whoop") else { return false }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = "{}".data(using: .utf8)
        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            return (resp as? HTTPURLResponse)?.statusCode == 200
        } catch { return false }
    }
}
