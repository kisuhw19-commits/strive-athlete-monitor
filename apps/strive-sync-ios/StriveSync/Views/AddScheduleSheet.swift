// AddScheduleSheet.swift — 선수가 자기 일정 추가 모달.
// kind 선택 + 날짜/시간 + 제목/장소/메모 → submit_my_schedule

import SwiftUI

struct AddScheduleSheet: View {
    let defaultDate: Date
    var onSaved: () -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var kind: ScheduleKind = .training
    @State private var date: Date
    @State private var withTime: Bool = false
    @State private var startTime: Date = Date()
    @State private var title: String = ""
    @State private var opponent: String = ""
    @State private var location: String = ""
    @State private var durationText: String = ""
    @State private var note: String = ""

    private enum Field { case duration, title, location, note }
    @FocusState private var focused: Field?
    private var fields: [Field] { (kind == .rest ? [] : [.duration]) + [.title, .location, .note] }

    @State private var isSubmitting = false
    @State private var errorMsg: String?

    init(defaultDate: Date, onSaved: @escaping () -> Void) {
        self.defaultDate = defaultDate
        self.onSaved = onSaved
        _date = State(initialValue: defaultDate)
    }

    var body: some View {
        NavigationStack {
            ThemedForm {
                Section("종류") {
                    Picker("", selection: $kind) {
                        ForEach(ScheduleKind.allCases) { k in
                            Label(k.label, systemImage: k.icon).tag(k)
                        }
                    }
                    .pickerStyle(.segmented)
                }

                Section("날짜 · 시간") {
                    DatePicker("날짜", selection: $date, displayedComponents: .date)
                    Toggle("시간 지정", isOn: $withTime)
                    if withTime {
                        DatePicker("시작 시간", selection: $startTime, displayedComponents: .hourAndMinute)
                    }
                    if kind != .rest {
                        HStack {
                            Text("소요 시간 (분)")
                            Spacer()
                            TextField("예: 90", text: $durationText, prompt: hintText("예: 90"))
                                .keyboardType(.numberPad)
                                .multilineTextAlignment(.trailing)
                                .frame(width: 100)
                                .focused($focused, equals: .duration)
                        }
                        .id(Field.duration)
                    }
                }

                Section(kind == .match ? "경기 정보" : "제목 / 장소") {
                    if kind == .match {
                        TextField("상대팀", text: $opponent, prompt: hintText("상대팀")).typing($focused, .title)
                    } else {
                        TextField("제목 (예: 웨이트, 러닝)", text: $title, prompt: hintText("제목 (예: 웨이트, 러닝)")).typing($focused, .title)
                    }
                    TextField("장소 (선택)", text: $location, prompt: hintText("장소 (선택)")).typing($focused, .location)
                }

                Section("메모 (선택)") {
                    TextField("", text: $note, axis: .vertical).lineLimit(2...5).typing($focused, .note)
                }

                if let errorMsg {
                    Section { Text(errorMsg).font(.caption).foregroundStyle(Theme.danger) }
                }
            }
            .keyboardBar($focused, fields)
            .navigationTitle("일정 추가")
            .themedBar()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("취소") { dismiss() }.buttonStyle(BarButtonStyle()) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isSubmitting ? "저장 중…" : "저장") { Task { await save() } }
                        .disabled(isSubmitting || (kind == .match && opponent.isEmpty) || (kind != .match && kind != .rest && title.isEmpty))
                        .buttonStyle(BarButtonStyle(strong: true))
                }
            }
        }
    }

    private func save() async {
        isSubmitting = true; errorMsg = nil
        defer { isSubmitting = false }
        var input = ScheduleInput(date: date, kind: kind)
        input.title    = title.isEmpty ? nil : title
        input.startTime = withTime ? startTime : nil
        input.durationMin = Int(durationText)
        input.location = location.isEmpty ? nil : location
        input.opponent = opponent.isEmpty ? nil : opponent
        input.note     = note.isEmpty ? nil : note
        do {
            _ = try await ScheduleService.shared.submit(input)
            onSaved()
            dismiss()
        } catch {
            errorMsg = "❌ \(UserText.failure(error, UserText.save))"
        }
    }
}
