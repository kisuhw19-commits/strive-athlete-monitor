// PlayerScheduleView.swift — 선수 주간 일정 (일~토).
// 각 요일 작은 카드 + 탭하면 세션 시간/장소 상세 노출.
// HOME 탭 안에 PlayerScheduleCompactSection 로 임베드됨.

import SwiftUI
import UIKit

/// MyStatsView 내 임베드용 섹션 (NavigationStack / navigationTitle 없음).
struct PlayerScheduleCompactSection: View {
    /// 부모가 pull-to-refresh 할 때 변경 → task(id:) 로 reload 트리거.
    var refreshToken: Int = 0
    @State private var weekOffset: Int = 0
    @State private var week: WeekData?
    @State private var isLoading = true
    @State private var errorMessage: String?
    @State private var selectedIdx: Int? = nil
    @State private var showAddSheet = false
    @State private var addSheetDate: Date = Date()

    var body: some View {
        VStack(spacing: 12) {
            weekNavigator
            if isLoading {
                ProgressView().padding(.vertical, 20)
            } else if let errorMessage {
                errorCard(errorMessage)
            } else if let week {
                dayGrid(week)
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
        HStack(spacing: 5) {
            ForEach(Array(week.days.enumerated()), id: \.offset) { idx, day in
                dayCard(idx: idx, day: day, isToday: day.date == week.today)
            }
        }
    }

    @ViewBuilder
    private func dayCard(idx: Int, day: DayData, isToday: Bool) -> some View {
        let isSelected = selectedIdx == idx
        Button {
            withAnimation(.easeInOut(duration: 0.15)) {
                selectedIdx = isSelected ? nil : idx
            }
        } label: {
            VStack(spacing: 4) {
                Text(day.korDowShort)
                    .font(.system(size: 12))
                    .foregroundStyle(day.korDowShort == "일" ? Theme.danger
                                     : day.korDowShort == "토" ? Theme.info
                                     : Theme.muted)
                Text(day.dayOfMonth)
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(isToday ? Theme.onAccent : Theme.text)
                    .frame(width: 24, height: 24)
                    .background(isToday ? Theme.accent : Color.clear)
                    .clipShape(Circle())
                Text(day.typeLabel)
                    .font(.system(size: 12, weight: .semibold))
                    .lineLimit(1).fixedSize()
                    .padding(.horizontal, 5).padding(.vertical, 2)
                    .background(day.typeColor.opacity(0.18))
                    .foregroundStyle(Theme.text)
                    .clipShape(Capsule())
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 8)
            .background(isSelected ? day.typeColor.opacity(0.22) : Theme.input)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(isSelected ? Theme.visible(day.typeColor) : Color.clear, lineWidth: 1.5)
            )
            .cornerRadius(8)
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func dayDetail(_ day: DayData) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(day.detailTitle).font(.subheadline).fontWeight(.semibold)
                Spacer()
                Text(day.typeLabel)
                    .font(.caption).fontWeight(.semibold)
                    .padding(.horizontal, 7).padding(.vertical, 2)
                    .background(day.typeColor.opacity(0.18))
                    .foregroundStyle(Theme.text)
                    .clipShape(Capsule())
            }
            if day.sessions.isEmpty {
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
            Button {
                addSheetDate = parseDate(day.date) ?? Date()
                showAddSheet = true
            } label: {
                Label("일정 추가", systemImage: "plus.circle.fill")
                    .font(.caption).fontWeight(.semibold)
                    .frame(maxWidth: .infinity).padding(.vertical, 8)
            }
            .buttonStyle(.bordered)
            .tint(Theme.link)
            .padding(.top, 2)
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
                    } else if let opponent = s.opponent {
                        Text("vs \(opponent)").font(.subheadline).fontWeight(.semibold)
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

    private func reload() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }

        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            errorMessage = "로그인이 만료됐어요. 다시 로그인해 주세요."; return
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/get_my_week_schedule") else {
            errorMessage = UserText.load; return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let body: [String: Any]
        if weekOffset == 0 {
            body = [:]
        } else {
            let calendar = Calendar(identifier: .gregorian)
            var comp = DateComponents()
            comp.day = 7 * weekOffset
            let today = Date()
            let targetDate = calendar.date(byAdding: comp, to: today) ?? today
            let dow = calendar.component(.weekday, from: targetDate)
            var sundayComp = DateComponents()
            sundayComp.day = -(dow - 1)
            let sunday = calendar.date(byAdding: sundayComp, to: targetDate) ?? targetDate
            let fmt = DateFormatter()
            fmt.dateFormat = "yyyy-MM-dd"
            body = ["p_week_start": fmt.string(from: sunday)]
        }
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                errorMessage = UserText.load; return
            }
            let w = try JSONDecoder().decode(WeekData.self, from: data)
            if w.ok {
                self.week = w
                self.selectedIdx = w.days.firstIndex(where: { $0.date == w.today })
            } else {
                errorMessage = UserText.clean(w.error, UserText.load)
            }
        } catch {
            errorMessage = UserText.failure(error, UserText.load)
        }
    }

    private func formatShort(_ iso: String) -> String {
        iso.count >= 10 ? String(iso.suffix(5)).replacingOccurrences(of: "-", with: ".") : iso
    }
}

