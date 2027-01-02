// PlayerScheduleView.swift — 선수 일정. 구단은 한 달 달력(월~일), 센터는 한 주(일~토). Services/WeekRule.swift.
// 날짜마다 작은 카드 + 탭하면 세션 시간/장소 상세 노출.
// "일정" 탭은 전체, "오늘" 탭은 오늘 하루만 (todayOnly).

import SwiftUI
import UIKit

/// 화면 안에 넣는 일정 상자 (NavigationStack / navigationTitle 없음).
struct PlayerScheduleCompactSection: View {
    /// 부모가 pull-to-refresh 할 때 변경 → task(id:) 로 reload 트리거.
    var refreshToken: Int = 0
    /// "오늘" 탭: 오늘 일정만 보여주고, 나머지는 "일정" 탭으로 보낸다
    var todayOnly = false
    var openAll: () -> Void = {}
    var onLoaded: (WeekData) -> Void = { _ in }
    @State private var weekOffset: Int = 0          // 구단 "일정" 탭에서는 달 수
    @State private var week: WeekData?
    @State private var isLoading = true
    @State private var errorMessage: String?
    @State private var selectedIdx: Int? = nil
    @State private var showAddSheet = false
    @State private var addSheetDate: Date = Date()

    private var monthly: Bool { !todayOnly && !Config.isCenter }
    private var month: (month: String, starts: [String])? { WeekRule.month(today: week?.today ?? WeekRule.iso(Date()), offset: weekOffset) }
    /// 지금 가진 일정이 보고 있는 달의 것인지. 달을 넘기는 동안 앞 달 일정이 새 달 것처럼 보이지 않게 한다
    private var monthReady: Bool { monthly && week != nil && week?.week_start == month?.starts.first }

    var body: some View {
        VStack(spacing: 12) {
            if todayOnly { todayHeader } else if monthly { monthNavigator } else { weekNavigator }
            if monthly ? !monthReady && errorMessage == nil : isLoading && !(todayOnly && week != nil) {
                ProgressView().padding(.vertical, 20).frame(minHeight: monthly ? 320 : nil)
            } else if let errorMessage {
                errorCard(errorMessage)
            } else if let week {
                if monthly { monthGrid(week); monthHint } else if !todayOnly { dayGrid(week) }
                if let idx = selectedIdx, idx < week.days.count {
                    dayDetail(week.days[idx])
                }
            }
        }
        .padding()
        .background(Theme.card)
        .cornerRadius(12)
        .task(id: refreshToken) { await Task { await reload() }.value }   // 도중에 취소되지 않게
        .onChange(of: weekOffset) { _, _ in
            Task { await reload() }
        }
    }

    private var todayHeader: some View {
        HStack {
            Text("오늘 일정").font(.headline)
            Spacer()
            Button(action: openAll) {
                Text(Config.isCenter ? "이번 주 보기" : "달력 보기").font(.subheadline).fontWeight(.semibold).frame(minHeight: 44).contentShape(Rectangle())
            }
            .foregroundStyle(Theme.link)
        }
    }

    private var monthNavigator: some View {
        HStack(spacing: 10) {
            weekArrow("chevron.left", label: "이전 달") { weekOffset -= 1 }
            Text(monthTitle).font(.headline).fontWeight(.bold).frame(maxWidth: .infinity)
            weekArrow("chevron.right", label: "다음 달") { weekOffset += 1 }
        }
    }

    private var monthTitle: String {
        let p = (month?.month ?? "").split(separator: "-").compactMap { Int($0) }
        return p.count == 2 ? "\(String(p[0]))년 \(p[1])월" : ""
    }

