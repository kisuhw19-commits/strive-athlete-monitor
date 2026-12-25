// ThemeColors.swift — 구단 테마 색 계산 (화면과 무관한 순수 계산).
// 기준은 qa/app-theme/palette.js 이고 안드로이드 theme/Palette.kt 와 같은 답을 내야 한다.
// 시험: app-check.yml 이 qa/app-theme/check.swift 로 qa/fixtures/app-theme.json 과 비교한다. 색은 "#rrggbb" 소문자.

import Foundation

struct Palette: Equatable {
    var page = "", card = "", input = "", text = "", muted = ""
    var topbar = "", topbarText = "", topbarLine = ""
    var accent = "", onAccent = "", link = ""
    var danger = "", warn = "", good = "", info = ""

    private static let defaults = [
        "topbar_bg": "#14161c", "topbar_border": "#c6f432", "brand_bar": "#c6f432", "active_tab": "#c6f432", "player_accent": "#c6f432",
        "button_bg": "#c6f432", "page_bg": "#0a0b0f", "card_bg": "#14161c", "topbar_text": "#f2f4f7", "body_text": "#f2f4f7",
    ]

    var isDark: Bool { Self.lum(text) > Self.lum(card) }
    var topbarDark: Bool { Self.lum(topbarText) > Self.lum(topbar) }

    /// theme: teams.theme 의 값들. 없거나 색이 아니면 그 자리만 기본값
    init(theme: [String: String]?) {
        func t(_ key: String) -> String { Self.hex(theme?[key]) ?? Self.defaults[key] ?? "#000000" }
        card = t("card_bg")
        text = Self.contrast(t("body_text"), card) >= 4.5 ? t("body_text") : Self.bw(card)
        // 바탕에서 본문 글자를 읽을 수 없으면(어두운 바탕 + 흰 카드) 카드색에서 만든 바탕을 쓴다
        page = Self.contrast(text, t("page_bg")) >= 4.5 ? t("page_bg") : Self.mix(text, card, 0.06)
        input = Self.mix(card, Self.contrast(text, "#000000") > Self.contrast(text, "#ffffff") ? "#000000" : "#ffffff", 0.84)
        if Self.contrast(input, card) < 1.1 { input = Self.mix(text, card, 0.09) }
        let areas = [card, page, input], ink = text, base = card
        muted = stride(from: 68, to: 100, by: 4).map { Self.mix(ink, base, Double($0) / 100) }.first { Self.ok($0, areas, 4.5) } ?? ink
        topbar = t("topbar_bg")
        topbarText = Self.contrast(t("topbar_text"), topbar) >= 4.5 ? t("topbar_text") : Self.bw(topbar)
        topbarLine = t("topbar_border")
        let strong = ["button_bg", "active_tab", "player_accent", "topbar_border", "brand_bar"].map(t).first { Self.ok($0, areas, 3) } ?? ink
        accent = strong
        var best: String?
        for c in [page, topbar, card] where Self.contrast(c, strong) >= 4.5 {
            if best.map({ Self.contrast(c, strong) > Self.contrast($0, strong) }) ?? true { best = c }
        }
        onAccent = best ?? Self.bw(strong)
        link = Self.ok(strong, areas, 4.5) ? strong : ink
        func status(_ list: [String]) -> String { list.first { Self.ok($0, areas, 4.5) } ?? ink }
        danger = status(["#ef4444", "#fca5a5", "#fecaca", "#b91c1c", "#7f1d1d"])
        warn = status(["#f97316", "#fdba74", "#fed7aa", "#c2410c", "#7c2d12"])
        good = status(["#22c55e", "#86efac", "#bbf7d0", "#15803d", "#14532d"])
        info = status(["#3b82f6", "#93c5fd", "#bfdbfe", "#1d4ed8", "#1e3a8a"])
    }

    /// 차트 색이 카드에 묻히면 글자색 쪽으로 섞는다
    func visible(_ color: String) -> String {
        [100, 80, 60, 40, 20].map { Self.mix(color, text, Double($0) / 100) }.first { Self.ok($0, [card, input], 3) } ?? text
    }

    static func hex(_ v: String?) -> String? {
        guard var h = v?.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        if h.hasPrefix("#") { h.removeFirst() }
        guard [3, 6].contains(h.count), h.allSatisfy({ $0.isASCII && $0.isHexDigit }) else { return nil }
        h = h.lowercased()
        return "#" + (h.count == 3 ? h.map { "\($0)\($0)" }.joined() : h)
    }
    static func rgb(_ c: String) -> [Int] {
        let n = Int(c.dropFirst(), radix: 16) ?? 0
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    }
    static func mix(_ a: String, _ b: String, _ w: Double) -> String {
        let x = rgb(a), y = rgb(b)
        var out = "#"
        for i in 0..<3 {
            let v: Double = Double(x[i]) * w + Double(y[i]) * (1 - w)
            out += String(format: "%02x", Int((v + 0.5).rounded(.down)))
        }
        return out
    }
    static func lum(_ c: String) -> Double {
        var out = 0.0
        for (n, weight) in zip(rgb(c), [0.2126, 0.7152, 0.0722]) {
            let s = Double(n) / 255
            let linear: Double = s <= 0.03928 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4)
            out += weight * linear
        }
        return out
    }
    static func contrast(_ a: String, _ b: String) -> Double { let x = lum(a), y = lum(b); return (max(x, y) + 0.05) / (min(x, y) + 0.05) }
    private static func ok(_ c: String, _ on: [String], _ min: Double) -> Bool { on.allSatisfy { contrast(c, $0) >= min } }
    private static func bw(_ bg: String) -> String { contrast("#ffffff", bg) >= contrast("#000000", bg) ? "#ffffff" : "#000000" }
}
