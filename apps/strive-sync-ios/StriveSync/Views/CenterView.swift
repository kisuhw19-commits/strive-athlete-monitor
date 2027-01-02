// CenterView.swift — 퍼포먼스 센터 회원에게만 보이는 화면.
// "오늘": 코치 한마디·보낸 운동과 답, "일정": 한 주 소속팀 일정, "기록": 레슨 때 한 운동과 무게.
// 코치 메모는 서버가 보내지 않는다. 안드로이드 ui/CenterScreens.kt 와 같은 동작.

import SwiftUI

// MARK: - 서버 응답

struct CenterToday: Codable {
    let date: String            // 센터 기준 오늘 (한국 날짜)
    let acked: Bool
    let messages: [CenterMessage]
}

struct CenterMessage: Codable {
    let id: String
    let kind: String            // note | workout | plan_request
    let body: String?
    let sent_at: String
    var reply: String?          // done | hurt | ok | bad
    let workout: CenterWorkout?
}

struct CenterWorkout: Codable {
    let id: String
    let date: String
    let items: [CenterItem]?
}

struct CenterItem: Codable {
    let name: String
    let kind: String            // kg | reps | time | min | run
    let sets: [[Double?]]?
    let how_to: String?         // 하는 방법. 운동 목록에서 지운 운동이면 없다
    let video: String?          // 영상 검색어

    /// "운동 크게 보기"에 넣을 모양. 세트마다 값이 다르면 세트별로 적는다. 안드로이드 CenterItem.rx 와 같은 결과여야 한다
    var rx: RxExercise {
        let all = sets ?? [], same = all.allSatisfy { $0 == all.first }
        return RxExercise(
            name: name, sets: all.isEmpty || (kind == "min" && all.count == 1) ? nil : "\(all.count)세트",
            amount: same ? all.first.flatMap { CenterText.one($0, kind) } : nil, side: nil,
            load: same ? nil : all.enumerated().map { "\($0.offset + 1)세트 \(CenterText.one($0.element, kind) ?? "–")" }.joined(separator: " · "),
            note: how_to, images: nil, video_id: nil, video_query: video ?? "\(name) 운동 자세")
    }
}

/// 선수·회원이 코치에게 보낸 운동 요청. 구단용과 센터용 서버의 함수 이름이 같다
struct CenterRequest: Codable {
    let id: String
    let body: String
    let status: String          // open 기다림 | sent 운동을 받음 | closed 코치가 운동 없이 확인함
    let created_at: String
}

// MARK: - 글자와 규칙 (화면 없이 확인할 수 있는 것)

