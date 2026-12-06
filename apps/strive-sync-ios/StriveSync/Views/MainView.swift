// MainView.swift — 메인 화면.
// HealthKit 권한 · 최신 지표 · 수동 동기화 · 자동 동기화 토글 · 로그아웃.

import SwiftUI

struct MainView: View {
    @EnvironmentObject var auth: SupabaseAuth

    @State private var isSyncing = false
    @State private var lastResult: String?
    @State private var autoSync = UserDefaults.standard.bool(forKey: "autoSyncEnabled")
    @State private var latestHRV: Double?
    @State private var latestRHR: Double?
    @State private var latestSleep: Double?
    @State private var lastSyncDate: Date? = {
        UserDefaults.standard.object(forKey: "lastSyncDate") as? Date
    }()
    // Backfill state
    @State private var isBackfilling = false
    @State private var backfillCurrent = 0
    @State private var backfillTotal = 0
    @State private var backfillLastDate: String?
    @State private var backfillResult: String?
    @State private var showBackfillConfirm = false
    @State private var backfilledOnce = UserDefaults.standard.bool(forKey: "backfillCompleted")

    var body: some View {
        NavigationStack {
            Form {
                Section("내 정보") {
                    LabeledContent("이메일") {
                        Text(auth.session?.email ?? "—")
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }

                Section("Apple Health 최근 데이터") {
                    LabeledContent("HRV (SDNN)") {
                        Text(latestHRV.map { String(format: "%.1f ms", $0) } ?? "—")
                    }
                    LabeledContent("안정시 심박") {
                        Text(latestRHR.map { String(format: "%.0f bpm", $0) } ?? "—")
                    }
                    LabeledContent("수면 (24h)") {
                        Text(latestSleep.map { String(format: "%.1f h", $0) } ?? "—")
                    }

                    Button {
                        Task { await requestHealthAuth() }
                    } label: {
                        Label("🏥 Health 접근 허용 / 다시 읽기", systemImage: "heart.text.square")
                    }
                }

                Section("동기화") {
                    Toggle("매일 자동 동기화", isOn: $autoSync)
                        .onChange(of: autoSync) { _, newValue in
                            UserDefaults.standard.set(newValue, forKey: "autoSyncEnabled")
                            if newValue {
                                BackgroundSyncScheduler.scheduleNext()
                            }
                        }

                    Button {
                        Task { await syncNow() }
                    } label: {
                        HStack {
                            if isSyncing { ProgressView() }
                            Text(isSyncing ? "동기화 중…" : "🔄 지금 동기화")
                        }
                    }
                    .disabled(isSyncing)

                    if let d = lastSyncDate {
                        LabeledContent("마지막 동기화") {
                            Text(d, style: .relative)
                                .foregroundStyle(.secondary)
                        }
                    }

                    if let r = lastResult {
                        Text(r)
                            .font(.caption)
                            .foregroundStyle(r.hasPrefix("✓") ? .green : .red)
                    }
                }

                Section("과거 데이터 가져오기") {
                    if isBackfilling {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                ProgressView()
                                Text("가져오는 중… \(backfillCurrent) / \(backfillTotal)")
                            }
                            if let d = backfillLastDate {
                                Text("최근 처리: \(d)")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            if backfillTotal > 0 {
                                ProgressView(value: Double(backfillCurrent), total: Double(backfillTotal))
                            }
                        }
                    } else {
                        Button {
                            showBackfillConfirm = true
                        } label: {
                            Label(backfilledOnce ? "📥 지난 30일 다시 가져오기" : "📥 지난 30일 데이터 1회 가져오기", systemImage: "arrow.down.to.line.circle")
                        }
                        .disabled(isSyncing)
                        if backfilledOnce {
                            Text("한 번 완료됨. 필요 시 재실행.")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        } else {
                            Text("Apple Watch 저장된 과거 30일의 HRV·안정시 심박·수면을 Supabase 로 전송합니다.")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        if let r = backfillResult {
                            Text(r)
                                .font(.caption)
                                .foregroundStyle(r.hasPrefix("✓") ? .green : .orange)
                        }
                    }
                }
                .confirmationDialog(
                    "지난 30일 데이터를 가져올까요?",
                    isPresented: $showBackfillConfirm,
                    titleVisibility: .visible
                ) {
                    Button("가져오기 (30일)") { Task { await runBackfill(days: 30) } }
                    Button("최근 7일만") { Task { await runBackfill(days: 7) } }
                    Button("취소", role: .cancel) { }
                } message: {
                    Text("Apple Watch 에 저장된 과거 데이터를 날짜별로 Supabase 에 저장합니다. 몇 분 걸릴 수 있어요.")
                }

                Section {
                    Button("로그아웃", role: .destructive) {
                        auth.signOut()
                    }
                }

                Section("About") {
                    LabeledContent("버전") { Text("1.0 (alpha)") }
                    Text("코치가 팀에 선수로 등록해준 계정으로 로그인하세요. HealthKit 데이터는 1일 1회 서버에 전송됩니다.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("Strive Sync")
            .task {
                await refreshHealth()
                if autoSync { BackgroundSyncScheduler.scheduleNext() }
            }
        }
    }

    private func requestHealthAuth() async {
        do {
            try await HealthKitService.shared.requestAuthorization()
            await refreshHealth()
        } catch {
            lastResult = "❌ Health 권한 요청 실패: \(error.localizedDescription)"
        }
    }

    private func refreshHealth() async {
        let r = await HealthKitService.shared.latestReading()
        latestHRV = r.hrvMs
        latestRHR = r.rhrBpm
        latestSleep = r.sleepHours
    }

    private func syncNow() async {
        isSyncing = true
        defer { isSyncing = false }
        do {
            let response = try await SyncService.shared.syncNow()
            await refreshHealth()
            if response.ok {
                lastResult = "✓ 전송됨 (\(response.player_id ?? "?") · \(response.date ?? "오늘"))"
                lastSyncDate = Date()
                UserDefaults.standard.set(lastSyncDate, forKey: "lastSyncDate")
            } else {
                lastResult = "❌ \(response.error ?? "실패"): \(response.message ?? "")"
            }
        } catch {
            lastResult = "❌ \(error.localizedDescription)"
        }
    }

    private func runBackfill(days: Int) async {
        isBackfilling = true
        backfillCurrent = 0
        backfillTotal = days
        backfillLastDate = nil
        backfillResult = nil
        defer { isBackfilling = false }

        do {
            let result = try await SyncService.shared.backfill(days: days) { progress in
                backfillCurrent = progress.current
                backfillTotal = progress.total
                backfillLastDate = progress.lastDate
            }
            UserDefaults.standard.set(true, forKey: "backfillCompleted")
            backfilledOnce = true
            if result.failed == 0 {
                backfillResult = "✓ 완료 — 저장 \(result.succeeded)건, 측정 없음 \(result.noData)건"
            } else {
                let firstErr = result.errors.first ?? ""
                backfillResult = "⚠ 저장 \(result.succeeded)건 · 실패 \(result.failed)건 · 예: \(firstErr.prefix(80))"
            }
        } catch {
            backfillResult = "❌ \(error.localizedDescription)"
        }
    }
}