    /// 한 달 달력. 요일 줄은 맨 위에 한 번, 일정이 없는 날은 비워 둔다 (안드로이드 MonthGrid 와 동일)
    private func monthGrid(_ week: WeekData) -> some View {
        let days = Array(week.days.enumerated()), name = month?.month ?? ""
        return VStack(spacing: 4) {
            HStack(spacing: 4) {
                ForEach(days.prefix(7), id: \.offset) { _, d in
                    Text(d.korDowShort).font(.system(size: 12)).foregroundStyle(dowColor(d)).frame(maxWidth: .infinity)
                }
            }
            .accessibilityHidden(true)
            ForEach(Array(stride(from: 0, to: days.count, by: 7)), id: \.self) { i in
                HStack(alignment: .top, spacing: 4) {
                    ForEach(days[i..<min(i + 7, days.count)], id: \.offset) { idx, day in
                        dayCard(idx: idx, day: day, isToday: day.date == week.today, month: name)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder
    private var monthHint: some View {
        if weekOffset != 0 || selectedIdx == nil {
            HStack {
                if selectedIdx == nil { Text("날짜를 누르면 그날 일정이 나와요.").font(.caption).foregroundStyle(Theme.muted) }
                Spacer()
                if weekOffset != 0 {
                    Button { weekOffset = 0 } label: {
                        Text("이번 달로").font(.subheadline).fontWeight(.semibold).frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .foregroundStyle(Theme.link)
                }
            }
        }
    }

    private func dowColor(_ day: DayData) -> Color {
        day.korDowShort == "일" ? Theme.danger : day.korDowShort == "토" ? Theme.info : Theme.muted
    }

    @ViewBuilder
    private var weekNavigator: some View {
        HStack(spacing: 10) {
            weekArrow("chevron.left", label: "이전 주") { weekOffset -= 1 }

            VStack(spacing: 1) {
                Text(weekLabel).font(.subheadline).fontWeight(.bold)
                if let w = week {
                    Text("\(formatShort(w.weekStart)) ~ \(formatShort(w.weekEnd))")
                        .font(.caption2).foregroundStyle(Theme.muted)
                }
            }
            .frame(maxWidth: .infinity)

            weekArrow("chevron.right", label: "다음 주") { weekOffset += 1 }
        }
    }

    /// 보이는 크기는 그대로, 누르는 영역만 44×44
    private func weekArrow(_ icon: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .foregroundStyle(Theme.link)
                .frame(width: 36, height: 34)
                .background(RoundedRectangle(cornerRadius: 8).fill(Theme.input))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    private var weekLabel: String {
        switch weekOffset {
        case 0: return "이번 주 일정"
        case -1: return "지난 주"
        case 1: return "다음 주"
        default: return weekOffset < 0 ? "\(-weekOffset)주 전" : "\(weekOffset)주 후"
        }
    }

    @ViewBuilder
    private func dayGrid(_ week: WeekData) -> some View {
        // 기타 내용이 두 줄인 날이 있어도 7칸의 높이와 날짜 줄을 맞춘다
        HStack(alignment: .top, spacing: 5) {
            ForEach(Array(week.days.enumerated()), id: \.offset) { idx, day in
                dayCard(idx: idx, day: day, isToday: day.date == week.today)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    /// month: 한 달 달력의 칸이면 그 달("2027-01"). 요일을 빼고, 다른 달의 날은 흐리게
    @ViewBuilder
    private func dayCard(idx: Int, day: DayData, isToday: Bool, month: String? = nil) -> some View {
        let isSelected = selectedIdx == idx
        let outside = month.map { !day.date.hasPrefix($0) } ?? false
        let number = month == nil ? day.dayOfMonth : String(Int(day.dayOfMonth) ?? 0)
        let name = month == nil ? "\(day.korDowShort)요일 \(number)일" : "\(Int(day.date.dropFirst(5).prefix(2)) ?? 0)월 \(number)일 \(day.korDowShort)요일"
        Button {
            withAnimation(.easeInOut(duration: 0.15)) {
                selectedIdx = isSelected ? nil : idx
            }
        } label: {
            VStack(spacing: 4) {
                if month == nil { Text(day.korDowShort).font(.system(size: 12)).foregroundStyle(dowColor(day)) }
                Text(number)
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(isToday ? Theme.onAccent : Theme.text)
                    .frame(width: 24, height: 24)
                    .background(isToday ? Theme.accent : Color.clear)
                    .clipShape(Circle())
                if day.shown.kind == "none" {
                    if month == nil { Text(day.shown.label).font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.muted).padding(.vertical, 2) }
                } else if day.shown.kind == "other" {
                    Text(WeekRule.wrapped(day.shown.label))
                        .font(.system(size: 12, weight: .semibold))
                        .lineLimit(2).minimumScaleFactor(0.75).multilineTextAlignment(.center)
                        .padding(.horizontal, 3).padding(.vertical, 2)
                        .background(day.typeColor.opacity(0.18))
                        .foregroundStyle(Theme.text)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                        .padding(.horizontal, 2)
                } else {
                    Text(day.shown.label)
                        .font(.system(size: 12, weight: .semibold))
                        .lineLimit(1).fixedSize()
                        .padding(.horizontal, 5).padding(.vertical, 2)
                        .background(day.typeColor.opacity(0.18))
                        .foregroundStyle(Theme.text)
                        .clipShape(Capsule())
                }
            }
            .padding(.vertical, month == nil ? 8 : 4)
            .frame(maxWidth: .infinity, minHeight: month == nil ? nil : 56, maxHeight: .infinity, alignment: .top)
            .background(isSelected ? day.typeColor.opacity(0.22) : Theme.input)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(isSelected ? Theme.visible(day.typeColor) : Color.clear, lineWidth: 1.5)
            )
            .cornerRadius(8)
        }
        .buttonStyle(.plain)
        .opacity(outside ? 0.45 : 1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(name)\(isToday ? ", 오늘" : ""), \(day.shown.read)")
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
    }

    @ViewBuilder
    private func dayDetail(_ day: DayData) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(day.detailTitle).font(.subheadline).fontWeight(.semibold)
                Spacer()
                if day.shown.kind != "none" {
                    Text(day.shown.label)
                        .font(.caption).fontWeight(.semibold)
                        .padding(.horizontal, 7).padding(.vertical, 2)
                        .background(day.typeColor.opacity(0.18))
                        .foregroundStyle(Theme.text)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                }
            }
            if day.shown.kind == "none" {
                Text("등록된 일정 없음").font(.caption).foregroundStyle(Theme.muted)
            } else if day.sessions.isEmpty {
                HStack(spacing: 6) {
                    Image(systemName: "moon.zzz").font(.caption)
                    Text("예정된 세션 없음 — 휴식일")
                        .font(.caption).foregroundStyle(Theme.muted)
                }
            } else {
                ForEach(Array(day.sessions.enumerated()), id: \.offset) { _, s in
                    sessionRow(s, date: day.date)
                }
            }

            // + 일정 추가 버튼
            if !todayOnly { Button {
                addSheetDate = parseDate(day.date) ?? Date()
                showAddSheet = true
            } label: {
                Label("일정 추가", systemImage: "plus.circle.fill")
                    .font(.caption).fontWeight(.semibold)
                    .frame(maxWidth: .infinity).padding(.vertical, 8)
            }
            .buttonStyle(.bordered)
            .tint(Theme.link)
            .padding(.top, 2) }
        }
        .padding()
        .background(Theme.input)
        .cornerRadius(10)
        .sheet(isPresented: $showAddSheet) {
            AddScheduleSheet(defaultDate: addSheetDate) {
                Task { await reload() }
            }
            .themed()
        }
    }

    private func parseDate(_ iso: String) -> Date? {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.timeZone = TimeZone.current
        return f.date(from: iso)
    }

    @ViewBuilder
    private func sessionRow(_ s: SessionItem, date: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: s.kindIcon)
                .foregroundStyle(Theme.visible(s.kindColor))
                .frame(width: 20)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    if let t = s.timeLabel(on: date) {
                        Text(t).font(.subheadline).fontWeight(.bold)
                    }
                    if let title = s.title, !title.isEmpty {
                        Text(title).font(.subheadline).fontWeight(.semibold)
                    } else if let match = s.matchName(center: Config.isCenter) {
                        Text(match).font(.subheadline).fontWeight(.semibold)
                    } else if s.kind == "rest" {
                        Text("휴식").font(.subheadline).fontWeight(.semibold)
                    }
                    if s.isIndividual {
                        Text("개별")
                            .font(.caption).fontWeight(.semibold)
                            .padding(.horizontal, 5).padding(.vertical, 1)
                            .background(Color.purple.opacity(0.15))
                            .foregroundStyle(Theme.text)
                            .clipShape(Capsule())
                    }
                }
                if let venue = s.venue, !venue.isEmpty {
                    Label(venue, systemImage: "location")
                        .font(.caption).foregroundStyle(Theme.muted)
                }
                if let dur = s.durationMin, dur > 0 {
                    Text("\(dur)분" + (s.plannedRpe.map { " · 계획 RPE \($0)" } ?? ""))
                        .font(.caption).foregroundStyle(Theme.muted)
                }
                if s.exerciseList.isEmpty, let desc = s.description, !desc.isEmpty {
                    Text(desc).font(.subheadline).fixedSize(horizontal: false, vertical: true)
                }
                if !s.logPaths.isEmpty { TrainingLogButton(paths: s.logPaths, title: s.title ?? "훈련일지") }
            }
            Spacer()
        }
        if !s.exerciseList.isEmpty {
            RxExerciseList(title: s.title ?? "보강 운동", note: s.player_note, exercises: s.exerciseList)
        }
    }

    @ViewBuilder
    private func errorCard(_ message: String) -> some View {
        HStack {
            Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Theme.warn)
            Text(message).font(.caption).foregroundStyle(Theme.muted)
            Spacer()
            Button { Task { await reload() } } label: {
                Image(systemName: "arrow.clockwise")
            }
        }
    }

    /// base: 오늘 날짜. 휴대폰 날짜로 먼저 부르고, 서버가 아는 오늘(선수 활동 지역)이 그 주(달력은 그 달)에 없으면 그날로 한 번 더 부른다
    private func reload(base: String? = nil) async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }

        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            errorMessage = "로그인이 만료됐어요. 다시 로그인해 주세요."; return
        }
        let offset = weekOffset, monthly = self.monthly
        let today = base ?? (offset == 0 ? nil : week?.today) ?? WeekRule.iso(Date())
        do {
            let w: WeekData
            if monthly {
                // 달력에 놓일 주를 함께 불러 하나로 잇는다. 한 주라도 못 읽으면 보여주지 않는다 (빈 날로 잘못 보이지 않게)
                guard let starts = WeekRule.month(today: today, offset: offset)?.starts else { errorMessage = UserText.load; return }
                let parts = try await withThrowingTaskGroup(of: WeekData.self) { group in
                    for s in starts { group.addTask { try await Self.fetch(s, token: token) } }
                    var all: [WeekData] = []
                    for try await p in group { all.append(p) }
                    return all.sorted { $0.weekStart < $1.weekStart }
                }
                w = parts.first { !$0.ok } ?? WeekData(
                    ok: true, error: nil, week_start: parts.first?.week_start, week_end: parts.last?.week_end, today: parts.first?.today,
                    team_id: parts.first?.team_id, player_id: parts.first?.player_id, days: parts.flatMap(\.days))
            } else {
                w = try await Self.fetch(WeekRule.start(today: today, offset: offset, center: Config.isCenter), token: token)
            }
            guard offset == weekOffset else { return }     // 읽는 사이 다른 주·달로 넘긴 경우
            if w.ok {
                if offset == 0, base == nil, let now = w.today,
                   monthly ? now.prefix(7) != today.prefix(7) : !w.days.contains(where: { $0.date == now }) {
                    await reload(base: now); return
                }
                // 같은 달을 다시 읽은 것이면 (일정 추가, 당겨서 새로고침) 보던 날을 그대로 둔다
                let keep = monthly && week?.week_start == w.week_start ? selectedIdx : nil
                self.week = w
                onLoaded(w)
                self.selectedIdx = keep ?? w.days.firstIndex(where: { $0.date == w.today && (!monthly || offset == 0) })
            } else {
                errorMessage = UserText.clean(w.error, UserText.load)
            }
        } catch is BadReply {
            if offset == weekOffset { errorMessage = UserText.load }
        } catch {
            if offset == weekOffset { errorMessage = UserText.failure(error, UserText.load) }
        }
    }

    private struct BadReply: Error {}

    /// 그날부터 7일. start 가 없으면 서버 기본 주
    private static func fetch(_ start: String?, token: String) async throws -> WeekData {
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/get_my_week_schedule") else { throw BadReply() }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: Any] = start.map { ["p_week_start": $0] } ?? [:]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard (resp as? HTTPURLResponse)?.statusCode == 200 else { throw BadReply() }
        return try JSONDecoder().decode(WeekData.self, from: data)
    }

    private func formatShort(_ iso: String) -> String {
        iso.count >= 10 ? String(iso.suffix(5)).replacingOccurrences(of: "-", with: ".") : iso
    }
}

