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
    @State private var opened: Opened?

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
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
    }

    private func one(_ e: RxExercise) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(title).font(.subheadline).foregroundStyle(Theme.muted)
                Text(e.label).font(.title).fontWeight(.bold)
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
            Text(last ? "마지막 운동입니다" : "다음: \(exercises[page + 1].label)")
                .font(.footnote).foregroundStyle(Theme.muted).lineLimit(1)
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
