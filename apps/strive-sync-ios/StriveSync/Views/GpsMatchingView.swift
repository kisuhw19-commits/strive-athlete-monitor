// GpsMatchingView.swift — 선수 매칭 + 업로드 (GPS5 + GPS7 통합).
// 1. 팀 로스터 fetch
// 2. CSV 선수 이름 → roster player_id 자동 매칭 (한글/영문 substring)
// 3. 수동 조정 (Picker)
// 4. 매핑 확정 → submit_gps_session 순차 호출
// 5. 진행률 + 결과 요약

import SwiftUI

struct GpsMatchingView: View {
    let sessions: [GpsPlayerSession]
    let teamId: String
    let sessionDate: Date
    let sessionType: String
    let note: String?
    let onComplete: () -> Void

    @Environment(\.dismiss) var dismiss

    @State private var roster: [RosterPlayer] = []
    @State private var isLoadingRoster = true
    @State private var errorMessage: String?

    /// CSV session.id → matched player_id (nil = skip)
    @State private var mapping: [UUID: String?] = [:]

    // Upload state
    @State private var isUploading = false
    @State private var uploadCur = 0
    @State private var uploadTotal = 0
    @State private var uploadResults: [UUID: UploadResult] = [:]
    @State private var showResult = false
    @State private var resultSummary = ""

    enum UploadResult {
        case success
        case skipped
        case failed(String)
    }

