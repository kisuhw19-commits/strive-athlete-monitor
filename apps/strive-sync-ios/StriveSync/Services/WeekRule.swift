// WeekRule.swift — 선수 앱 일정의 한 주와 하루 표시 규칙. 안드로이드 schedule/WeekRule.kt 와 같은 규칙
// 기준표: qa/fixtures/app-week.json (app-check.yml 이 비교한다)
import Foundation

enum WeekRule {
    private static let calendar: Calendar = {
        var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "UTC")!; return c
    }()
    private static func formatter(_ zone: TimeZone) -> DateFormatter {
        // 휴대폰 달력이 불교력 등이어도 서버에는 서기 날짜를 보낸다
        let f = DateFormatter(); f.calendar = Calendar(identifier: .gregorian); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"; f.timeZone = zone
        return f
    }
    static func iso(_ date: Date, _ zone: TimeZone = .current) -> String { formatter(zone).string(from: date) }

    /// 서버에 보낼 한 주의 시작 날짜. 구단은 늘 월요일을 보낸다 (서버 기본값은 옛 앱이 쓰는 일요일).
    /// 센터는 예전처럼 이번 주는 보내지 않고, 다른 주는 일요일
    static func start(today: String, offset: Int, center: Bool) -> String? {
        if center && offset == 0 { return nil }
        let f = formatter(calendar.timeZone)
        guard let day = f.date(from: today) else { return nil }
        let weekday = calendar.component(.weekday, from: day)          // 1 = 일요일
        let back = center ? weekday - 1 : (weekday + 5) % 7
        return calendar.date(byAdding: .day, value: 7 * offset - back, to: day).map(f.string(from:))
    }

    /// 구단 "일정" 탭의 한 달. month: "2027-01", starts: 달력에 놓일 주의 월요일들 (4~6주). 서버는 월요일마다 7일씩 준다
    static func month(today: String, offset: Int) -> (month: String, starts: [String])? {
        let f = formatter(calendar.timeZone)
        guard let day = f.date(from: today),
              let this = calendar.date(from: calendar.dateComponents([.year, .month], from: day)),
              let first = calendar.date(byAdding: .month, value: offset, to: this),
              let next = calendar.date(byAdding: .month, value: 1, to: first) else { return nil }
        var starts: [String] = []
        var monday = calendar.date(byAdding: .day, value: -((calendar.component(.weekday, from: first) + 5) % 7), to: first)!
        while monday < next { starts.append(f.string(from: monday)); monday = calendar.date(byAdding: .day, value: 7, to: monday)! }
        return (String(f.string(from: first).prefix(7)), starts)
    }

    /// 하루의 종류와 표시. 일정을 넣지 않은 날("등록된 일정 없음")과 코치가 넣은 휴식을 구분한다
    struct Day: Equatable {
        let kind: String     // match | training | recovery | other | rest | none
        let label: String    // 7칸 카드에 보이는 글
        let read: String     // 화면 읽어 주기

        init(type: String, sessions: [(kind: String?, title: String?)], center: Bool) {
            let other = sessions.first { $0.kind == "other" }
            let v: (kind: String, label: String, read: String)
            switch type {
            case "match":    v = (type, "경기", "경기")
            case "training": v = (type, "훈련", "훈련")
            case "recovery": v = (type, "회복", "회복")
            default:
                if center {
                    v = type == "other" ? ("other", "기타", "기타") : ("rest", "휴식", "휴식")
                } else if let other {
                    let title = (other.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines), name = title.isEmpty ? "기타" : title
                    v = ("other", name, name)
                } else if sessions.isEmpty {
                    v = ("none", "–", "등록된 일정 없음")
                } else {
                    v = ("rest", "휴식", "휴식")
                }
            }
            kind = v.kind; label = v.label; read = v.read
        }
    }

    /// 띄어쓰기에서만 줄이 나뉘게 글자 사이를 보이지 않는 문자로 잇는다 ("원정 이 / 동" 방지)
    static func wrapped(_ text: String) -> String {
        text.split(separator: " ").map { $0.map(String.init).joined(separator: "\u{2060}") }.joined(separator: " ")
    }
}