enum CenterText {
    private static func units(_ kind: String) -> [String] {
        ["kg": ["kg", "회"], "reps": ["회"], "time": ["초"], "min": ["분"], "run": ["m", "초"]][kind] ?? [""]
    }
    static func number(_ v: Double?) -> String {
        guard let v else { return "–" }
        let r = (v * 100).rounded() / 100
        return r == r.rounded() ? String(Int(r)) : String(r)
    }
    /// 한 세트의 값. 정하지 않은 값(무게 등)은 뺀다
    static func one(_ set: [Double?], _ kind: String) -> String? {
        let parts = zip(set, units(kind)).compactMap { v, u in v.map { number($0) + u } }
        return parts.isEmpty ? nil : parts.joined(separator: " × ")
    }
    /// 코치 화면 suggest.js 의 say 와 같은 글. 세트가 모두 같으면 묶고, 다르면 가장 좋은 세트를 보여준다
    static func sets(_ sets: [[Double?]], _ kind: String) -> String {
        guard let first = sets.first else { return "" }
        func v(_ s: [Double?], _ i: Int) -> Double? { i < s.count ? s[i] : nil }
        let best = sets.dropFirst().reduce(first) { a, b in
            if kind == "run" { return (v(b, 1) ?? .infinity) < (v(a, 1) ?? .infinity) ? b : a }
            let (a0, b0) = (v(a, 0) ?? 0, v(b, 0) ?? 0)
            return b0 > a0 || (b0 == a0 && (v(b, 1) ?? 0) > (v(a, 1) ?? 0)) ? b : a
        }
        let parts = units(kind).enumerated().map { number(v(best, $0.offset)) + $0.element }
        if kind == "min" && sets.count == 1 { return parts[0] }
        return sets.allSatisfy { $0 == first } ? "\(parts.joined(separator: " × ")) × \(sets.count)세트" : "\(sets.count)세트, 최고 \(parts.joined(separator: " "))"
    }
    static func reply(_ r: String) -> String {
        ["done": "다 했다고 답했어요.", "ok": "괜찮다고 답했어요.", "hurt": "아파서 멈췄다고 답했어요. 코치가 확인합니다.", "bad": "불편한 곳이 있다고 답했어요. 코치가 확인합니다."][r] ?? "답했어요."
    }
    /// 운동을 보냈으면 했는지, 한마디만 보냈으면 괜찮은지 묻는다. 일정 부탁에는 답 대신 입력 단추를 보인다
    static func choices(_ kind: String) -> [(key: String, label: String)] {
        switch kind {
        case "workout": return [("done", "다 했어요"), ("hurt", "아파서 멈췄어요")]
        case "note":    return [("ok", "괜찮아요"), ("bad", "불편한 곳이 있어요")]
        default:        return []
        }
    }
    /// "2026-12-28T11:20:00.12+00:00" → 한국 날짜
    static func day(_ stamp: String) -> String? {
        let plain = stamp.replacingOccurrences(of: "\\.\\d+", with: "", options: .regularExpression)
        return ISO8601DateFormatter().date(from: plain).map { DateFormatter.yyyyMMddSeoul.string(from: $0) }
    }
    static func short(_ iso: String) -> String {
        let p = iso.split(separator: "-").compactMap { Int($0) }
        return p.count == 3 ? "\(p[1])월 \(p[2])일" : iso
    }
    /// 오늘 받은 것은 모두, 오늘 받은 것이 없으면 아직 답하지 않은 마지막 것 하나
    static func visible(_ t: CenterToday) -> [CenterMessage] {
        let today = t.messages.filter { day($0.sent_at) == t.date }
        if !today.isEmpty { return today }
        return t.messages.first(where: { $0.kind != "plan_request" }).flatMap { $0.reply == nil ? [$0] : nil } ?? []
    }
}

/// 운동 요청의 글자 규칙. 안드로이드 CenterAsk 와 같다
enum CenterAsk {
    static let limit = 200
    static let examples = ["상체 위주로 30분", "하체 위주로 30분", "코어 20분", "가볍게 회복"]
    static func trimmed(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// 예시를 누르면 비어 있을 때는 그대로, 적던 글이 있으면 뒤에 붙인다. 두 번 붙이지 않는다
    static func adding(_ example: String, to text: String) -> String {
        let t = trimmed(text)
        if t.isEmpty { return example }
        return t.contains(example) ? text : String("\(t), \(example)".prefix(limit))
    }
    static func detail(_ r: CenterRequest?) -> String {
        r?.status == "closed" ? "코치가 요청을 확인했어요. 다시 요청할 수 있어요" : "하고 싶은 운동을 코치에게 보내요"
    }
}

/// 회원이 고르는 하루 일정
enum CenterPlan: String, CaseIterable, Codable {
    case training, match, other, none
    var label: String { switch self { case .training: "훈련"; case .match: "경기"; case .other: "기타"; case .none: "없음" } }
}

/// 한 주 입력 화면의 하루 (center_my_week). kind 가 없으면 아직 고르지 않은 날. 안드로이드 CenterDay 와 같은 규칙
struct CenterDay: Codable, Equatable {
    let date: String
    var kind: CenterPlan?
    var time: String?           // 경기 시작 "HH:MM". 모르면 nil
    var home_away: String?      // home | away
    var opponent: String?
    var title: String?          // 기타 내용
    var other_id: String?       // 이 날짜에 저장돼 있던 기타 한 줄. 종류를 바꿔도 함께 보낸다
    var lesson: String?

