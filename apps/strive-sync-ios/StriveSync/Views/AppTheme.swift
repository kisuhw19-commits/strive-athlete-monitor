// AppTheme.swift — 구단 테마를 화면에 입힌다. 안드로이드 ui/AppTheme.kt 와 같은 역할.
// 화면 코드에 색을 직접 쓰지 않고 Theme.card 같은 이름을 쓴다 (상태를 구분하는 색은 제외).

import SwiftUI
import UIKit

/// 지금 테마의 색
enum Theme {
    fileprivate(set) static var palette = Palette(theme: nil)

    static var page: Color { Color(hex: palette.page) }
    static var card: Color { Color(hex: palette.card) }
    static var input: Color { Color(hex: palette.input) }
    static var text: Color { Color(hex: palette.text) }
    static var muted: Color { Color(hex: palette.muted) }
    static var topbar: Color { Color(hex: palette.topbar) }
    static var topbarText: Color { Color(hex: palette.topbarText) }
    static var accent: Color { Color(hex: palette.accent) }
    static var onAccent: Color { Color(hex: palette.onAccent) }
    static var link: Color { Color(hex: palette.link) }
    static var danger: Color { Color(hex: palette.danger) }
    static var warn: Color { Color(hex: palette.warn) }
    static var good: Color { Color(hex: palette.good) }
    static var info: Color { Color(hex: palette.info) }

    /// 차트 색이 카드에 묻히지 않게
    static func visible(_ color: Color) -> Color {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard UIColor(color).getRed(&r, green: &g, blue: &b, alpha: &a) else { return color }
        let hex = "#" + [r, g, b].map { String(format: "%02x", Int((min(max($0, 0), 1) * 255).rounded())) }.joined()
        return Color(hex: palette.visible(hex))
    }
}

extension Color {
    init(hex: String) {
        let c = Palette.rgb(hex).map { Double($0) / 255 }
        self.init(red: c[0], green: c[1], blue: c[2])
    }
}

/// teams 표의 한 줄. 테마가 없는 팀은 theme 이 null
struct TeamBrand: Codable, Equatable {
    var team_name: String?
    var brand_name: String?
    var logo_url: String?
    var theme: [String: String?]?

    var name: String? { [brand_name, team_name].compactMap { $0 }.first { !$0.isEmpty } }
    var palette: Palette { Palette(theme: theme?.compactMapValues { $0 }) }

    init(team_name: String? = nil, brand_name: String? = nil, logo_url: String? = nil, theme: [String: String?]? = nil) {
        self.team_name = team_name; self.brand_name = brand_name; self.logo_url = logo_url; self.theme = theme
    }

    /// 색이 아닌 값이 섞여 있어도 앱이 멈추지 않게 글자만 골라 읽는다
    init(json: [String: Any]) {
        self.init(
            team_name: json["team_name"] as? String, brand_name: json["brand_name"] as? String, logo_url: json["logo_url"] as? String,
            theme: (json["theme"] as? [String: Any])?.compactMapValues { $0 as? String }
        )
    }
}

/// 마지막 테마를 휴대폰에 두어 다음에 열 때 바로 그 색으로 시작한다 (인터넷이 없어도 같다).
@MainActor
final class ThemeStore: ObservableObject {
    static let shared = ThemeStore()
    private static let key = "teamBrand"

    @Published private(set) var brand = TeamBrand()
    /// 색이 바뀐 횟수. RootView 가 화면을 새 색으로 다시 그리는 데 쓴다
    @Published private(set) var version = 0

    private init() { show(Self.saved()) }