/// "일정" 탭
struct PlayerScheduleView: View {
    @State private var refreshToken = 0

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    if Config.isCenter { CenterWeekButton { refreshToken &+= 1 } }
                    PlayerScheduleCompactSection(refreshToken: refreshToken)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 20)
            }
            .themedHeader("일정")
            .refreshable {
                refreshToken &+= 1
                try? await Task.sleep(nanoseconds: 600_000_000)
            }
        }
    }
}

// MARK: - Models

struct WeekData: Codable {
    let ok: Bool
    let error: String?
    let week_start: String?
    let week_end: String?
    let today: String?
    let team_id: String?
    let player_id: String?
    let days: [DayData]

    var weekStart: String { week_start ?? "" }
    var weekEnd: String { week_end ?? "" }
}

struct DayData: Codable, Identifiable {
    let date: String
    let dow: String       // "sun" ~ "sat"
    let type: String      // "match" | "training" | "recovery" | "rest"
    let sessions: [SessionItem]

    var id: String { date }

    var korDowShort: String {
        switch dow {
        case "sun": return "일"
        case "mon": return "월"
        case "tue": return "화"
        case "wed": return "수"
        case "thu": return "목"
        case "fri": return "금"
        case "sat": return "토"
        default: return dow
        }
    }

    var dayOfMonth: String {
        date.count >= 10 ? String(date.suffix(2)) : date
    }

