// ConsentView.swift — 동의 화면과 "내 정보"의 AI 스위치. 안드로이드 ui/ConsentScreen.kt 와 같은 동작.

import SwiftUI

/// 이미 가입한 선수가 앱을 열 때. 동의하기 전에는 다른 화면으로 가지 않는다
struct ConsentGateView: View {
    @EnvironmentObject var auth: SupabaseAuth
    @ObservedObject private var consent = ConsentService.shared
    @State private var docs: [ConsentDoc]?
    @State private var error: String?
    @State private var saving = false
    @State private var under14 = false

    var body: some View {
        Group {
            if under14 {
                Under14View(birth: nil, onBack: nil) { auth.signOut() }
            } else if let docs, !docs.isEmpty {
                ConsentView(docs: docs, existing: true, askBirth: consent.status?.needs_birthdate == true, saving: saving, error: error,
                            onExit: { auth.signOut() }, onAgree: { on, birth in Task { await save(docs, on, birth) } })
                    .id(docs.map { "\($0.item)\($0.version)" }.joined())
            } else if docs != nil || error != nil {
                ConsentRetryView(message: error ?? UserText.load) { await load(); await consent.reload() }
            } else {
                ProgressView()
            }
        }
        .task { await load() }
    }

    private func load() async {
        error = nil
        do { docs = try await consent.docs() } catch { docs = nil; self.error = UserText.load }
    }

    private func save(_ docs: [ConsentDoc], _ on: [String: Bool], _ birth: Date?) async {
        saving = true; error = nil
        let fail = await consent.give(docs, on, birth: birth)   // 성공하면 화면이 저절로 앱으로 넘어간다
        saving = false
        switch fail?.reason {
        case nil: break
        case "under_14": under14 = true
        case "document_changed", "missing_item": await load()
        default: error = fail?.text
        }
    }
}

/// 동의 상태를 확인하지 못했을 때
struct ConsentRetryView: View {
    let message: String
    let onRetry: () async -> Void
    @EnvironmentObject var auth: SupabaseAuth
    @State private var checking = false