    var missingTitle: Bool { kind == .other && Self.text(title) == nil }
    private static func text(_ s: String?) -> String? {
        let t = (s ?? "").trimmingCharacters(in: .whitespacesAndNewlines); return t.isEmpty ? nil : t
    }

    /// 고르지 않은 날은 "없음"으로 보낸다. 입력하지 않은 것과 쉬는 것을 서버가 구분하게 한다
    var payload: [String: Any] {
        var out: [String: Any] = ["date": date, "kind": (kind ?? CenterPlan.none).rawValue]
        if kind == .match {
            out["time"] = time as Any? ?? NSNull(); out["home_away"] = home_away as Any? ?? NSNull(); out["opponent"] = Self.text(opponent) as Any? ?? NSNull()
        }
        if kind == .other { out["title"] = Self.text(title) ?? "" }
        if let other_id { out["other_id"] = other_id }
        return out
    }
    /// 지난주 같은 요일의 값. 경기는 "경기"만 가져온다. 지난주에 넣은 것이 없으면 nil
    static func shifted(_ days: [CenterDay], from last: [CenterDay]) -> [CenterDay]? {
        guard last.contains(where: { $0.kind != nil }) else { return nil }
        return zip(days, last).map { d, l in
            CenterDay(date: d.date, kind: l.kind, title: l.kind == .other ? l.title : nil, other_id: d.other_id, lesson: d.lesson)
        }
    }
    static func add(_ iso: String, _ days: Int) -> String {
        let f = DateFormatter.yyyyMMddSeoul
        return f.date(from: iso).map { f.string(from: $0.addingTimeInterval(Double(days) * 86_400)) } ?? iso
    }
}

// MARK: - 서버 호출

final class CenterService {
    static let shared = CenterService()

    func today() async throws -> CenterToday { try JSONDecoder().decode(CenterToday.self, from: try await call("center_my_today")) }
    func lessons() async throws -> [CenterWorkout] { try JSONDecoder().decode([CenterWorkout].self, from: try await call("center_my_lessons")) }
    func reply(_ id: String, _ value: String) async throws { _ = try await call("center_reply", ["p_id": id, "p_reply": value]) }
    /// 기다리는 요청, 또는 오늘 코치가 확인한 요청. 없으면 nil
    func request() async throws -> CenterRequest? { try JSONDecoder().decode(CenterRequest?.self, from: try await call("get_my_workout_request")) }
    func ask(_ body: String) async throws { _ = try await call("request_workout", ["p_body": body]) }
    func cancelRequest() async throws { _ = try await call("cancel_workout_request") }
    func markRead(_ ids: [String]) async { if !ids.isEmpty { _ = try? await call("center_mark_read", ["p_ids": ids]) } }
    func saveWeek(_ days: [CenterDay]) async throws { _ = try await call("center_save_week", ["p_days": days.map(\.payload)]) }
    func week(from start: String) async throws -> [CenterDay] { try JSONDecoder().decode([CenterDay].self, from: try await call("center_my_week", ["p_start": start])) }

    private func call(_ rpc: String, _ body: [String: Any] = [:]) async throws -> Data {
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            throw NSError(domain: "Center", code: 401, userInfo: [NSLocalizedDescriptionKey: "로그인이 만료됐어요. 다시 로그인해 주세요."])
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/\(rpc)") else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let code = (resp as? HTTPURLResponse)?.statusCode, (200..<300).contains(code) else {
            throw NSError(domain: "Center", code: 1, userInfo: [NSLocalizedDescriptionKey: String(data: data, encoding: .utf8) ?? ""])
        }
        return data
    }
}

// MARK: - "오늘": 코치가 보낸 것