    private static func saved() -> TeamBrand {
        UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode(TeamBrand.self, from: $0) } ?? TeamBrand()
    }

    /// 로그인한 팀의 테마
    func set(_ new: TeamBrand) {
        if let data = try? JSONEncoder().encode(new) { UserDefaults.standard.set(data, forKey: Self.key) }
        show(new)
    }
    /// 가입 화면에서 초대 코드를 확인한 동안만. 저장하지 않는다
    func preview(_ new: TeamBrand) { show(new) }
    func endPreview() { show(Self.saved()) }
    /// 로그아웃
    func reset() {
        UserDefaults.standard.removeObject(forKey: Self.key)
        show(TeamBrand())
    }

    private func show(_ new: TeamBrand) {
        let palette = new.palette, changed = palette != Theme.palette
        Theme.palette = palette
        brand = new
        if changed { version += 1 }
        paintBars()
    }

    /// 맨 위 띠와 두 칸 고르기. 새로 그려지는 화면부터 적용된다
    private func paintBars() {
        let p = Theme.palette, text = UIColor(Color(hex: p.topbarText))
        let nav = UINavigationBarAppearance()
        nav.configureWithOpaqueBackground()
        nav.backgroundColor = UIColor(Theme.topbar)
        nav.shadowColor = .clear
        nav.titleTextAttributes = [.foregroundColor: text]
        nav.largeTitleTextAttributes = [.foregroundColor: text]
        let button = UIBarButtonItemAppearance()
        button.normal.titleTextAttributes = [.foregroundColor: text]
        nav.buttonAppearance = button
        nav.doneButtonAppearance = button
        nav.backButtonAppearance = button
        let bar = UINavigationBar.appearance()
        bar.standardAppearance = nav
        bar.scrollEdgeAppearance = nav
        bar.compactAppearance = nav
        bar.tintColor = text

        let segment = UISegmentedControl.appearance()
        segment.backgroundColor = UIColor(Theme.input)
        segment.selectedSegmentTintColor = UIColor(Theme.accent)
        segment.setTitleTextAttributes([.foregroundColor: UIColor(Theme.text)], for: .normal)
        segment.setTitleTextAttributes([.foregroundColor: UIColor(Theme.onAccent)], for: .selected)
    }
}

// MARK: - 아래 탭

struct TabEntry {
    let label: String
    let icon: String
}

/// 화면을 바꿔도 입력하던 내용이 남도록 TabView 는 그대로 두고, 막대만 직접 그린다.
/// 시스템 막대로는 고른 탭에 알약 모양 바탕을 넣을 수 없다. 색만으로 구분하면 구단 색에 따라 보이지 않는다.
struct ThemedTabs<Content: View>: View {
    @Binding var selection: Int
    let entries: [TabEntry]
    @ViewBuilder let content: () -> Content
    @State private var typing = false

