// TodayView.swift — "오늘" 탭. 지금 할 일(아침 컨디션, 운동 후 기록)과 오늘 일정.
// 컨디션 점수는 서버(my-condition 함수, 명세 §6.2.2)가 계산하고 앱은 보여주기만 한다.
// 안드로이드 ui/TodayScreen.kt 와 같은 동작.

import SwiftUI

/// "오늘"과 "기록"이 함께 쓰는 내 기록
@MainActor
final class StatsModel: ObservableObject {
    @Published var stats: PlayerStats?
    @Published var isLoading = true
    @Published var errorMessage: String?
    @Published var refreshFailed = false

    /// 당겨서 새로고침하는 동안 화면이 다시 그려지면 iOS 가 그 작업을 취소한다.
    /// 따로 띄운 작업은 취소되지 않으므로, 불러오기는 그 안에서 끝까지 한다
    func reload() async { await Task { await load() }.value }

    /// 보던 기록이 있으면 그대로 두고 바꾼다. 실패해도 화면을 비우지 않는다
    private func load() async {
        let hasOld = stats?.ok == true
        if !hasOld { isLoading = true; errorMessage = nil }
        defer { isLoading = false }
        let message: String
        do {
            let r = try await PlayerStatsService.shared.fetch()
            if r.ok { stats = r; errorMessage = nil; refreshFailed = false; return }
            message = UserText.clean(r.error, UserText.load)
        } catch {
            message = UserText.failure(error, UserText.load)
        }
        if hasOld { refreshFailed = true } else { errorMessage = message }
    }
}

struct TodayView: View {
    @ObservedObject var model: StatsModel
    @ObservedObject var training: TrainingModel
    var openSchedule: () -> Void
    var openRecords: () -> Void
    @Environment(\.scenePhase) private var scenePhase
    @ObservedObject private var autoSync = AutoSync.shared
    @State private var condition: MyCondition?
    @State private var conditionFailed = false
    @State private var conditionDay = ""
    @State private var week: WeekData?
    @State private var refreshToken = 0
    @State private var input: ConditionMode?
    @AppStorage("tabGuideSeen") private var guideSeen = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    if !guideSeen { guideCard }
                    if model.refreshFailed {
                        Text("새로고침하지 못했어요. 마지막으로 불러온 기록입니다.")
                            .font(.footnote).foregroundStyle(Theme.muted)
                    }
                    if !hurt { TrainingTodayCard(data: training.today, onMore: openRecords) }
                    if Config.isCenter { CenterTodayCard(refreshToken: refreshToken) { refreshToken &+= 1 } }
                    CenterRequestCard(refreshToken: refreshToken)
                    ConditionCard(condition: condition, failed: conditionFailed, answered: answered) { input = .wellness }
                    if hurt { TrainingTodayCard(data: training.today, onMore: openRecords) }
                    SessionCard(sessions: condition?.sessions ?? [], due: duePeriod) { input = .session }
                    TrainingWaitingCard(data: training.today)
                    PlayerScheduleCompactSection(refreshToken: refreshToken, todayOnly: true, openAll: openSchedule) { week = $0 }
                }
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 16)
                .padding(.vertical, 20)
            }
            .themedHeader(model.stats?.player?.display_name ?? "오늘", detail: model.stats?.player?.headerDetail)
            .task { await reload() }
            .refreshable { await reload() }
            .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await reload() } } }
            // 워치 기록이 늦게 도착하면 점수를 다시 받는다
            .onChange(of: autoSync.state) { _, state in if state == .sent { Task { await loadCondition() } } }
            .fullScreenCover(item: $input, onDismiss: { Task { await reload() } }) { mode in
                SessionInputView(mode: mode).themed()
            }
        }
    }

    /// 통증 확인이 먼저다
    private var hurt: Bool { condition?.state == "pain" }

    /// 점수를 못 읽어도 오늘 답했는지는 내 기록으로 안다. 둘 다 모르면 nil
    private var answered: Bool? {
        if let condition { return condition.isAnswered }
        guard let stats = model.stats, stats.ok else { return nil }
        return stats.today?.wellness_fatigue != nil && stats.today?.wellness_soreness != nil
    }

    /// 끝났는데 RPE 가 없는 오늘 훈련의 시간대. 일정에 시작 시각이 있을 때만 안다
    private var duePeriod: String? {
        guard let week, let condition, let today = week.days.first(where: { $0.date == week.today }) else { return nil }
        return SessionDue.period(sessions: today.sessions, date: today.date, done: condition.sessions ?? [], now: Date())
    }

    private func reload() async {
        refreshToken &+= 1
        async let a: Void = model.reload()
        async let b: Void = loadCondition()
        async let c: Void = training.reloadToday()
        _ = await (a, b, c)
    }

    private func loadCondition() async {
        await Task {
            let today = DateFormatter.yyyyMMddSeoul.string(from: Date())
            if let c = await ConditionService.shared.fetch() {
                condition = c; conditionDay = today; conditionFailed = false
            } else {
                if conditionDay != today { condition = nil }   // 어제 점수를 오늘 것처럼 두지 않는다
                conditionFailed = true
            }
        }.value
    }

    /// 화면이 바뀐 뒤 한 번만
    private var guideCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("입력은 이 화면에서 해요").font(.headline)
            Text("컨디션과 운동 후 기록은 아래 카드에서 입력합니다. 신체 기록은 \"기록\", 워치와 WHOOP 연결은 \"내 정보\"에 있어요.")
                .font(.subheadline).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            Button { withAnimation { guideSeen = true } } label: {
                Text("확인").fontWeight(.semibold).frame(minWidth: 60, minHeight: 44, alignment: .leading)
            }
            .foregroundStyle(Theme.link)
        }
        .cardBox()
    }
}

