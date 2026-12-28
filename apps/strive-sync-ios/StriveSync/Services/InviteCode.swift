// InviteCode.swift — 초대 코드 하나로 구단용·센터용 서버와 팀을 정한다. 안드로이드 signup/InviteCode.kt 와 같은 규칙.

import Foundation

struct InviteMatch: Equatable, Identifiable {
    let server: Server
    let teamId: String
    let ageGroup: String
    let brand: TeamBrand

    var id: String { server.rawValue }
    var name: String { brand.name ?? "우리 팀" }
    /// "용인FC로 가입됩니다", "○○ 센터로 가입됩니다"
    var joins: String { InviteRule.joins(name, center: server == .center) }
}

/// 서버 한 곳의 답
enum InviteAnswer {
    case match(InviteMatch)
    case refused(String)
    case unreachable
}

enum InviteResult {
    case found(InviteMatch)
    case choose([InviteMatch])
    case fail(String)
}

enum InviteRule {
    private static let reasons = [
        "expired_code": "기한이 지난 코드입니다. 코치에게 새 코드를 받아 주세요.",
        "code_exhausted": "사용 인원이 찬 코드입니다. 코치에게 새 코드를 받아 주세요.",
        "coach_code_not_allowed": "스태프용 코드입니다. 선수용 코드를 받아 주세요.",
    ]
    static let invalid = "유효하지 않은 코드입니다. 받은 코드를 다시 확인해 주세요."
    static let unreachable = "코드를 확인하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."

    /// account: 이미 만든 계정이 있는 서버. 그 서버의 코드로만 신청할 수 있다
    static func decide(_ answers: [InviteAnswer], account: Server? = nil) -> InviteResult {
        let all = answers.compactMap { a -> InviteMatch? in if case .match(let m) = a { return m } else { return nil } }
        let usable = account == nil ? all : all.filter { $0.server == account }
        if usable.count == 1 { return .found(usable[0]) }
        if usable.count > 1 { return .choose(usable) }
        if let other = all.first, let account {
            return .fail("\(other.server.label) 코드입니다. 지금 계정은 \(account.label)용이라 쓸 수 없어요. 로그아웃한 뒤 회원가입에서 새로 가입해 주세요.")
        }
        let errors = answers.map { a -> String? in if case .refused(let e) = a { return e } else { return nil } }
        if let reason = errors.compactMap({ $0.flatMap { reasons[$0] } }).first { return .fail(reason) }
        // 한쪽이라도 확인하지 못했으면 "없는 코드"라고 단정하지 않는다
        return .fail(errors.contains { $0 != "invalid_code" } ? unreachable : invalid)
    }

    static func joins(_ name: String, center: Bool) -> String {
        let trimmed = name.trimmingCharacters(in: .whitespaces)
        let n = center && !trimmed.hasSuffix("센터") ? "\(trimmed) 센터" : trimmed
        var tail = 0
        if let u = n.precomposedStringWithCanonicalMapping.unicodeScalars.last?.value, (0xAC00...0xD7A3).contains(u) { tail = Int(u - 0xAC00) % 28 }
        return "\(n)\(tail == 0 || tail == 8 ? "로" : "으로") 가입됩니다"   // 받침이 없거나 ㄹ 이면 "로"
    }

    /// 가입 버튼을 눌렀을 때 비어 있거나 틀린 칸
    static func missing(existing: Bool, email: String, password: String, code: String, name: String, origin: String, jersey: Int, hasBirth: Bool) -> String? {
        func blank(_ s: String) -> Bool { s.trimmingCharacters(in: .whitespaces).isEmpty }
        var left: [String] = []
        if !existing && blank(email) { left.append("이메일") }
        if !existing && password.count < 8 { left.append("비밀번호(8자 이상)") }
        if blank(code) { left.append("초대 코드") }
        if blank(name) { left.append("이름") }
        if blank(origin) { left.append("원 소속팀") }
        if !(1...99).contains(jersey) { left.append("등번호") }
        if !hasBirth { left.append("생년월일") }
        return left.isEmpty ? nil : "아직 채우지 않은 칸이 있어요: \(left.joined(separator: ", "))"
    }
}

enum InviteService {
    /// 구단용과 센터용 서버에 함께 묻는다
    static func find(_ code: String, account: Server? = nil) async -> InviteResult {
        async let club = ask(.club, code)
        async let center = ask(.center, code)
        return InviteRule.decide([await club, await center], account: account)
    }

    private static func ask(_ server: Server, _ code: String) async -> InviteAnswer {
        guard let url = URL(string: "\(server.url)/rest/v1/rpc/resolve_invite_code") else { return .unreachable }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(server.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(server.anonKey)", forHTTPHeaderField: "Authorization")   // 가입 전이라 로그인 없이 부른다
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["p_code": code.trimmingCharacters(in: .whitespaces).uppercased()])
        guard let (data, resp) = try? await URLSession.shared.data(for: req), (resp as? HTTPURLResponse)?.statusCode == 200,
              let j = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return .unreachable }
        if j["ok"] as? Bool == true, let team = j["team_id"] as? String, !team.isEmpty {
            return .match(InviteMatch(server: server, teamId: team, ageGroup: j["age_group"] as? String ?? team.uppercased(), brand: TeamBrand(json: j)))
        }
        return .refused(j["error"] as? String ?? "unknown")
    }
}