struct CenterTodayCard: View {
    let refreshToken: Int
    let onPlanSaved: () -> Void
    @State private var today: CenterToday?
    @State private var failed = false
    @State private var sending: String?
    @State private var changing: String?
    @State private var error: String?
    @State private var planning = false

    var body: some View {
        VStack(spacing: 14) {
            if let today {
                let shown = CenterText.visible(today)
                if shown.isEmpty {
                    if today.acked { VStack(alignment: .leading) { ackLine }.cardBox() }
                } else {
                    ForEach(Array(shown.enumerated()), id: \.element.id) { i, m in message(m, today, first: i == 0) }
                }
            } else if failed {
                Text("코치가 보낸 내용을 불러오지 못했어요. 화면을 아래로 당겨 다시 불러와 주세요.")
                    .font(.footnote).foregroundStyle(Theme.muted)
            }
        }
        .task(id: refreshToken) { await Task { await load() }.value }
        .sheet(isPresented: $planning) { CenterWeekSheet { onPlanSaved() }.themed() }
    }

    private var ackLine: some View {
        Label("오늘 아침 답을 코치가 확인했어요", systemImage: "checkmark.circle.fill")
            .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.good)
    }

    private func message(_ m: CenterMessage, _ today: CenterToday, first: Bool) -> some View {
        let day = CenterText.day(m.sent_at)
        let items = m.workout?.items ?? []
        let body = (m.body ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("담당 코치").font(.headline)
                Spacer()
                if let day, day != today.date { Text(CenterText.short(day)).font(.footnote).foregroundStyle(Theme.muted) }
            }
            Text(body.isEmpty ? "오늘 할 운동을 보냈어요." : body).font(.body).fixedSize(horizontal: false, vertical: true)
            if first && today.acked { ackLine }
            if !items.isEmpty { CenterItems(title: "할 운동 \(items.count)개", items: items) }
            answer(m)
        }
        .cardBox()
    }

    @ViewBuilder private func answer(_ m: CenterMessage) -> some View {
        if m.kind == "plan_request" {
            Button { planning = true } label: { Text("한 주 일정 넣기").frame(maxWidth: .infinity, minHeight: 28) }
                .buttonStyle(ThemeButtonStyle())
        } else if let r = m.reply, changing != m.id {
            HStack {
                Text(CenterText.reply(r)).font(.subheadline.weight(.semibold))
                    .foregroundStyle(r == "hurt" || r == "bad" ? Theme.warn : Theme.good)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer()
                Button { changing = m.id } label: { Text("바꾸기").font(.subheadline.weight(.semibold)).frame(minWidth: 44, minHeight: 44) }
                    .foregroundStyle(Theme.link)
            }
        } else {
            VStack(spacing: 8) {
                ForEach(CenterText.choices(m.kind), id: \.key) { c in
                    Button { Task { await send(m, c.key) } } label: {
                        Text(sending == m.id + c.key ? "보내는 중…" : c.label).fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 48)
                            .background(RoundedRectangle(cornerRadius: 12).fill(Theme.input))
                    }
                    .buttonStyle(.plain)
                    .disabled(sending != nil)
                }
            }
        }
        if let error, changing == m.id || m.reply == nil { Text(error).font(.footnote).foregroundStyle(Theme.danger) }
    }

    private func load() async {
        do {
            let t = try await CenterService.shared.today()
            today = t; failed = false
            await CenterService.shared.markRead(CenterText.visible(t).map(\.id))
        } catch { failed = today == nil }
    }

    private func send(_ m: CenterMessage, _ value: String) async {
        sending = m.id + value; error = nil
        defer { sending = nil }
        do {
            try await CenterService.shared.reply(m.id, value)
            changing = nil
            await Task { await load() }.value
        } catch { self.error = UserText.failure(error, UserText.send) }
    }
}

// MARK: - "오늘": 코치에게 운동 요청

