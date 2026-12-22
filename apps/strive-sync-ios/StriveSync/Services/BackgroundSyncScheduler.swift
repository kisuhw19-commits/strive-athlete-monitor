// BackgroundSyncScheduler.swift — iOS BGAppRefreshTask 기반 매일 자동 동기화.

import BackgroundTasks
import Foundation

enum BackgroundSyncScheduler {
    /// StriveSyncApp.init() 에서 호출. launch 전 등록 필수.
    static func register() {
        BGTaskScheduler.shared.register(
            forTaskWithIdentifier: Config.backgroundTaskIdentifier,
            using: nil
        ) { task in
            handle(task: task as! BGAppRefreshTask)
        }
    }

    /// 다음 동기화 예약.
    static func scheduleNext() {
        let request = BGAppRefreshTaskRequest(identifier: Config.backgroundTaskIdentifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 8 * 3600)
        do {
            try BGTaskScheduler.shared.submit(request)
        } catch {
            print("[bg] schedule failed: \(error)")
        }
    }

    private static func handle(task: BGAppRefreshTask) {
        scheduleNext()

        let op = Task {
            do {
                _ = try await SyncService.shared.syncNow(background: true)
                task.setTaskCompleted(success: true)
            } catch {
                print("[bg] sync failed: \(error)")
                task.setTaskCompleted(success: false)
            }
        }

        task.expirationHandler = {
            op.cancel()
        }
    }
}
