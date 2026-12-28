// ConsentService.swift — 선수 동의 (supabase/consent.sql). 안드로이드 consent/ConsentService.kt 와 같은 동작.
// 동의하기 전에는 건강 기록을 읽거나 보내지 않는다. 서버에 공개된 문구가 없으면 묻지 않는다.

import Foundation

struct ConsentRow: Codable, Equatable { let k: String; let v: String }

/// 동의 화면의 글. 앱에 넣지 않고 서버(consent_documents)에서 받는다
struct ConsentDoc: Codable, Equatable, Identifiable {
    let item: String
    let version: Int
    let required: Bool
    let title: String
    let summary: String
    let body: [ConsentRow]
    var id: String { item }
}

struct ConsentAnswer: Codable, Equatable {
    let item: String
    let version: Int
    let agreed: Bool
}

struct ConsentStatus: Codable {
    let ok: Bool
    var needs_consent: Bool?
    var needs_birthdate: Bool?
    var items: [ConsentAnswer]?
    var error: String?
    var message: String?
}

enum ConsentRule {
    static func under14(_ birth: Date, now: Date = Date()) -> Bool {
        var cal = Calendar(identifier: .gregorian)
        let picked = cal.dateComponents([.year, .month, .day], from: birth)      // 선수가 고른 날짜 그대로
        cal.timeZone = TimeZone(identifier: "Asia/Seoul") ?? .current
        let today = cal.dateComponents([.year, .month, .day], from: now)
        let a = ((picked.year ?? 0) + 14, picked.month ?? 0, picked.day ?? 0), b = (today.year ?? 0, today.month ?? 0, today.day ?? 0)
        return a > b
    }
    static func left(_ docs: [ConsentDoc], _ on: [String: Bool]) -> Int { docs.filter { $0.required && on[$0.item] != true }.count }
    static func hint(_ docs: [ConsentDoc], _ on: [String: Bool]) -> String {
        let n = left(docs, on)
        if n > 0 { return "필수 항목 \(n)개가 남았어요" }
        return docs.contains { !$0.required && on[$0.item] != true } ? "선택 항목은 동의하지 않아도 됩니다" : "모두 확인했어요"
    }
}

@MainActor
final class ConsentService: ObservableObject {
    static let shared = ConsentService()

    enum Gate { case checking, ok, needed, failed }
    struct Failure: Error { let reason: String; let text: String }

    @Published private(set) var gate: Gate = .checking
    @Published private(set) var status: ConsentStatus?
    private var turn = 0   // 답을 저장한 뒤 늦게 도착한 옛 조회 결과를 버린다
    private static let key = "consentOk"

    /// AI 항목. 센터처럼 항목이 없으면 nil
    var ai: ConsentAnswer? { status?.items?.first { $0.item == "ai" } }

    private var who: String? { SupabaseAuth.shared.session.map { "\(Config.server.rawValue)|\($0.userId)" } }

    private func accept(_ s: ConsentStatus) {
        status = s
        let needs = s.needs_consent == true
        gate = needs ? .needed : .ok
        UserDefaults.standard.set(needs ? nil : who, forKey: Self.key)
    }

    func reload() async {
        guard let me = who else { return }
        let mine = turn
        var result: ConsentStatus?
        if let (code, data) = try? await call("get_my_consents") {
            if code == 200 { result = (try? JSONDecoder().decode(ConsentStatus.self, from: data)).flatMap { $0.ok ? $0 : nil } }
            if code == 404 { result = ConsentStatus(ok: true) }   // 동의 기능을 아직 설치하지 않은 서버
        }
        guard mine == turn, me == who else { return }
        if let result { accept(result) }
        // 인터넷이 없을 때: 전에 동의를 확인한 계정이면 그대로 쓴다
        else if gate != .needed { gate = UserDefaults.standard.string(forKey: Self.key) == me ? .ok : .failed }
    }

    /// 건강 기록을 읽거나 보내기 직전에 확인한다 (앱이 꺼진 동안의 자동 전송 포함)
    func mayCollect() async -> Bool { await reload(); return gate == .ok }

    func clear() { turn += 1; status = nil; gate = .checking }

    /// 지금 공개된 문구. 가입 전에도 읽는다. 비어 있으면 묻지 않는다
    func docs() async throws -> [ConsentDoc] {
        struct Reply: Codable { let ok: Bool; let items: [ConsentDoc] }
        let (code, data) = try await call("get_consent_documents", anon: true)
        if code == 404 { return [] }
        guard code == 200, let r = try? JSONDecoder().decode(Reply.self, from: data), r.ok else { throw Failure(reason: "failed", text: UserText.load) }
        return r.items
    }

    /// 성공하면 nil
    func give(_ docs: [ConsentDoc], _ on: [String: Bool], birth: Date?) async -> Failure? {
        var body: [String: Any] = ["p_items": docs.map { ["item": $0.item, "version": $0.version, "agree": on[$0.item] == true] as [String: Any] }]
        if let birth { body["p_birthdate"] = Birthdate.iso(birth) }
        return await save("give_my_consents", body)
    }

    func setAi(_ agree: Bool, version: Int) async -> String? {
        await save("set_my_ai_consent", ["p_agree": agree, "p_version": version])?.text
    }

    private func save(_ name: String, _ body: [String: Any]) async -> Failure? {
        guard let (code, data) = try? await call(name, body) else { return Failure(reason: "failed", text: UserText.save) }
        let r = code == 200 ? try? JSONDecoder().decode(ConsentStatus.self, from: data) : nil
        if let r, r.ok { turn += 1; accept(r); return nil }
        return Failure(reason: r?.error ?? "failed", text: UserText.clean(r?.message, UserText.save))
    }

    private func call(_ name: String, _ body: [String: Any] = [:], anon: Bool = false) async throws -> (Int, Data) {
        var token = Config.anonKey
        if !anon {
            guard let t = await SupabaseAuth.shared.validAccessToken() else { throw URLError(.userAuthenticationRequired) }
            token = t
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/\(name)") else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 15
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, resp) = try await URLSession.shared.data(for: req)
        return ((resp as? HTTPURLResponse)?.statusCode ?? 0, data)
    }
}