    /// 화면에 보일 종류와 글 (Services/WeekRule.swift)
    var shown: WeekRule.Day { WeekRule.Day(type: type, sessions: sessions.map { ($0.kind, $0.title) }, center: Config.isCenter) }

    var typeColor: Color {
        switch shown.kind {
        case "match":    return .red
        case "training": return .mint
        case "recovery": return .blue
        case "other":    return .orange
        default:         return .gray
        }
    }

    var detailTitle: String {
        let d = date.replacingOccurrences(of: "-", with: ".")
        return "\(d) (\(korDowShort))"
    }
}

struct SessionItem: Codable {
    let kind: String?            // "match" | "training" | "recovery" | "rest"
    let time: String?            // "HH:MM"
    let opponent: String?
    let home_away: String?
    let competition: String?
    let venue: String?
    let result: String?
    let notes: String?
    let session_type: String?
    let title: String?
    let duration_min: Int?
    let planned_rpe: Int?
    let description: String?
    let is_individual: Bool?
    let timezone: String?        // 일정이 열리는 곳의 시간대. 없으면 표시하지 않음
    let log_paths: [String]?     // 훈련일지 사진 경로. 옛 서버는 보내지 않는다
    let player_note: String?     // 보강 처방: 코치가 선수에게 보낸 메모
    let exercises: [RxExercise]? // 보강 처방: 운동 목록. 옛 서버는 보내지 않는다

