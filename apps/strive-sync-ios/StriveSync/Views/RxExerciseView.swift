// RxExerciseView.swift — 보강 처방을 운동마다 나눠 보여준다. 안드로이드 ui/RxExercises.kt 와 같은 동작.
// 일정에는 목록만, 누르면 운동 하나를 한 화면에 크게. 완료 표시와 수행 기록은 만들지 않는다(소유자 결정).

import SwiftUI
import UIKit

/// 서버가 단위까지 붙여 보낸다 ("2세트", "10회")
struct RxExercise: Codable {
    let name: String?
    let sets: String?
    let amount: String?
    let side: String?
    let load: String?
    let note: String?
    let images: [String]?       // 시작·끝 사진. 확인된 사진이 없으면 빈 배열
    let video_id: String?
    let video_query: String?

    var photoURLs: [URL] { (images ?? []).compactMap { URL(string: $0) } }
    /// 정해 둔 영상이 있으면 그 영상, 없으면 유튜브 검색
    var videoURL: URL? {
        if let id = video_id, !id.isEmpty { return Self.youtube("/watch", "v", id) }
        guard let q = video_query, !q.isEmpty else { return nil }
        return Self.youtube("/results", "search_query", q)
    }
    var videoLabel: String { video_id?.isEmpty == false ? "동작 영상 보기" : "유튜브에서 영상 찾기" }

    private static func youtube(_ path: String, _ name: String, _ value: String) -> URL? {
        var c = URLComponents(string: "https://www.youtube.com\(path)")
        c?.queryItems = [URLQueryItem(name: name, value: value)]
        return c?.url
    }

    var label: String { name ?? "운동" }
    /// "2세트 × 10회"
    var dose: String { [sets, amount].compactMap { $0 }.joined(separator: " × ") }
    /// "양쪽 · 맨몸"
    var detail: String { [side, load].compactMap { $0 }.joined(separator: " · ") }
}

struct RxExerciseList: View {
    let title: String
    let note: String?
    let exercises: [RxExercise]
    @State private var opened: Opened? = UserDefaults.standard.bool(forKey: "rxpage") ? Opened(id: UserDefaults.standard.integer(forKey: "rxfrom")) : nil

    private struct Opened: Identifiable { let id: Int }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let note { RxNote(text: note, box: Theme.card) }
            ForEach(exercises.indices, id: \.self) { i in
                Button { opened = Opened(id: i) } label: { row(i) }
                    .buttonStyle(.plain)
                    .accessibilityHint("운동 방법 크게 보기")
            }
            Button { opened = Opened(id: 0) } label: {
                Text("운동 크게 보기").font(.subheadline).frame(maxWidth: .infinity)
            }
            .buttonStyle(ThemeButtonStyle())
        }
        .fullScreenCover(item: $opened) { RxExercisePager(title: title, exercises: exercises, page: $0.id).themed() }
    }

    private func row(_ i: Int) -> some View {
        let e = exercises[i]
        return HStack(alignment: .top, spacing: 10) {
            Text("\(i + 1)")
                .font(.footnote).fontWeight(.bold)
                .foregroundStyle(Theme.muted)
                .frame(minWidth: 18)
                .padding(.top, 2)
            VStack(alignment: .leading, spacing: 3) {
                Text(e.label).font(.subheadline).fontWeight(.semibold)
                if !e.dose.isEmpty { Text(e.dose).font(.body).fontWeight(.bold) }
                if !e.detail.isEmpty { Text(e.detail).font(.footnote).foregroundStyle(Theme.muted) }
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.footnote).foregroundStyle(Theme.muted).padding(.top, 3)
        }
        .padding(12)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 10).fill(Theme.card))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

private struct RxNote: View {
    let text: String
    let box: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("코치 메모").font(.caption).fontWeight(.semibold).foregroundStyle(Theme.muted)
            Text(text).font(.subheadline).fixedSize(horizontal: false, vertical: true)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 10).fill(box))
    }
}

/// 운동 하나를 한 화면에. 휴대폰을 내려놓고 멀리서도 보이게 크게, 운동하는 동안 화면이 꺼지지 않게
struct RxExercisePager: View {
    let title: String
    let exercises: [RxExercise]
    @State var page: Int
    @Environment(\.dismiss) private var dismiss