    var body: some View {
        VStack(spacing: 16) {
            Text("동의 내용을 확인하지 못했어요").font(.title3).fontWeight(.bold)
            Text(message).font(.subheadline).foregroundStyle(Theme.muted)
            Button { Task { checking = true; await onRetry(); checking = false } } label: { if checking { ProgressView() } else { Text("다시 확인") } }
                .buttonStyle(ThemeButtonStyle()).disabled(checking)
            LogoutButton { auth.signOut() }.buttonStyle(.bordered)
        }
        .multilineTextAlignment(.center)
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// 처음에는 아무것도 체크하지 않는다. 필수를 모두 체크해야 버튼이 켜진다
struct ConsentView: View {
    let docs: [ConsentDoc]
    let existing: Bool
    var askBirth = false
    var saving = false
    var error: String?
    let onExit: () -> Void
    let onAgree: ([String: Bool], Date?) -> Void

    @State private var on: [String: Bool] = [:]
    @State private var open: Set<String> = []
    @State private var birth: Date?
    @State private var pickBirth = false

    private var ready: Bool { ConsentRule.left(docs, on) == 0 }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    Text(existing
                         ? "내 기록을 누가 보고 어떻게 쓰는지 안내가 새로 생겼어요. 동의하기 전에는 새 기록을 보내지 않습니다. 지금까지의 기록은 그대로 있어요."
                         : "내 기록을 어디에 쓰고 누가 보는지 하나씩 읽고 골라 주세요. 동의하기 전에는 기록을 보내지 않습니다.")
                        .font(.subheadline).padding(.bottom, 4)
                    ForEach(docs) { card($0) }
                    if askBirth { birthCard }
                    PrivacyPolicyLink().font(.subheadline)
                    if existing { DeleteAccountLink().font(.subheadline) }
                }
                .padding(16)
            }
            .background(Theme.page)
            .safeAreaInset(edge: .bottom, spacing: 0) { bottom }
            .themedHeader(existing ? "계속 쓰려면 동의가 필요해요" : "시작하기 전에 확인해 주세요")
        }
        .interactiveDismissDisabled(saving)
    }

    private func card(_ doc: ConsentDoc) -> some View {
        let checked = on[doc.item] == true, shown = open.contains(doc.item)
        return VStack(alignment: .leading, spacing: 4) {
            Button { on[doc.item] = !checked } label: {
                HStack(spacing: 12) {
                    Image(systemName: checked ? "checkmark.square.fill" : "square")
                        .font(.title2).foregroundStyle(checked ? Theme.link : Theme.muted)
                    Text(doc.title).font(.callout).fontWeight(.semibold).foregroundStyle(Theme.text).multilineTextAlignment(.leading)
                    Spacer(minLength: 4)
                    Text(doc.required ? "필수" : "선택")
                        .font(.footnote).fontWeight(.bold)
                        .foregroundStyle(doc.required ? Theme.onAccent : Theme.text)
                        .padding(.horizontal, 9).padding(.vertical, 3)
                        .background(Capsule().fill(doc.required ? Theme.accent : Theme.input))
                }
                .frame(minHeight: 46).contentShape(Rectangle())
            }
            .buttonStyle(.plain).disabled(saving)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(doc.title), \(doc.required ? "필수" : "선택")")
            .accessibilityValue(checked ? "동의함" : "동의하지 않음")
            .accessibilityAddTraits(checked ? [.isButton, .isSelected] : .isButton)

            HStack(spacing: 12) {
                Text(doc.summary).font(.footnote).foregroundStyle(Theme.muted)
                Spacer(minLength: 0)
                Button { if shown { open.remove(doc.item) } else { open.insert(doc.item) } } label: {
                    Text(shown ? "접기" : "자세히").font(.footnote).fontWeight(.semibold).foregroundStyle(Theme.link)
                        .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(doc.title) \(shown ? "접기" : "자세히")")
            }
            .padding(.leading, 36)

            if shown {
                ConsentRows(rows: doc.body).padding(12)
                    .background(RoundedRectangle(cornerRadius: 10).fill(Theme.input)).padding(.bottom, 8)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 6)
        .background(RoundedRectangle(cornerRadius: 14).fill(Theme.card))
    }

    private var birthCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { pickBirth = true } label: {
                HStack {
                    Text("생년월일").fontWeight(.semibold).foregroundStyle(Theme.text)
                    Spacer()
                    Text(birth.map(Birthdate.label) ?? "선택해 주세요").foregroundStyle(birth == nil ? Theme.link : Theme.muted)
                }
                .font(.callout).frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Text("만 14세 이상인지 확인하는 데 씁니다.").font(.footnote).foregroundStyle(Theme.muted)
        }
        .padding(16)
        .background(RoundedRectangle(cornerRadius: 14).fill(Theme.card))
        .sheet(isPresented: $pickBirth) { BirthdateSheet(date: $birth).themed().presentationBackground(Theme.card) }
    }

    private var bottom: some View {
        VStack(spacing: 6) {
            Text(error ?? (ready && askBirth && birth == nil ? "생년월일을 골라 주세요" : ConsentRule.hint(docs, on)))
                .font(.footnote).foregroundStyle(error == nil ? Theme.muted : Theme.danger).multilineTextAlignment(.center)
            Button { onAgree(on, birth) } label: {
                Text(saving ? "저장 중…" : existing ? "동의하고 계속 쓰기" : "동의하고 가입하기").frame(maxWidth: .infinity)
            }
            .buttonStyle(ThemeButtonStyle())
            .disabled(!ready || saving || (askBirth && birth == nil))
            Button(existing ? "동의하지 않고 로그아웃" : "가입 화면으로 돌아가기", action: onExit)
                .font(.subheadline).foregroundStyle(Theme.link).frame(minHeight: 44).disabled(saving)
        }
        .padding(.horizontal, 16).padding(.top, 10)
        .frame(maxWidth: .infinity)
        .background(Theme.card.ignoresSafeArea(edges: .bottom))
    }
}

struct ConsentRows: View {
    let rows: [ConsentRow]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(rows.indices, id: \.self) { i in
                VStack(alignment: .leading, spacing: 2) {
                    Text(rows[i].k).fontWeight(.semibold)
                    Text(rows[i].v)
                }
            }
        }
        .font(.footnote).foregroundStyle(Theme.text)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// birth 를 주면 가입 중(저장하기 전), 없으면 이미 가입한 선수