    /// 경기 이름. 센터는 회원이 넣은 홈·원정도 보이고, 정하지 않은 상대팀은 "경기"라고만 쓴다
    func matchName(center: Bool) -> String? {
        guard let opponent else { return nil }
        guard center else { return "vs \(opponent)" }
        return [opponent == "상대 미정" ? "경기" : "vs \(opponent)", home_away == "home" ? "홈" : home_away == "away" ? "원정" : nil].compactMap { $0 }.joined(separator: " · ")
    }

    /// 일정 장소와 휴대폰의 시간대가 다르면 두 시각을 함께 보여준다.
    func timeLabel(on date: String, phone: TimeZone = .current) -> String? {
        guard let time, !time.isEmpty else { return nil }
        guard let timezone, let place = TimeZone(identifier: timezone) else { return time }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd HH:mm"
        f.timeZone = place
        guard let at = f.date(from: "\(date) \(time)"),
              place.secondsFromGMT(for: at) != phone.secondsFromGMT(for: at) else { return time }
        f.timeZone = phone
        let local = f.string(from: at)              // 휴대폰 시간대의 날짜·시각
        let sameDay = local.hasPrefix(date)
        let shown = sameDay ? String(local.suffix(5)) : String(local.dropFirst(5)).replacingOccurrences(of: "-", with: "/")
        return "\(time) 현지 (내 폰 \(shown))"
    }

    var kindIcon: String {
        switch kind {
        case "match":    return "trophy.fill"
        case "training": return "figure.run"
        case "recovery": return "leaf.fill"
        case "other":    return "ellipsis.circle.fill"
        default:         return "moon.zzz"
        }
    }

    var kindColor: Color {
        switch kind {
        case "match":    return .red
        case "training": return .mint
        case "recovery": return .blue
        case "other":    return .orange
        default:         return .gray
        }
    }

    var durationMin: Int? { duration_min }
    var plannedRpe: Int? { planned_rpe }
    var isIndividual: Bool { is_individual ?? false }
    var logPaths: [String] { log_paths ?? [] }
    var exerciseList: [RxExercise] { exercises ?? [] }
}

// MARK: - 훈련일지 (안드로이드 ui/TrainingLog.kt 와 같은 동작)