    private var last: Bool { page >= exercises.count - 1 }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                TabView(selection: $page) {
                    ForEach(exercises.indices, id: \.self) { i in one(exercises[i]).tag(i) }
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                footer
            }
            .background(Theme.page.ignoresSafeArea())
            .navigationTitle("\(page + 1) / \(exercises.count)")
            .navigationBarTitleDisplayMode(.inline)
            .themedBar()
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("닫기") { dismiss() }.buttonStyle(BarButtonStyle()) }
            }
        }
        .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
        .task {
            guard UserDefaults.standard.bool(forKey: "swipe") else { return }
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            func find(_ v: UIView) -> UIScrollView? {
                if let s = v as? UIScrollView, s.isPagingEnabled || s is UICollectionView { return s }
                for c in v.subviews { if let f = find(c) { return f } }
                return nil
            }
            for w in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).flatMap({ $0.windows }) {
                if let s = find(w), s.isScrollEnabled, s.panGestureRecognizer.isEnabled {
                    s.setContentOffset(CGPoint(x: s.bounds.width, y: s.contentOffset.y), animated: true); break
                }
            }
        }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
    }

    private func one(_ e: RxExercise) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(title).font(.subheadline).foregroundStyle(Theme.muted)
                Text(e.label).font(.title).fontWeight(.bold)
                if !e.photoURLs.isEmpty { RxPhotos(urls: e.photoURLs, name: e.label) }
                if let url = e.videoURL {
                    Link(destination: url) {
                        Label(e.videoLabel, systemImage: "play.rectangle.fill")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(Theme.text)
                            .frame(maxWidth: .infinity, minHeight: 50)
                            .background(RoundedRectangle(cornerRadius: 12).fill(Theme.input))
                    }
                }
                HStack(spacing: 10) {
                    if let s = e.sets { box(s) }
                    if let a = e.amount { box(a) }
                }
                if !e.detail.isEmpty { Text(e.detail).font(.title3).fontWeight(.semibold) }
                if let n = e.note { Text(n).font(.title3).lineSpacing(5) }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(20)
        }
    }

    private func box(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 34, weight: .bold))
            .lineLimit(1).minimumScaleFactor(0.5)
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity, minHeight: 92)
            .background(RoundedRectangle(cornerRadius: 14).fill(Theme.card))
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Text(last ? "마지막 운동입니다" : "다음: \(exercises[page + 1].label)").lineLimit(1)
                Spacer(minLength: 0)
                if !last { Text("옆으로 밀기 ›").fixedSize().accessibilityHidden(true) }
            }
            .font(.footnote).foregroundStyle(Theme.muted)
            HStack(spacing: 10) {
                if page > 0 {
                    Button { withAnimation { page -= 1 } } label: {
                        Text("이전").fontWeight(.semibold).foregroundStyle(Theme.text)
                            .frame(maxWidth: .infinity).padding(.vertical, 14)
                            .background(RoundedRectangle(cornerRadius: 12).fill(Theme.input))
                    }
                    .buttonStyle(.plain)
                }
                Button { if last { dismiss() } else { withAnimation { page += 1 } } } label: {
                    Text(last ? "목록으로" : "다음 운동").frame(maxWidth: .infinity)
                }
                .buttonStyle(ThemeButtonStyle())
            }
        }
        .padding(16)
        .background(Theme.card.ignoresSafeArea(edges: .bottom))
    }
}

/// 시작·끝 사진을 번갈아 보여준다. 불러오지 못하면 자리를 남기지 않는다.
/// AsyncImage 는 옆으로 빨리 넘기면 취소된 채로 멈추므로 직접 받는다
private struct RxPhotos: View {
    let urls: [URL]
    let name: String
    @State private var photos: [UIImage] = []
    @State private var failed = false
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        if !failed {
            VStack(alignment: .leading, spacing: 6) {
                Group {
                    if photos.isEmpty {
                        ProgressView().frame(maxWidth: .infinity)
                    } else if still {
                        HStack(spacing: 6) { ForEach(photos.indices, id: \.self) { photo($0) } }
                    } else {
                        TimelineView(.periodic(from: .now, by: 1)) { t in
                            let on = Int(t.date.timeIntervalSinceReferenceDate) % photos.count
                            ZStack { ForEach(photos.indices, id: \.self) { photo($0).opacity($0 == on ? 1 : 0) } }
                        }
                    }
                }
                .frame(maxWidth: .infinity).frame(height: 230)
                .background(Theme.card)
                .clipShape(RoundedRectangle(cornerRadius: 14))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(name) 동작 사진")
                Text("참고 사진").font(.caption).foregroundStyle(Theme.muted)
            }
            .task { if photos.isEmpty { await load() } }
        }
    }

    private func photo(_ i: Int) -> some View { Image(uiImage: photos[i]).resizable().scaledToFit() }

    private func load() async {
        var got: [UIImage] = []
        for url in urls {
            do {
                let (data, resp) = try await URLSession.shared.data(from: url)
                if (resp as? HTTPURLResponse)?.statusCode == 200, let image = UIImage(data: data) { got.append(image) }
            } catch {
                if Task.isCancelled { return }   // 다시 보이면 처음부터 받는다
            }
        }
        if got.isEmpty { failed = true } else { photos = got }
    }
}