    var body: some View {
        VStack(spacing: 0) {
            TabView(selection: $selection) {
                Group { content() }.toolbar(.hidden, for: .tabBar)
            }
            if !typing { bar }
        }
        .background(Theme.page.ignoresSafeArea())
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in typing = true }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in typing = false }
    }

    private var bar: some View {
        HStack(spacing: 0) {
            ForEach(entries.indices, id: \.self) { i in
                let on = selection == i
                Button { selection = i } label: {
                    VStack(spacing: 3) {
                        Image(systemName: entries[i].icon)
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(on ? Theme.onAccent : Theme.muted)
                            .frame(width: 58, height: 30)
                            .background(Capsule().fill(on ? Theme.accent : Color.clear))
                        Text(entries[i].label)
                            .font(.system(size: 11, weight: on ? .bold : .medium))
                            .foregroundStyle(on ? Theme.text : Theme.muted)
                            .lineLimit(1).minimumScaleFactor(0.8)
                    }
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(.top, 6)
        .background(alignment: .top) { Theme.card.ignoresSafeArea(edges: .bottom) }
        .overlay(alignment: .top) { Rectangle().fill(Theme.input).frame(height: 1) }
    }
}

// MARK: - 화면 조각

/// 입력칸 안내 글자
func hintText(_ s: String) -> Text { Text(s).foregroundStyle(Theme.muted) }

extension View {
    /// 화면 전체에 테마를 입힌다. 창(sheet)은 바깥 설정을 물려받지 않으므로 창의 맨 바깥에도 붙인다
    func themed() -> some View {
        self
            .foregroundStyle(Theme.text, Theme.muted)
            .tint(Theme.link)
            .environment(\.colorScheme, Theme.palette.isDark ? .dark : .light)
            // 맨 위 시계·배터리 글자는 이 값만 따라간다. 그래서 카드가 아니라 띠 색에 맞춘다
            .preferredColorScheme(Theme.palette.topbarDark ? .dark : .light)
    }

    /// 탭 첫 화면의 맨 위 띠. 제목 한 줄에 구단 엠블럼을 옅게 깐다 (코치 대시보드 상단과 같은 모양).
    /// 시스템 띠는 쓰지 않는다. iOS 26 은 띠에 놓은 그림을 유리 버튼으로 감싸고, 큰 제목은 줄을 하나 더 만든다
    /// detail: 제목 아래 작은 줄 (HOME 의 영문 이름·생년월일)
    func themedHeader(_ title: String, detail: String? = nil) -> some View {
        self
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.page.ignoresSafeArea())
            .safeAreaInset(edge: .top, spacing: 0) { HeaderBand(title: title, detail: detail) }
            .navigationTitle(title)   // 다음 화면의 뒤로 가기 이름
            .toolbar(.hidden, for: .navigationBar)
    }

    /// 창과 다음 화면의 맨 위 띠: 색, 아래 선, 제목 글자. NavigationStack 안쪽 화면에 붙여야 적용된다.
    /// 셋을 함께 지정한다. toolbarColorScheme 만 쓰면 띠의 색이 사라진다
    func themedBar() -> some View {
        self
            .safeAreaInset(edge: .top, spacing: 0) { Color(hex: Theme.palette.topbarLine).frame(height: 2) }
            .toolbarBackground(Theme.topbar, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbar(.visible, for: .navigationBar)
            .toolbarColorScheme(Theme.palette.topbarDark ? .dark : .light, for: .navigationBar)
    }
}

private struct HeaderBand: View {
    let title: String
    let detail: String?

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.title2).fontWeight(.bold)
                if let detail { Text(detail).font(.footnote).fontWeight(.medium) }
            }
            .foregroundStyle(Theme.topbarText)
            .lineLimit(1).minimumScaleFactor(0.7)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            .padding(.vertical, detail == nil ? 0 : 8)
            .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
            .padding(.horizontal, 16)
            Color(hex: Theme.palette.topbarLine).frame(height: 2)
        }
        .background {
            Theme.topbar
                .overlay(alignment: .trailing) {
                    TeamEmblem(size: 190).opacity(0.18).offset(x: 44).accessibilityHidden(true)
                }
                .clipped()
                .ignoresSafeArea(edges: .top)
        }
    }
}

/// 테마 색을 입힌 Form
struct ThemedForm<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        Form { Group { content() }.listRowBackground(Theme.card) }
            .scrollContentBackground(.hidden)
            .background(Theme.page)
    }
}

/// 테마 색을 입힌 List
struct ThemedList<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        List { Group { content() }.listRowBackground(Theme.card) }
            .scrollContentBackground(.hidden)
            .background(Theme.page)
    }
}

/// 채운 버튼. 누를 수 없을 때는 입력칸 색
struct ThemeButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .fontWeight(.semibold)
            .foregroundStyle(enabled ? Theme.onAccent : Theme.muted)
            .padding(.vertical, 12).padding(.horizontal, 16)
            .background(RoundedRectangle(cornerRadius: 12).fill(enabled ? Theme.accent : Theme.input))
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}

/// 맨 위 띠에 놓는 버튼
struct BarButtonStyle: ButtonStyle {
    var strong = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .fontWeight(strong ? .semibold : .regular)
            .foregroundStyle(Theme.topbarText)
            .opacity(!enabled ? 0.45 : configuration.isPressed ? 0.6 : 1)
    }
}

/// 구단 엠블럼. 못 불러오면 아무것도 그리지 않는다 (깨진 그림을 보이지 않게)
struct TeamEmblem: View {
    var size: CGFloat = 30
    @ObservedObject private var store = ThemeStore.shared

    var body: some View {
        if let text = store.brand.logo_url, text.hasPrefix("https://"), let url = URL(string: text) {
            AsyncImage(url: url) { phase in
                if let image = phase.image { image.resizable().scaledToFit().frame(width: size, height: size) }
            }
        }
    }
}