extension View {
    /// 흰(카드색) 상자
    func cardBox() -> some View {
        self.frame(maxWidth: .infinity, alignment: .leading).padding(16).background(Theme.card).cornerRadius(14)
    }
}

// MARK: - 아침 컨디션

struct ConditionCard: View {
    let condition: MyCondition?
    let failed: Bool
    let answered: Bool?
    let onInput: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("아침 컨디션").font(.headline)
                Spacer()
                if answered == true {
                    Button(action: onInput) {
                        Text("다시 입력").font(.subheadline).fontWeight(.semibold).frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .foregroundStyle(Theme.link)
                }
            }
            content
        }
        .cardBox()
    }

    @ViewBuilder private var content: some View {
        if condition == nil && !failed {
            HStack { Spacer(); ProgressView(); Spacer() }.padding(.vertical, 12)
        } else if condition?.state == "pain" {
            Label("통증 확인 먼저", systemImage: "bandage.fill").font(.title3.weight(.bold)).foregroundStyle(Theme.warn)
            line("통증이 있거나 재활 중일 때는 점수를 보여주지 않아요. 아픈 곳은 코치나 의무 트레이너에게 꼭 말해 주세요.")
            if answered != true { inputButton }
        } else if answered != true {
            Text(answered == false ? "아직 오늘 컨디션을 입력하지 않았어요" : "오늘 컨디션을 확인하지 못했어요").font(.title3.weight(.bold))
            line("피로도, 근육통, 통증 세 가지만 답하면 됩니다.")
            inputButton
        } else if let c = condition, c.state == "score", let score = c.score {
            ScoreView(score: score, condition: c)
        } else if let c = condition, c.state == "collecting", let need = c.need, let have = c.have {
            Label("오늘 입력 완료", systemImage: "checkmark.circle.fill").font(.title3.weight(.bold)).foregroundStyle(Theme.good)
            line(ConditionText.remaining(c.remaining ?? need - have))
            ProgressView(value: Double(min(have, need)), total: Double(need)).tint(Theme.accent)
                .accessibilityLabel("\(need)일 중 \(have)일")
            Text("\(have) / \(need)일").font(.footnote).foregroundStyle(Theme.muted).monospacedDigit()
        } else {
            Label("오늘 입력 완료", systemImage: "checkmark.circle.fill").font(.title3.weight(.bold)).foregroundStyle(Theme.good)
            line("코치가 오늘 컨디션을 확인할 수 있어요. 점수는 지금 불러오지 못했어요.")
        }
    }

    private var inputButton: some View {
        Button(action: onInput) { Text("컨디션 입력하기").frame(maxWidth: .infinity, minHeight: 28) }
            .buttonStyle(ThemeButtonStyle())
    }
    private func line(_ s: String) -> some View {
        Text(s).font(.subheadline).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
    }
}

