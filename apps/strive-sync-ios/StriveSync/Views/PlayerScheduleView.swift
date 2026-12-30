// PlayerScheduleView.swift — 선수 주간 일정 (구단 월~일, 센터 일~토. Services/WeekRule.swift).
// 각 요일 작은 카드 + 탭하면 세션 시간/장소 상세 노출.
// "일정" 탭은 주간 전체, "오늘" 탭은 오늘 하루만 (todayOnly).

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
    @State private var weekOffset: Int = 0
    @State private var week: WeekData?
    @State private var isLoading = true
    @State private var errorMessage: String?
    @State private var selectedIdx: Int? = nil
    @State private var showAddSheet = false
    @State private var addSheetDate: Date = Date()

    var body: some View {
        VStack(spacing: 12) {
            if todayOnly { todayHeader } else { weekNavigator }
            if isLoading && !(todayOnly && week != nil) {
                ProgressView().padding(.vertical, 20)
            } else if let errorMessage {
                errorCard(errorMessage)
            } else if let week {
                if !todayOnly { dayGrid(week) }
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
                Text("이번 주 보기").font(.subheadline).fontWeight(.semibold).frame(minHeight: 44).contentShape(Rectangle())
            }
            .foregroundStyle(Theme.link)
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
        // 기타 내용이 두 줄인 날이 있어도 7칸의 높이와 날짜 줄을 맞춘다
        HStack(alignment: .top, spacing: 5) {
            ForEach(Array(week.days.enumerated()), id: \.offset) { idx, day in
                dayCard(idx: idx, day: day, isToday: day.date == week.today)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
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
                if day.shown.kind == "none" {
                    Text(day.shown.label).font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.muted).padding(.vertical, 2)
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
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background(isSelected ? day.typeColor.opacity(0.22) : Theme.input)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(isSelected ? Theme.visible(day.typeColor) : Color.clear, lineWidth: 1.5)
            )
            .cornerRadius(8)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(day.korDowShort)요일 \(day.dayOfMonth)일\(isToday ? ", 오늘" : ""), \(day.shown.read)")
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
                    } else if let opponent = s.opponent {
                        Text("vs \(opponent)").font(.subheadline).fontWeight(.semibold)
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

    /// base: 오늘 날짜. 휴대폰 날짜로 먼저 부르고, 서버가 아는 오늘(선수 활동 지역)이 그 주에 없으면 그날로 한 번 더 부른다
    private func reload(base: String? = nil) async {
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

        let offset = weekOffset
        let today = base ?? (offset == 0 ? nil : week?.today) ?? WeekRule.iso(Date())
        let start = WeekRule.start(today: today, offset: offset, center: Config.isCenter)
        let body: [String: Any] = start.map { ["p_week_start": $0] } ?? [:]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                errorMessage = UserText.load; return
            }
            let w = try JSONDecoder().decode(WeekData.self, from: data)
            guard offset == weekOffset else { return }     // 읽는 사이 다른 주로 넘긴 경우
            if w.ok {
                if offset == 0, base == nil, let now = w.today, !w.days.contains(where: { $0.date == now }) {
                    await reload(base: now); return
                }
                self.week = w
                onLoaded(w)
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