    var body: some View {
        NavigationStack {
            Group {
                if isLoadingRoster {
                    ProgressView("로스터 불러오는 중…")
                } else if let err = errorMessage {
                    VStack(spacing: 10) {
                        Text("오류").font(.headline)
                        Text(err).font(.caption).foregroundStyle(Theme.muted)
                        Button("닫기") { dismiss() }
                    }
                    .padding()
                } else if showResult {
                    resultView
                } else {
                    matchingList
                }
            }
            .navigationTitle(showResult ? "업로드 완료" : "선수 매칭")
            .themedBar()
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("취소") { dismiss() }.buttonStyle(BarButtonStyle())
                }
                if !showResult && !isLoadingRoster && !isUploading {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("업로드") {
                            Task { await uploadAll() }
                        }
                        .buttonStyle(BarButtonStyle(strong: true))
                        .fontWeight(.bold)
                        .disabled(matchedCount == 0)
                    }
                }
            }
            .task { await loadRoster() }
        }
    }

    // MARK: - 로스터 로드 + 자동 매칭

    private func loadRoster() async {
        isLoadingRoster = true
        errorMessage = nil
        defer { isLoadingRoster = false }
        do {
            let r = try await TeamRosterService.shared.fetchRoster(teamId: teamId)
            roster = r
            autoMatch()
        } catch {
            errorMessage = UserText.failure(error, UserText.load)
        }
    }

    private func autoMatch() {
        let cache = MappingCache.shared.load()
        let rosterIds = Set(roster.map { $0.id })
        for s in sessions {
            // 1순위: 캐시에서 복원 (단, 그 player_id 가 아직 로스터에 있는 경우만)
            if let cached = cache[s.rawName], rosterIds.contains(cached) {
                mapping[s.id] = cached
                continue
            }
            // 2순위: 자동 매칭 로직
            mapping[s.id] = findMatch(for: s)
        }
    }

    /// 매칭 우선순위:
    /// 1. display_name 완전 일치 (공백 무시)
    /// 2. display_name substring (CSV 이름이 roster 에 포함)
    /// 3. player_id substring (roster 끝부분 ↔ CSV 영문)
    private func findMatch(for s: GpsPlayerSession) -> String? {
        let candidates = roster
        // 1. exact (공백 제거)
        if let p = candidates.first(where: {
            ($0.display_name ?? "").replacingOccurrences(of: " ", with: "") == s.noSpaceName
        }) { return p.id }
        // 2. display_name contains
        if let p = candidates.first(where: {
            guard let dn = $0.display_name?.replacingOccurrences(of: " ", with: "") else { return false }
            return dn.contains(s.noSpaceName) || s.noSpaceName.contains(dn)
        }) { return p.id }
        // 3. player_id suffix match
        let lower = s.noSpaceName.lowercased()
        if let p = candidates.first(where: {
            $0.id.lowercased().contains(lower)
        }) { return p.id }
        return nil
    }

    private var matchedCount: Int {
        mapping.values.compactMap { $0 }.count
    }

    // MARK: - 매칭 리스트

    @ViewBuilder
    private var matchingList: some View {
        ThemedList {
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Image(systemName: "info.circle").foregroundStyle(Theme.info)
                        Text("매칭: \(matchedCount)/\(sessions.count)")
                        Spacer()
                        Text("Skip: \(sessions.count - matchedCount)")
                            .foregroundStyle(Theme.muted)
                    }
                    let cacheHits = cachedMatchCount
                    if cacheHits > 0 {
                        HStack(spacing: 4) {
                            Image(systemName: "bookmark.fill").font(.caption).foregroundStyle(Theme.info)
                            Text("\(cacheHits)명 이전 매핑에서 자동 복원")
                                .font(.caption).foregroundStyle(Theme.info)
                        }
                    }
                }
                .font(.subheadline)
            }
            Section("CSV 선수") {
                ForEach(sessions) { s in
                    matchingRow(for: s)
                }
            }
        }
    }

    /// 캐시에서 자동 복원된 선수 수
    private var cachedMatchCount: Int {
        let cache = MappingCache.shared.load()
        return sessions.filter { s in
            if let cached = cache[s.rawName], cached == (mapping[s.id] ?? nil) {
                return true
            }
            return false
        }.count
    }

    @ViewBuilder
    private func matchingRow(for s: GpsPlayerSession) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(s.rawName).fontWeight(.semibold)
                    HStack(spacing: 6) {
                        if let dur = s.durationMin {
                            Text("\(Int(dur))분")
                        }
                        if let dist = s.totalDistanceM {
                            Text(String(format: "%.0fm", dist))
                        }
                    }
                    .font(.caption).foregroundStyle(Theme.muted)
                }
                Spacer()
                if mapping[s.id] ?? nil != nil {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.good)
                } else {
                    Image(systemName: "questionmark.circle").foregroundStyle(Theme.warn)
                }
            }

            Picker("선수", selection: Binding(
                get: { mapping[s.id] ?? nil },
                set: { mapping[s.id] = $0 }
            )) {
                Text("⨯ 건너뛰기").tag(Optional<String>.none)
                ForEach(roster) { p in
                    Text("\(p.display_name ?? p.id) (\(p.id))").tag(Optional(p.id))
                }
            }
            .pickerStyle(.menu)
        }
        .padding(.vertical, 4)
    }

    // MARK: - 업로드

    private func uploadAll() async {
        isUploading = true
        let items = sessions.compactMap { s -> (UUID, String, GpsPlayerSession)? in
            guard let pid = mapping[s.id] ?? nil else { return nil }
            return (s.id, pid, s)
        }
        uploadTotal = items.count
        uploadCur = 0
        uploadResults.removeAll()

        var successCount = 0
        var failCount = 0
        var cachePairs: [(csvName: String, playerId: String)] = []

        for (sid, pid, s) in items {
            let gps = s.gpsPayload(sessionType: sessionType, note: nil)
            do {
                let r = try await TeamRosterService.shared.submitGpsSession(
                    playerId: pid,
                    date: sessionDate,
                    sessionType: sessionType,
                    gps: gps,
                    note: note
                )
                if r.ok {
                    uploadResults[sid] = .success
                    successCount += 1
                    cachePairs.append((s.rawName, pid))
                } else {
                    uploadResults[sid] = .failed(UserText.clean(r.error, "저장하지 못했어요"))
                    failCount += 1
                }
            } catch {
                uploadResults[sid] = .failed(UserText.failure(error, UserText.save))
                failCount += 1
            }
            uploadCur += 1
        }
        // 성공한 매핑을 캐시에 저장 → 다음 업로드부터 자동 복원
        if !cachePairs.isEmpty {
            MappingCache.shared.setMany(cachePairs)
            await TeamRosterService.shared.notifyUploaded(teamId: teamId, date: sessionDate, playerIds: cachePairs.map(\.playerId))
        }
        isUploading = false
        resultSummary = "성공 \(successCount)명 · 실패 \(failCount)명 · Skip \(sessions.count - items.count)명"
        showResult = true
    }

    // MARK: - 결과 뷰

    @ViewBuilder
    private var resultView: some View {
        let succeeded = sessions.filter {
            if case .success = uploadResults[$0.id] ?? .skipped { return true }
            return false
        }
        let failed = sessions.filter {
            if case .failed = uploadResults[$0.id] ?? .skipped { return true }
            return false
        }
        let stats = Stats(sessions: succeeded)

        return ThemedList {
            Section {
                VStack(spacing: 10) {
                    Image(systemName: failed.isEmpty ? "checkmark.seal.fill" : "exclamationmark.triangle")
                        .font(.system(size: 50))
                        .foregroundStyle(failed.isEmpty ? Theme.good : Theme.warn)
                    Text(resultSummary).font(.headline)
                    Text(dateLabel()).font(.caption).foregroundStyle(Theme.muted)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 16)
            }

            if succeeded.count >= 2 {
                Section("팀 평균") {
                    statLine("총 거리", stats.avgDistance.map { String(format: "%.0f m", $0) })
                    statLine("HSR 거리", stats.avgHSR.map { String(format: "%.0f m", $0) })
                    statLine("스프린트 거리", stats.avgSprint.map { String(format: "%.0f m", $0) })
                    statLine("평균 최대속도", stats.avgMaxVel.map { String(format: "%.1f km/h", $0) })
                    statLine("Player Load", stats.avgPlayerLoad.map { String(format: "%.0f AU", $0) })
                }

                let topDistance = succeeded.sorted { ($0.totalDistanceM ?? 0) > ($1.totalDistanceM ?? 0) }.prefix(3)
                Section("🏃 총 거리 TOP 3") {
                    ForEach(Array(topDistance), id: \.id) { s in
                        rankingRow(
                            name: playerDisplayName(s),
                            value: s.totalDistanceM.map { String(format: "%.0f m", $0) }
                        )
                    }
                }

                let topSprint = succeeded.sorted { ($0.sprintDistanceM ?? 0) > ($1.sprintDistanceM ?? 0) }.prefix(3)
                if (topSprint.first?.sprintDistanceM ?? 0) > 0 {
                    Section("⚡ 스프린트 TOP 3") {
                        ForEach(Array(topSprint), id: \.id) { s in
                            rankingRow(
                                name: playerDisplayName(s),
                                value: s.sprintDistanceM.map { String(format: "%.0f m", $0) }
                            )
                        }
                    }
                }

                let topMaxVel = succeeded.sorted { ($0.maxVelocityKmh ?? 0) > ($1.maxVelocityKmh ?? 0) }.prefix(3)
                if (topMaxVel.first?.maxVelocityKmh ?? 0) > 0 {
                    Section("🚀 최대 속도 TOP 3") {
                        ForEach(Array(topMaxVel), id: \.id) { s in
                            rankingRow(
                                name: playerDisplayName(s),
                                value: s.maxVelocityKmh.map { String(format: "%.1f km/h", $0) }
                            )
                        }
                    }
                }
            }

            if !failed.isEmpty {
                Section("실패 \(failed.count)명") {
                    ForEach(failed) { s in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(s.rawName).fontWeight(.semibold)
                            if case .failed(let msg) = uploadResults[s.id] ?? .skipped {
                                Text(msg).font(.caption).foregroundStyle(Theme.danger)
                            }
                        }
                    }
                }
            }

            Section {
                Button("완료") { onComplete() }
                    .fontWeight(.bold)
                    .frame(maxWidth: .infinity)
            }
        }
    }

    // MARK: - 결과 뷰 헬퍼

    @ViewBuilder
    private func statLine(_ label: String, _ value: String?) -> some View {
        HStack {
            Text(label).foregroundStyle(Theme.muted)
            Spacer()
            Text(value ?? "—").fontWeight(.semibold)
        }
        .font(.subheadline)
    }

    @ViewBuilder
    private func rankingRow(name: String, value: String?) -> some View {
        HStack {
            Text(name).fontWeight(.semibold)
            Spacer()
            Text(value ?? "—").foregroundStyle(Theme.muted)
        }
        .font(.subheadline)
    }

    private func playerDisplayName(_ s: GpsPlayerSession) -> String {
        guard let pid = mapping[s.id] ?? nil else { return s.rawName }
        if let p = roster.first(where: { $0.id == pid }) {
            return p.display_name ?? p.id
        }
        return s.rawName
    }

    private func dateLabel() -> String {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd · EEE"
        f.locale = Locale(identifier: "ko_KR")
        return f.string(from: sessionDate) + " · " + sessionTypeLabel()
    }

    private func sessionTypeLabel() -> String {
        switch sessionType {
        case "training": return "훈련"
        case "match": return "경기"
        case "return_training": return "복귀훈련"
        default: return "기타"
        }
    }
}

// MARK: - 통계 계산

private struct Stats {
    let avgDistance: Double?
    let avgHSR: Double?
    let avgSprint: Double?
    let avgMaxVel: Double?
    let avgPlayerLoad: Double?

    init(sessions: [GpsPlayerSession]) {
        avgDistance = Stats.average(sessions.compactMap { $0.totalDistanceM })
        avgHSR = Stats.average(sessions.compactMap { $0.hsrDistanceM })
        avgSprint = Stats.average(sessions.compactMap { $0.sprintDistanceM })
        avgMaxVel = Stats.average(sessions.compactMap { $0.maxVelocityKmh })
        avgPlayerLoad = Stats.average(sessions.compactMap { $0.playerLoad })
    }

    private static func average(_ xs: [Double]) -> Double? {
        guard !xs.isEmpty else { return nil }
        return xs.reduce(0, +) / Double(xs.count)
    }
}