/// 점수와 항목별 이유. 합산 점수만 보여주지 않는다 (명세 §6.2.2)
private struct ScoreView: View {
    let score: Int
    let condition: MyCondition

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text("\(score)").font(.system(size: 48, weight: .bold)).monospacedDigit()
                Text("점").font(.title3).fontWeight(.semibold)
                Spacer()
                Text("80점 = 나의 평소").font(.subheadline).foregroundStyle(Theme.muted)
            }
            .accessibilityElement(children: .combine)
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.input)
                    Capsule().fill(Theme.accent).frame(width: g.size.width * CGFloat(min(max(score, 0), 100)) / 100)
                    Rectangle().fill(Theme.text).frame(width: 2, height: 16).offset(x: g.size.width * 0.8 - 1)
                }
            }
            .frame(height: 10)
            .accessibilityHidden(true)
            VStack(spacing: 0) {
                ForEach(condition.items ?? [], id: \.key) { item in
                    HStack(alignment: .firstTextBaseline) {
                        Text(ConditionText.name(item.key)).font(.subheadline)
                        Spacer()
                        Text(ConditionText.value(item)).font(.subheadline).fontWeight(.semibold).monospacedDigit()
                        Text(ConditionText.usual(item)).font(.footnote).foregroundStyle(Theme.muted).monospacedDigit()
                            .frame(minWidth: 104, alignment: .trailing)
                    }
                    .padding(.vertical, 9)
                    .overlay(alignment: .top) { Rectangle().fill(Theme.input).frame(height: 1) }
                }
            }
            Text(condition.answers_only == true
                 ? "내 답 기준이에요. 피로도와 근육통은 숫자가 클수록 힘든 상태예요."
                 : "피로도와 근육통은 숫자가 클수록 힘든 상태예요. 기기 기록: \(condition.device ?? "워치")")
                .font(.footnote).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
        }
    }
}

// MARK: - 운동 후

struct SessionCard: View {
    let sessions: [DoneSession]
    let due: String?
    let onInput: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("운동 후 기록").font(.headline)
            ForEach(Array(sessions.enumerated()), id: \.offset) { _, s in
                Label("\(SessionDue.name(s.period)) RPE \(ConditionText.number(s.rpe))", systemImage: "checkmark.circle.fill")
                    .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.good)
            }
            if let due {
                Text("\(SessionDue.name(due)) 운동이 끝났어요. 얼마나 힘들었는지 알려 주세요.")
                    .font(.subheadline).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                Button(action: onInput) { Text("RPE 입력하기").frame(maxWidth: .infinity, minHeight: 28) }
                    .buttonStyle(ThemeButtonStyle())
            } else {
                if sessions.isEmpty {
                    Text("훈련이나 경기가 끝나면 입력해 주세요.").font(.subheadline).foregroundStyle(Theme.muted)
                }
                Button(action: onInput) {
                    Text(sessions.isEmpty ? "RPE 입력하기" : "추가하거나 고치기").font(.subheadline).fontWeight(.semibold)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(RoundedRectangle(cornerRadius: 12).fill(Theme.input))
                }
                .buttonStyle(.plain)
            }
        }
        .cardBox()
    }
}