/// 구단 선수와 센터 회원 모두 쓴다. 요청은 코치에게 가기만 하고, 코치가 확인하고 보내야 운동이 온다 (구단은 오늘 일정, 센터는 위 카드)
struct CenterRequestCard: View {
    let refreshToken: Int
    @State private var request: CenterRequest?
    @State private var loaded = false
    @State private var asking = false
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(spacing: 14) {
            if let r = request, r.status == "open" { waiting(r) } else if loaded { start }
        }
        .task(id: refreshToken) { await Task { await load() }.value }
        .sheet(isPresented: $asking) { CenterRequestSheet { Task { await load() } }.themed() }
    }

    private var start: some View {
        Button { asking = true } label: {
            HStack(spacing: 10) {
                Image(systemName: "paperplane.fill").foregroundStyle(Theme.link).font(.system(size: 18))
                VStack(alignment: .leading, spacing: 2) {
                    Text("운동 요청하기").font(.headline).foregroundStyle(Theme.text)
                    Text(CenterAsk.detail(request)).font(.footnote).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                }
                .multilineTextAlignment(.leading)
                Spacer()
                Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.muted)
            }
            .contentShape(Rectangle())
            .cardBox()
        }
        .buttonStyle(.plain)
    }

    private func waiting(_ r: CenterRequest) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("운동을 요청했어요").font(.headline)
            Text(r.body).font(.body).fixedSize(horizontal: false, vertical: true)
            Text("코치가 확인하고 운동을 보내면 알려 드려요.").font(.footnote).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            Button { Task { await cancel() } } label: { Text(busy ? "취소하는 중…" : "요청 취소").font(.subheadline.weight(.semibold)).frame(minHeight: 44) }
                .foregroundStyle(Theme.link).disabled(busy)
            if let error { Text(error).font(.footnote).foregroundStyle(Theme.danger) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardBox()
    }

    private func load() async {
        do { request = try await CenterService.shared.request(); loaded = true } catch { /* 앞서 불러온 것을 그대로 둔다 */ }
    }

    private func cancel() async {
        busy = true; error = nil
        defer { busy = false }
        do { try await CenterService.shared.cancelRequest(); await Task { await load() }.value } catch { self.error = UserText.failure(error, UserText.send) }
    }
}

struct CenterRequestSheet: View {
    let onSent: () -> Void
    private enum Field: CaseIterable { case text }
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focused: Field?
    @State private var text = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("어떤 운동을 하고 싶은지, 몇 분쯤 할 수 있는지 적어 주세요. 코치가 컨디션을 보고 운동을 골라 보내 줍니다.")
                        .font(.subheadline).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                    TextField("", text: $text, prompt: Text("예: 집에서 할 수 있는 상체 운동 30분").foregroundStyle(Theme.muted), axis: .vertical)
                        .lineLimit(3...6).padding(12)
                        .background(RoundedRectangle(cornerRadius: 10).fill(Theme.input))
                        .typing($focused, .text)
                        .accessibilityLabel("요청할 운동")
                        .onChange(of: text) { _, v in if v.count > CenterAsk.limit { text = String(v.prefix(CenterAsk.limit)) } }
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 8)], spacing: 8) {
                        ForEach(CenterAsk.examples, id: \.self) { e in
                            Button { text = CenterAsk.adding(e, to: text) } label: {
                                Text(e).font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 44)
                                    .background(RoundedRectangle(cornerRadius: 10).fill(Theme.input))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    Text("아픈 곳이 있으면 먼저 \"아침 컨디션\"에 적어 주세요. 급하면 코치에게 직접 연락해 주세요.")
                        .font(.footnote).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                    Button { Task { await send() } } label: { Text(busy ? "보내는 중…" : "코치에게 보내기").frame(maxWidth: .infinity, minHeight: 28) }
                        .buttonStyle(ThemeButtonStyle()).disabled(busy || CenterAsk.trimmed(text).isEmpty)
                    if let error { Text(error).font(.footnote).foregroundStyle(Theme.danger) }
                }
                .padding(16)
            }
            .background(Theme.page)
            .keyboardBar($focused, Field.allCases)
            .navigationTitle("운동 요청")
            .themedBar()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("닫기") { dismiss() }.buttonStyle(BarButtonStyle()) } }
        }
        .interactiveDismissDisabled(!CenterAsk.trimmed(text).isEmpty)
    }

    private func send() async {
        busy = true; error = nil; focused = nil
        defer { busy = false }
        do { try await CenterService.shared.ask(CenterAsk.trimmed(text)); onSent(); dismiss() } catch { self.error = UserText.failure(error, UserText.send) }
    }
}