/// 일정에 붙은 훈련일지 사진을 크게 보여준다.
struct TrainingLogButton: View {
    let paths: [String]
    let title: String
    @State private var show = false

    var body: some View {
        Button { show = true } label: {
            Label(paths.count > 1 ? "훈련일지 보기 (\(paths.count)장)" : "훈련일지 보기", systemImage: "doc.richtext")
                .font(.caption).fontWeight(.semibold)
                .padding(.vertical, 4)
        }
        .buttonStyle(.bordered)
        .tint(Theme.link)
        .padding(.top, 4)
        .fullScreenCover(isPresented: $show) { TrainingLogViewer(paths: paths, title: title).themed() }
    }
}

struct TrainingLogViewer: View {
    let paths: [String]
    let title: String
    @Environment(\.dismiss) private var dismiss
    @State private var page = 0

    var body: some View {
        NavigationStack {
            TabView(selection: $page) {
                ForEach(Array(paths.enumerated()), id: \.offset) { i, path in
                    TrainingLogPage(path: path).tag(i)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .background(Color.black)
            .navigationTitle(paths.count > 1 ? "\(title) \(page + 1)/\(paths.count)" : title)
            .themedBar()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("닫기") { dismiss() }.buttonStyle(BarButtonStyle()) }
            }
        }
    }
}

private struct TrainingLogPage: View {
    let path: String
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        ZStack {
            Color.black
            if let image {
                ZoomableImage(image: image)
            } else if failed {
                VStack(spacing: 12) {
                    Text("훈련일지를 불러오지 못했습니다.").foregroundStyle(.white)
                    Button("다시 시도") { failed = false; Task { await load() } }.buttonStyle(.bordered).tint(.white)
                }
            } else {
                ProgressView().tint(.white)
            }
        }
        .task { if image == nil { await load() } }
    }

    private func load() async {
        // 비공개 저장 공간이라 로그인한 선수의 권한으로 받는다
        guard let token = await SupabaseAuth.shared.validAccessToken(),
              let encoded = path.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "\(Config.supabaseURL)/storage/v1/object/authenticated/training-logs/\(encoded)") else {
            failed = true; return
        }
        var req = URLRequest(url: url)
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard (resp as? HTTPURLResponse)?.statusCode == 200, let img = UIImage(data: data) else { failed = true; return }
            image = img
        } catch is CancellationError {
        } catch let e as URLError where e.code == .cancelled {
        } catch {
            failed = true
        }
    }
}

/// 두 손가락으로 확대하고, 두 번 누르면 확대·원래 크기.
private struct ZoomableImage: UIViewRepresentable {
    let image: UIImage

    func makeUIView(context: Context) -> UIScrollView {
        let scroll = UIScrollView()
        scroll.backgroundColor = .black
        scroll.minimumZoomScale = 1
        scroll.maximumZoomScale = 5
        scroll.showsVerticalScrollIndicator = false
        scroll.showsHorizontalScrollIndicator = false
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.delegate = context.coordinator
        let view = context.coordinator.view
        view.image = image
        view.contentMode = .scaleAspectFit
        view.isUserInteractionEnabled = true
        view.isAccessibilityElement = true
        view.accessibilityLabel = "훈련일지 사진"
        view.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(view)
        NSLayoutConstraint.activate([
            view.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
            view.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
            view.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            view.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            view.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
            view.heightAnchor.constraint(equalTo: scroll.frameLayoutGuide.heightAnchor),
        ])
        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.toggle(_:)))
        tap.numberOfTapsRequired = 2
        view.addGestureRecognizer(tap)
        return scroll
    }

    func updateUIView(_ scroll: UIScrollView, context: Context) {
        context.coordinator.view.image = image
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator: NSObject, UIScrollViewDelegate {
        let view = UIImageView()
        func viewForZooming(in scrollView: UIScrollView) -> UIView? { view }
        @objc func toggle(_ g: UITapGestureRecognizer) {
            guard let scroll = view.superview as? UIScrollView else { return }
            if scroll.zoomScale > 1 { scroll.setZoomScale(1, animated: true); return }
            let p = g.location(in: view), size = CGSize(width: scroll.bounds.width / 2.5, height: scroll.bounds.height / 2.5)
            scroll.zoom(to: CGRect(x: p.x - size.width / 2, y: p.y - size.height / 2, width: size.width, height: size.height), animated: true)
        }
    }
}