struct Under14View: View {
    let birth: Date?
    let onBack: (() -> Void)?
    let onExit: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("만 14세 미만은 보호자가 동의해야 쓸 수 있어요.").font(.headline)
                        Text("앱에서는 보호자 동의를 받지 않습니다. 담당 코치에게 말해 주세요.").font(.subheadline)
                        Text(birth == nil ? "지금까지의 기록은 그대로 있습니다." : "지금까지 입력한 내용은 저장하지 않았습니다.").font(.footnote).foregroundStyle(Theme.muted)
                        if let birth { Text("입력한 생년월일: \(Birthdate.label(birth))").font(.subheadline) }
                    }
                    .padding(16).frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 14).fill(Theme.card))
                    if let onBack {
                        Button(action: onBack) { Text("생년월일 다시 고르기").frame(maxWidth: .infinity) }.buttonStyle(ThemeButtonStyle())
                    }
                    Button(onBack == nil ? "로그아웃" : "가입하지 않고 나가기", action: onExit)
                        .foregroundStyle(Theme.link).frame(maxWidth: .infinity, minHeight: 44)
                    if onBack == nil { DeleteAccountLink().frame(maxWidth: .infinity) }
                }
                .padding(16)
            }
            .background(Theme.page)
            .themedHeader("보호자 동의가 필요해요")
        }
    }
}

struct PrivacyPolicyLink: View {
    var body: some View {
        if let url = URL(string: Config.privacyURL) { Link("개인정보 처리방침 보기", destination: url).foregroundStyle(Theme.link).frame(minHeight: 44) }
    }
}

/// "내 정보"의 개인정보 칸. AI 동의만 따로 끄고 켤 수 있다. 센터에는 AI 항목이 없어 스위치가 보이지 않는다
struct PrivacySection: View {
    @ObservedObject private var consent = ConsentService.shared
    @State private var saving = false
    @State private var error: String?
    @State private var askOff = false
    @State private var doc: ConsentDoc?

    var body: some View {
        Section("개인정보") {
            if let ai = consent.ai {
                VStack(alignment: .leading, spacing: 4) {
                    Toggle("AI 분석 이용", isOn: Binding(get: { ai.agreed }, set: { turnOn in
                        error = nil
                        if turnOn { Task { await showDoc() } } else { askOff = true }
                    }))
                    .disabled(saving)
                    Text(ai.agreed ? "코치가 AI를 쓸 때 내 기록을 이름 없이 보냅니다." : "내 기록을 AI에 보내지 않습니다.")
                        .font(.caption).foregroundStyle(Theme.muted)
                    if let error { Text(error).font(.caption).foregroundStyle(Theme.danger) }
                }
                .confirmationDialog("AI 이용 동의를 거둘까요?", isPresented: $askOff, titleVisibility: .visible) {
                    Button("동의 거두기", role: .destructive) { Task { await set(false, ai.version) } }
                    Button("취소", role: .cancel) { }
                } message: {
                    Text("앞으로 AI에 내 기록을 보내지 않습니다. 이미 만든 운동 처방은 그대로 남습니다.")
                }
                .sheet(item: $doc) { d in
                    NavigationStack {
                        ScrollView { ConsentRows(rows: d.body).padding(16) }
                            .background(Theme.page)
                            .navigationTitle(d.title).themedBar().navigationBarTitleDisplayMode(.inline)
                            .toolbar {
                                ToolbarItem(placement: .cancellationAction) { Button("취소") { doc = nil }.buttonStyle(BarButtonStyle()) }
                                ToolbarItem(placement: .confirmationAction) {
                                    Button("동의하기") { doc = nil; Task { await set(true, d.version) } }.buttonStyle(BarButtonStyle(strong: true))
                                }
                            }
                    }
                    .themed().presentationBackground(Theme.page)
                }
            }
            PrivacyPolicyLink()
            DeleteAccountLink()
        }
    }

    /// 켤 때는 지금 문구를 먼저 보여준다
    private func showDoc() async {
        saving = true
        do { doc = try await consent.docs().first { $0.item == "ai" } } catch { self.error = UserText.load }
        saving = false
    }

    private func set(_ agree: Bool, _ version: Int) async {
        saving = true
        error = await consent.setAi(agree, version: version)
        saving = false
    }
}