/// 운동 이름과 세트. 받은 운동과 레슨 기록이 함께 쓴다. 누르면 하는 방법이 한 화면에 크게 나온다
struct CenterItems: View {
    let title: String
    let items: [CenterItem]
    @State private var opened: Opened?

    private struct Opened: Identifiable { let id: Int }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.muted)
            Text("운동을 누르면 하는 방법이 나와요").font(.footnote).foregroundStyle(Theme.muted).padding(.top, 2).padding(.bottom, 6)
            ForEach(Array(items.enumerated()), id: \.offset) { n, i in
                Button { opened = Opened(id: n) } label: { HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(i.name).font(.subheadline.weight(.semibold))
                        Text(CenterText.sets(i.sets ?? [], i.kind)).font(.subheadline).foregroundStyle(Theme.muted).monospacedDigit()
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.footnote).foregroundStyle(Theme.muted)
                }
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                .contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .accessibilityHint("하는 방법 크게 보기")
                .overlay(alignment: .top) { Rectangle().fill(Theme.input).frame(height: 1) }
            }
        }
        .fullScreenCover(item: $opened) { RxExercisePager(title: title, exercises: items.map(\.rx), page: $0.id).themed() }
    }
}

// MARK: - "일정": 한 주를 한 번에

struct CenterWeekButton: View {
    let onSaved: () -> Void
    @State private var open = false

    var body: some View {
        Button { open = true } label: {
            HStack(spacing: 10) {
                Image(systemName: "calendar.badge.plus").foregroundStyle(Theme.link).font(.system(size: 18))
                VStack(alignment: .leading, spacing: 2) {
                    Text("한 주 일정 넣기").font(.headline).foregroundStyle(Theme.text)
                    Text("소속팀 훈련과 경기를 7일치 한 번에").font(.footnote).foregroundStyle(Theme.muted)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.muted)
            }
            .contentShape(Rectangle())
            .cardBox()
        }
        .buttonStyle(.plain)
        .sheet(isPresented: $open) { CenterWeekSheet { onSaved() }.themed() }
    }
}

struct CenterWeekSheet: View {
    let onSaved: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var days: [CenterDay] = []
    @State private var loaded: [CenterDay] = []
    @State private var busy = false
    @State private var error: String?
    @State private var showMissing = false
    @FocusState private var focused: Field?