/// 독립 Tab 용 (현재 미사용 — HOME 에 임베드됨). 보존용.
struct PlayerScheduleView: View {
    @State private var weekOffset: Int = 0      // 0 = 이번 주, -1 = 지난주, +1 = 다음주
    @State private var week: WeekData?
    @State private var isLoading = true
    @State private var errorMessage: String?
    @State private var selectedIdx: Int? = nil  // 어떤 요일이 열렸는지

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    // 주간 네비 (지난주 / 이번주 / 다음주)
                    weekNavigator
                    if isLoading {
                        ProgressView("불러오는 중…").padding(.top, 40)
                    } else if let errorMessage {
                        errorCard(errorMessage)
                    } else if let week {
                        dayGrid(week)
                        if let idx = selectedIdx, idx < week.days.count {
                            dayDetail(week.days[idx])
                        } else {
                            Text("요일을 눌러 세션 상세 보기")
                                .font(.caption).foregroundStyle(Theme.muted)
                                .padding(.top, 8)
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 20)
            }
            .background(Theme.page)
            .navigationTitle("일정")
            .themedBar()
            .task { await reload() }
            .refreshable { await reload() }
            .onChange(of: weekOffset) { _, _ in
                Task { await reload() }
            }
        }
    }

    // MARK: - Subviews

    @ViewBuilder
    private var weekNavigator: some View {
        HStack(spacing: 12) {
            Button {
                weekOffset -= 1
            } label: {
                Image(systemName: "chevron.left").frame(width: 36, height: 36)
            }
            .buttonStyle(.bordered)

            VStack(spacing: 2) {
                Text(weekLabel)
                    .font(.headline).fontWeight(.bold)
                if let w = week {
                    Text("\(formatShort(w.weekStart)) ~ \(formatShort(w.weekEnd))")
                        .font(.caption).foregroundStyle(Theme.muted)
                }
            }
            .frame(maxWidth: .infinity)

            Button {
                weekOffset += 1
            } label: {
                Image(systemName: "chevron.right").frame(width: 36, height: 36)
            }
            .buttonStyle(.bordered)
        }
    }

    private var weekLabel: String {
        switch weekOffset {
        case 0:  return "이번 주"
        case -1: return "지난 주"
        case 1:  return "다음 주"
        default: return weekOffset < 0 ? "\(-weekOffset)주 전" : "\(weekOffset)주 후"
        }
    }

    @ViewBuilder
    private func dayGrid(_ week: WeekData) -> some View {
        HStack(spacing: 6) {
            ForEach(Array(week.days.enumerated()), id: \.offset) { idx, day in
                dayCard(idx: idx, day: day, isToday: day.date == week.today)
            }
        }
    }

    @ViewBuilder
    private func dayCard(idx: Int, day: DayData, isToday: Bool) -> some View {
        let isSelected = selectedIdx == idx
        Button {
            withAnimation(.easeInOut(duration: 0.15)) {
                selectedIdx = isSelected ? nil : idx
            }
        } label: {
            VStack(spacing: 6) {
                Text(day.korDowShort)
                    .font(.caption2)
                    .foregroundStyle(day.korDowShort == "일" ? Theme.danger
                                     : day.korDowShort == "토" ? Theme.info
                                     : Theme.muted)
                Text(day.dayOfMonth)
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(isToday ? Theme.onAccent : Theme.text)
                    .frame(width: 28, height: 28)
                    .background(isToday ? Theme.accent : Color.clear)
                    .clipShape(Circle())
                // 타입 뱃지
                Text(day.typeLabel)
                    .font(.system(size: 9, weight: .semibold))
                    .padding(.horizontal, 6).padding(.vertical, 2)
                    .background(day.typeColor.opacity(0.18))
                    .foregroundStyle(day.typeColor)
                    .clipShape(Capsule())
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 10)
            .background(isSelected ? day.typeColor.opacity(0.22) : Theme.card)
            .overlay(
                RoundedRectangle(cornerRadius: 10)
                    .stroke(isSelected ? Theme.visible(day.typeColor) : Color.clear, lineWidth: 1.5)
            )
            .cornerRadius(10)
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func dayDetail(_ day: DayData) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(day.detailTitle)
                    .font(.headline)
                Spacer()
                Text(day.typeLabel)
                    .font(.caption).fontWeight(.semibold)
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(day.typeColor.opacity(0.18))
                    .foregroundStyle(day.typeColor)
                    .clipShape(Capsule())
            }

            if day.sessions.isEmpty {
                HStack {
                    Image(systemName: "moon.zzz")
                    Text("예정된 세션 없음 — 휴식일")
                        .font(.subheadline).foregroundStyle(Theme.muted)
                }
                .padding(.vertical, 6)
            } else {
                ForEach(Array(day.sessions.enumerated()), id: \.offset) { _, s in
                    sessionRow(s, date: day.date)
                }
            }
        }
        .padding()
        .background(Theme.card)
        .cornerRadius(12)
    }

    @ViewBuilder
    private func sessionRow(_ s: SessionItem, date: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: s.kindIcon)
                .foregroundStyle(Theme.visible(s.kindColor))
                .frame(width: 24)
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    if let t = s.timeLabel(on: date) {
                        Text(t).font(.subheadline).fontWeight(.bold)
                    }
                    if let title = s.title, !title.isEmpty {
                        Text(title).font(.subheadline)
                    } else if let opponent = s.opponent {
                        Text("vs \(opponent)").font(.subheadline).fontWeight(.semibold)
                    }
                    if s.isIndividual {
                        Text("개별").font(.caption2).fontWeight(.semibold)
                            .padding(.horizontal, 5).padding(.vertical, 1)
                            .background(Color.purple.opacity(0.15))
                            .foregroundStyle(Theme.info)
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
                if let desc = s.description, !desc.isEmpty {
                    Text(desc).font(.caption).foregroundStyle(Theme.muted)
                }
                if !s.logPaths.isEmpty { TrainingLogButton(paths: s.logPaths, title: s.title ?? "훈련일지") }
            }
            Spacer()
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private func errorCard(_ message: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("일정 불러오기 실패", systemImage: "exclamationmark.triangle.fill")
                .foregroundStyle(Theme.warn)
                .font(.headline)
            Text(message).font(.caption).foregroundStyle(Theme.muted)
            Button { Task { await reload() } } label: {
                Label("다시 시도", systemImage: "arrow.clockwise")
            }
            .buttonStyle(.bordered)
        }
        .padding()
        .background(Theme.card)
        .cornerRadius(12)
    }

    // MARK: - Data

    private func reload() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }

        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            errorMessage = "로그인 필요"
            return
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/get_my_week_schedule") else {
            errorMessage = "URL 오류"
            return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        // p_week_start: nil 이면 이번 주 일요일. 오프셋 적용.
        let body: [String: Any]
        if weekOffset == 0 {
            body = [:]
        } else {
            let calendar = Calendar(identifier: .gregorian)
            var comp = DateComponents()
            comp.day = 7 * weekOffset
            let today = Date()
            let targetDate = calendar.date(byAdding: comp, to: today) ?? today
            let dow = calendar.component(.weekday, from: targetDate)  // Sunday=1
            var sundayComp = DateComponents()
            sundayComp.day = -(dow - 1)
            let sunday = calendar.date(byAdding: sundayComp, to: targetDate) ?? targetDate
            let fmt = DateFormatter()
            fmt.dateFormat = "yyyy-MM-dd"
            body = ["p_week_start": fmt.string(from: sunday)]
        }
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                errorMessage = "서버 오류: \(String(data: data, encoding: .utf8)?.prefix(120) ?? "")"
                return
            }
            let decoder = JSONDecoder()
            let w = try decoder.decode(WeekData.self, from: data)
            if w.ok {
                self.week = w
                self.selectedIdx = w.days.firstIndex(where: { $0.date == w.today })
            } else {
                errorMessage = w.error ?? "알 수 없는 오류"
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func formatShort(_ iso: String) -> String {
        iso.count >= 10 ? String(iso.suffix(5)).replacingOccurrences(of: "-", with: ".") : iso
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

    var typeLabel: String {
        switch type {
        case "match":    return "경기"
        case "training": return "훈련"
        case "recovery": return "회복"
        case "other":    return "기타"
        default:         return "휴식"
        }
    }

    var typeColor: Color {
        switch type {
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