/// 끝난 훈련 가운데 RPE 가 없는 것. 안드로이드 SessionDue 와 같은 규칙
enum SessionDue {
    static func name(_ period: String?) -> String {
        switch period { case "morning": return "오전"; case "afternoon": return "오후"; case "evening": return "야간"; default: return "오늘" }
    }
    /// 시작 시각으로 본 시간대. 12시 전 오전, 19시 전 오후, 그 뒤 야간
    static func slot(_ time: String) -> String {
        let h = Int(time.prefix(2)) ?? 12
        return h < 12 ? "morning" : h < 19 ? "afternoon" : "evening"
    }
    /// 시간이 없으면 90분으로 본다. 시작 시각이 없는 일정은 언제 끝나는지 모르므로 묻지 않는다
    static func period(sessions: [SessionItem], date: String, done: [DoneSession], now: Date, phone: TimeZone = .current) -> String? {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd HH:mm"
        let asked = sessions.filter { ($0.kind == "match" || $0.kind == "training") && !($0.time ?? "").isEmpty && $0.exerciseList.isEmpty }
        let slots = Set(asked.map { slot($0.time ?? "") })
        for s in asked {
            let time = s.time ?? ""
            f.timeZone = s.timezone.flatMap(TimeZone.init(identifier:)) ?? phone
            guard let start = f.date(from: "\(date) \(time)") else { continue }
            guard now >= start.addingTimeInterval(Double((s.durationMin ?? 0) > 0 ? s.durationMin! : 90) * 60) else { continue }
            let p = slot(time)
            // 저녁 무렵 훈련은 선수가 오후로도 야간으로도 넣는다. 그날 둘 중 하나만 있으면 어느 쪽으로 넣었든 한 것으로 본다
            let other = p == "afternoon" ? "evening" : p == "evening" ? "afternoon" : nil
            let filled = done.contains { d in
                d.period == nil || d.period == p || (other != nil && d.period == other && !slots.contains(other ?? ""))
            }
            if !filled { return p }
        }
        return nil
    }
}

// MARK: - 서버 응답과 글자

struct MyCondition: Codable {
    let ok: Bool
    let state: String?          // no_answer | pain | collecting | score
    let answered: Bool?
    let score: Int?
    let answers_only: Bool?
    let items: [ConditionItem]?
    let device: String?
    let have: Int?
    let need: Int?
    let remaining: Int?
    let sessions: [DoneSession]?

    var isAnswered: Bool { state == "pain" ? answered == true : state != "no_answer" }
}

struct ConditionItem: Codable {
    let key: String
    let value: Double
    let usual: Double?
    let score: Double?
    let days: Int?
}

struct DoneSession: Codable {
    let period: String?
    let rpe: Double
}

enum ConditionText {
    static func remaining(_ n: Int) -> String {
        n > 0 ? "점수를 보려면 \(n)일 데이터가 더 필요합니다." : "데이터가 모두 모였어요. 다음에 입력하는 날부터 점수를 보여드려요."
    }
    static func name(_ key: String) -> String {
        ["fatigue": "피로도", "soreness": "근육통", "sleep": "수면", "hrv": "HRV", "rhr": "안정시 심박"][key] ?? key
    }
    static func number(_ v: Double) -> String { v == v.rounded() ? String(Int(v)) : String(format: "%.1f", v) }
    private static func format(_ key: String, _ v: Double) -> String {
        switch key {
        case "sleep": return SleepText.format(v)
        case "hrv": return "\(Int(v.rounded()))ms"
        case "rhr": return "\(Int(v.rounded()))회"
        default: return number(v)
        }
    }
    static func value(_ i: ConditionItem) -> String { format(i.key, i.value) }
    static func usual(_ i: ConditionItem) -> String {
        if i.key == "hrv", let d = i.days, d > 0 { return "\(d)일째 낮음" }
        return i.usual.map { "평소 \(format(i.key, $0))" } ?? ""
    }
}

final class ConditionService {
    static let shared = ConditionService()

    /// 못 읽으면 nil. 화면은 내 기록으로 입력 여부만 보여준다
    func fetch() async -> MyCondition? {
        guard let token = await SupabaseAuth.shared.validAccessToken(),
              let url = URL(string: "\(Config.supabaseURL)/functions/v1/my-condition") else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = Data("{}".utf8)
        guard let (data, resp) = try? await URLSession.shared.data(for: req), (resp as? HTTPURLResponse)?.statusCode == 200,
              let c = try? JSONDecoder().decode(MyCondition.self, from: data), c.ok, c.state != nil else { return nil }
        return c
    }
}