    private enum Field: Hashable { case opponent(String), title(String) }
    private var fields: [Field] {
        days.compactMap { $0.kind == .match ? .opponent($0.date) : $0.kind == .other ? .title($0.date) : nil }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("소속팀 훈련과 경기를 골라 주세요. 경기 날에 맞춰 코치가 운동을 준비합니다. 아직 모르는 것은 비워 두고 나중에 넣어도 돼요.")
                        .font(.subheadline).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                    if days.isEmpty {
                        if error == nil { ProgressView().frame(maxWidth: .infinity).padding(.vertical, 30) }
                        else { Button("다시 불러오기") { Task { await load() } }.buttonStyle(.bordered) }
                    } else {
                        Button { Task { await copyLast() } } label: {
                            Text("지난주와 같게").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 48)
                                .background(RoundedRectangle(cornerRadius: 12).fill(Theme.input))
                        }
                        .buttonStyle(.plain).disabled(busy)
                        ForEach($days, id: \.date) { row($0) }
                        if let error { Text(error).font(.footnote).foregroundStyle(Theme.danger) }
                        Button { Task { await save() } } label: {
                            Text(busy ? "저장하는 중…" : days.contains { ($0.kind ?? CenterPlan.none) != CenterPlan.none } ? "이대로 저장" : "7일 모두 일정 없음으로 저장").frame(maxWidth: .infinity, minHeight: 28)
                        }
                        .buttonStyle(ThemeButtonStyle()).disabled(busy)
                    }
                    if days.isEmpty, let error { Text(error).font(.footnote).foregroundStyle(Theme.danger) }
                }
                .padding(16)
            }
            .keyboardBar($focused, fields)
            .background(Theme.page)
            .navigationTitle("한 주 일정")
            .themedBar()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("닫기") { dismiss() }.buttonStyle(BarButtonStyle()) } }
        }
        .interactiveDismissDisabled(days != loaded)      // 적던 내용을 아래로 밀어 잃지 않게
        .task { await load() }
    }

    private func row(_ day: Binding<CenterDay>) -> some View {
        let d = day.wrappedValue, name = Self.title(d.date)
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(name).font(.subheadline.weight(.semibold))
                Spacer()
                if let l = d.lesson { Text("레슨 \(l)").font(.footnote).foregroundStyle(Theme.muted) }
            }
            HStack(spacing: 8) {
                ForEach(CenterPlan.allCases, id: \.self) { k in
                    choice(k.label, on: d.kind == k, label: "\(name) \(k.label)") { day.wrappedValue.kind = d.kind == k ? nil : k }
                }
            }
            if d.kind == .match {
                HStack(spacing: 8) {
                    ForEach([("home", "홈"), ("away", "원정")], id: \.0) { v, l in
                        choice(l, on: d.home_away == v, label: "\(name) \(l)") { day.wrappedValue.home_away = d.home_away == v ? nil : v }
                    }
                }
                HStack {
                    Text("시작 시각").font(.subheadline)
                    Spacer()
                    if d.time == nil {
                        Button("모름") { day.wrappedValue.time = "14:00" }.buttonStyle(.bordered).frame(minHeight: 44)
                            .accessibilityLabel("\(name) 시작 시각 모름. 누르면 시각을 고릅니다")
                    } else {
                        DatePicker("\(name) 시작 시각", selection: Binding(
                            get: { Self.clock.date(from: d.time ?? "") ?? Date() },
                            set: { day.wrappedValue.time = Self.clock.string(from: $0) }), displayedComponents: .hourAndMinute).labelsHidden()
                        Button("지우기") { day.wrappedValue.time = nil }.frame(minHeight: 44).foregroundStyle(Theme.link)
                    }
                }
                input("상대팀 (선택)", day.opponent, 30, .opponent(d.date), wrong: false)
            }
            if d.kind == .other {
                let wrong = showMissing && d.missingTitle
                input("내용 (예: 학교 시험, 가족 행사)", day.title, 40, .title(d.date), wrong: wrong)
                if wrong { Text("내용을 적어 주세요.").font(.footnote).foregroundStyle(Theme.danger) }
            }
        }
        .cardBox()
        .disabled(busy)
    }

    private func choice(_ text: String, on: Bool, label: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(text).font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.7).foregroundStyle(on ? Theme.onAccent : Theme.text)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(RoundedRectangle(cornerRadius: 10).fill(on ? Theme.accent : Theme.input))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func input(_ hint: String, _ text: Binding<String?>, _ limit: Int, _ field: Field, wrong: Bool) -> some View {
        TextField(hint, text: Binding(get: { text.wrappedValue ?? "" }, set: { text.wrappedValue = String($0.prefix(limit)) }), prompt: hintText(hint))
            .typing($focused, field)
            .padding(.horizontal, 12).frame(minHeight: 44)
            .background(RoundedRectangle(cornerRadius: 10).fill(Theme.input))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(wrong ? Theme.danger : .clear, lineWidth: 2))
    }

    private static let clock: DateFormatter = {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "HH:mm"; return f
    }()

    static func title(_ iso: String) -> String {
        guard let d = DateFormatter.yyyyMMddSeoul.date(from: iso) else { return iso }
        let f = DateFormatter()
        f.locale = Locale(identifier: "ko_KR"); f.timeZone = TimeZone(identifier: "Asia/Seoul"); f.dateFormat = "M월 d일 (E)"
        return f.string(from: d)
    }

    private func load() async {
        error = nil
        do {
            let start = try await CenterService.shared.today().date
            days = try await CenterService.shared.week(from: start); loaded = days
        } catch { self.error = UserText.failure(error, UserText.load) }
    }

    private func copyLast() async {
        guard let first = days.first?.date else { return }
        busy = true; error = nil; focused = nil
        defer { busy = false }
        do {
            let last = try await CenterService.shared.week(from: CenterDay.add(first, -7))
            if let next = CenterDay.shifted(days, from: last) { days = next } else { error = "지난주에 넣은 일정이 없어요." }
        } catch { self.error = UserText.failure(error, UserText.load) }
    }

    private func save() async {
        let missing = days.filter(\.missingTitle)
        guard missing.isEmpty else {
            showMissing = true; error = "\(missing.map { Self.title($0.date) }.joined(separator: ", ")) 기타 일정의 내용을 적어 주세요."
            return
        }
        busy = true; error = nil; focused = nil
        defer { busy = false }
        do {
            try await CenterService.shared.saveWeek(days)
            onSaved(); dismiss()
        } catch { self.error = UserText.failure(error, UserText.save) }
    }
}

