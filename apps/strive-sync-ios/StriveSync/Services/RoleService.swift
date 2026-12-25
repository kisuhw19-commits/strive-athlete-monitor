// RoleService.swift — 로그인 후 team_members 역할 조회.
// get_my_role() RPC → coach/player/parent/medical/official 결정.
// RootView 가 역할에 따라 UI 분기.

import Foundation
import SwiftUI

enum UserRole: String, Codable {
    case coach
    case player
    case parent
    case medical    // 의무 트레이너
    case official   // 구단 관계자
    case unknown
}

struct RoleInfo: Codable {
    let ok: Bool
    let role: String?
    let team_id: String?
    let player_id: String?
    let user_id: String?
    let email: String?
    let error: String?
    let pending_approval: Bool?

    var userRole: UserRole {
        guard let r = role, let ur = UserRole(rawValue: r) else { return .unknown }
        return ur
    }

    /// 선수인데 아직 코치 승인 전인지
    var isPlayerPending: Bool {
        userRole == .player && (pending_approval ?? false)
    }
}

@MainActor
final class RoleService: ObservableObject {
    static let shared = RoleService()

    @Published var info: RoleInfo?
    @Published var teamName: String?      // 화면에는 팀 ID 대신 이름을 쓴다
    @Published var isLoading = false
    @Published var errorMessage: String?

    var role: UserRole { info?.userRole ?? .unknown }
    var teamId: String? { info?.team_id }
    var playerId: String? { info?.player_id }
    var isPlayerPending: Bool { info?.isPlayerPending ?? false }

    func reload() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        do {
            let r = try await fetch()
            // 화면을 띄우기 전에 구단 색을 먼저 정한다. 못 읽으면 저장해 둔 색을 그대로 쓴다
            if let team = r.team_id, let brand = await fetchTeam(team) {
                teamName = brand.name
                ThemeStore.shared.set(brand)
            }
            info = r
            if !r.ok { errorMessage = r.error ?? "역할 조회 실패" }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func clear() {
        info = nil
        teamName = nil
        errorMessage = nil
    }

    /// 자기 팀의 이름·엠블럼·테마. 못 읽으면 nil
    private func fetchTeam(_ teamId: String) async -> TeamBrand? {
        guard let token = await SupabaseAuth.shared.validAccessToken(),
              var parts = URLComponents(string: "\(Config.supabaseURL)/rest/v1/teams") else { return nil }
        parts.queryItems = [
            URLQueryItem(name: "select", value: "team_name,brand_name,logo_url,theme"),
            URLQueryItem(name: "team_id", value: "eq.\(teamId)"),
        ]
        guard let url = parts.url else { return nil }
        var req = URLRequest(url: url)
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        guard let (data, resp) = try? await URLSession.shared.data(for: req), (resp as? HTTPURLResponse)?.statusCode == 200,
              let row = ((try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]])?.first else { return nil }
        return TeamBrand(json: row)
    }

    private func fetch() async throws -> RoleInfo {
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw NSError(
                domain: "Role", code: -1,
                userInfo: [NSLocalizedDescriptionKey: "로그인이 필요합니다."]
            )
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/get_my_role") else {
            throw NSError(
                domain: "Role", code: -2,
                userInfo: [NSLocalizedDescriptionKey: "invalid URL"]
            )
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = "{}".data(using: .utf8)

        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse else {
            throw NSError(
                domain: "Role", code: -3,
                userInfo: [NSLocalizedDescriptionKey: "응답 없음"]
            )
        }
        if http.statusCode != 200 {
            let msg = String(data: data, encoding: .utf8) ?? "status \(http.statusCode)"
            throw NSError(
                domain: "Role", code: http.statusCode,
                userInfo: [NSLocalizedDescriptionKey: msg.prefix(200).description]
            )
        }
        return try JSONDecoder().decode(RoleInfo.self, from: data)
    }
}
