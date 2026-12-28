// GpsUploadView.swift — 코치 GPS CSV 업로드 메인 화면.
// 1. 세션 날짜/유형/메모 입력
// 2. CSV 파일 선택 (UIDocumentPicker)
// 3. 파싱 결과 미리보기
// 4. 선수 매칭 모달 → 업로드

import SwiftUI
import UniformTypeIdentifiers

struct GpsUploadView: View {
    @EnvironmentObject var roleService: RoleService

    @State private var sessionDate = Date()
    @State private var sessionType: SessionType = .training
    @State private var note = ""
    private enum Field { case note }
    @FocusState private var focused: Field?

    @State private var showFilePicker = false
    @State private var parseResult: GpsParseResult?
    @State private var parseError: String?
    @State private var showMatching = false

    enum SessionType: String, CaseIterable, Identifiable {
        case training = "training"
        case match = "match"
        case returnTraining = "return_training"
        case other = "other"

        var id: String { rawValue }
        var label: String {
            switch self {
            case .training: return "훈련"
            case .match: return "경기"
            case .returnTraining: return "복귀훈련"
            case .other: return "기타"
            }
        }
    }

    var body: some View {
        NavigationStack {
            ThemedForm {
                Section("세션 정보") {
                    DatePicker("날짜", selection: $sessionDate, displayedComponents: .date)
                    Picker("유형", selection: $sessionType) {
                        ForEach(SessionType.allCases) { t in
                            Text(t.label).tag(t)
                        }
                    }
                    TextField("메모 (선택)", text: $note, prompt: hintText("메모 (선택)"), axis: .vertical)
                        .lineLimit(2...4)
                        .typing($focused, .note)
                }

                Section("CSV 파일") {
                    Button {
                        showFilePicker = true
                    } label: {
                        Label(
                            parseResult == nil ? "📂 CSV 파일 선택" : "📂 다른 파일 선택",
                            systemImage: "doc.badge.plus"
                        )
                    }

                    if let result = parseResult {
                        parseResultCard(result)
                    }
                    if let err = parseError {
                        Text(err)
                            .font(.caption)
                            .foregroundStyle(Theme.danger)
                    }
                }

                if let result = parseResult, !result.sessions.isEmpty {
                    Section {
                        Button {
                            showMatching = true
                        } label: {
                            HStack {
                                Image(systemName: "person.2.badge.key")
                                Text("다음 → 선수 매칭 (\(result.sessions.count)명)")
                                Spacer()
                                Image(systemName: "chevron.right")
                            }
                        }
                    }
                }
            }
            .keyboardBar($focused, [.note])
            .themedHeader("GPS 업로드")
            .fileImporter(
                isPresented: $showFilePicker,
                allowedContentTypes: [.commaSeparatedText, UTType(filenameExtension: "csv") ?? .plainText],
                allowsMultipleSelection: false
            ) { result in
                handleFileSelection(result)
            }
            .sheet(isPresented: $showMatching) {
                if let result = parseResult, let teamId = roleService.teamId {
                    GpsMatchingView(
                        sessions: result.sessions,
                        teamId: teamId,
                        sessionDate: sessionDate,
                        sessionType: sessionType.rawValue,
                        note: note.isEmpty ? nil : note,
                        onComplete: {
                            showMatching = false
                            // 업로드 완료 후 초기화
                            parseResult = nil
                            parseError = nil
                            note = ""
                        }
                    )
                    .themed()
                }
            }
        }
    }

    // MARK: - 파일 처리

    private func handleFileSelection(_ result: Result<[URL], Error>) {
        parseError = nil
        parseResult = nil
        switch result {
        case .success(let urls):
            guard let url = urls.first else { return }
            // 보안 scope 접근
            let shouldStopAccess = url.startAccessingSecurityScopedResource()
            defer { if shouldStopAccess { url.stopAccessingSecurityScopedResource() } }
            do {
                let r = try GpsCsvParser.parse(fileURL: url)
                parseResult = r
            } catch {
                parseError = "파일을 읽지 못했어요. \(UserText.failure(error, "CSV 파일이 맞는지 확인해 주세요."))"
            }
        case .failure(let error):
            parseError = "파일을 열지 못했어요. 다시 선택해 주세요."
        }
    }

    // MARK: - 결과 카드

    @ViewBuilder
    private func parseResultCard(_ result: GpsParseResult) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.good)
                Text("파싱 완료").fontWeight(.semibold)
                Spacer()
                Text(result.vendor.rawValue)
                    .font(.caption).foregroundStyle(Theme.muted)
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(Theme.input)
                    .cornerRadius(6)
            }
            Divider()
            HStack(spacing: 20) {
                statItem(label: "선수", value: "\(result.sessions.count)명")
                statItem(label: "지표", value: "\(result.columnsFound.count - 1)개")
                if result.skippedRows > 0 {
                    statItem(label: "제외", value: "\(result.skippedRows)행")
                }
            }
            Divider()
            // 상위 5명 미리보기
            Text("상위 5명 (총 거리순)")
                .font(.caption).foregroundStyle(Theme.muted)
            let top5 = result.sessions
                .sorted { ($0.totalDistanceM ?? 0) > ($1.totalDistanceM ?? 0) }
                .prefix(5)
            ForEach(Array(top5), id: \.id) { s in
                HStack {
                    Text(s.rawName).lineLimit(1)
                    Spacer()
                    if let dur = s.durationMin {
                        Text("\(Int(dur))분").font(.caption).foregroundStyle(Theme.muted)
                    }
                    if let dist = s.totalDistanceM {
                        Text(String(format: "%.0fm", dist))
                            .font(.caption).fontWeight(.semibold)
                    }
                }
                .font(.subheadline)
            }
        }
        .padding(.vertical, 6)
    }

    @ViewBuilder
    private func statItem(label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(Theme.muted)
            Text(value).fontWeight(.semibold)
        }
    }
}