// MARK: - "기록": 레슨 기록

struct CenterLessonsLink: View {
    var body: some View {
        NavigationLink { CenterLessonsView() } label: {
            HStack(spacing: 10) {
                Image(systemName: "dumbbell.fill").foregroundStyle(Theme.link).font(.system(size: 18))
                VStack(alignment: .leading, spacing: 2) {
                    Text("레슨 기록").font(.headline).foregroundStyle(Theme.text)
                    Text("레슨 때 한 운동과 무게").font(.footnote).foregroundStyle(Theme.muted)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.muted)
            }
            .contentShape(Rectangle())
            .cardBox()
        }
        .buttonStyle(.plain)
    }
}

struct CenterLessonsView: View {
    @State private var lessons: [CenterWorkout]?
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                if let lessons {
                    if lessons.isEmpty { Text("아직 레슨 기록이 없어요.").font(.subheadline).foregroundStyle(Theme.muted).padding(.top, 30) }
                    ForEach(lessons, id: \.id) { l in
                        VStack(alignment: .leading, spacing: 10) {
                            Text(CenterWeekSheet.title(l.date)).font(.headline)
                            if (l.items ?? []).isEmpty { Text("운동 기록이 없는 레슨이에요.").font(.subheadline).foregroundStyle(Theme.muted) }
                            else { CenterItems(title: "운동 \(l.items?.count ?? 0)개", items: l.items ?? []) }
                        }
                        .cardBox()
                    }
                } else if let error {
                    Text(error).font(.subheadline).foregroundStyle(Theme.muted)
                    Button("다시 불러오기") { Task { await load() } }.buttonStyle(.bordered)
                } else { ProgressView().padding(.top, 40) }
            }
            .frame(maxWidth: .infinity)
            .padding(16)
        }
        .background(Theme.page.ignoresSafeArea())
        .navigationTitle("레슨 기록")
        .themedBar()
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await Task { await load() }.value }
    }

    private func load() async {
        do { lessons = try await CenterService.shared.lessons(); error = nil }
        catch { if lessons == nil { self.error = UserText.failure(error, UserText.load) } }
    }
}
