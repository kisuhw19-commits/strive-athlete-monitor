// HealthKitService.swift — Apple Watch / Apple Health 데이터 읽기.
// 지원 지표: HRV SDNN (ms) · 안정시 심박수 (bpm) · 수면 시간 (h).

import Foundation
import HealthKit

final class HealthKitService {
    static let shared = HealthKitService()
    private let store = HKHealthStore()

    var isAvailable: Bool {
        HKHealthStore.isHealthDataAvailable()
    }

    // MARK: - Authorization

    func requestAuthorization() async throws {
        guard isAvailable else {
            throw NSError(
                domain: "HealthKit", code: -1,
                userInfo: [NSLocalizedDescriptionKey: "이 기기는 HealthKit 을 지원하지 않습니다."]
            )
        }
        let readTypes = Set(sampleTypes())
        try await store.requestAuthorization(toShare: [], read: readTypes)
    }

    private func sampleTypes() -> [HKObjectType] {
        var types: [HKObjectType] = []
        if let t = HKQuantityType.quantityType(forIdentifier: .heartRateVariabilitySDNN) { types.append(t) }
        if let t = HKQuantityType.quantityType(forIdentifier: .restingHeartRate) { types.append(t) }
        if let t = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) { types.append(t) }
        return types
    }

    // MARK: - Reading

    struct Reading {
        let hrvMs: Double?
        let rhrBpm: Double?
        let sleepHours: Double?
        let recordedAt: Date
    }

    func latestReading() async -> Reading {
        async let hrv = latestQuantity(
            .heartRateVariabilitySDNN,
            unit: HKUnit.secondUnit(with: .milli)
        )
        async let rhr = latestQuantity(
            .restingHeartRate,
            unit: HKUnit.count().unitDivided(by: .minute())
        )
        async let sleep = latestSleepHours()
        let (h, r, s) = await (hrv, rhr, sleep)
        return Reading(hrvMs: h, rhrBpm: r, sleepHours: s, recordedAt: Date())
    }

    private func latestQuantity(_ id: HKQuantityTypeIdentifier, unit: HKUnit) async -> Double? {
        guard let type = HKQuantityType.quantityType(forIdentifier: id) else { return nil }
        return await withCheckedContinuation { cont in
            let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: false)
            let query = HKSampleQuery(
                sampleType: type, predicate: nil, limit: 1, sortDescriptors: [sort]
            ) { _, samples, _ in
                guard let s = samples?.first as? HKQuantitySample else {
                    cont.resume(returning: nil); return
                }
                cont.resume(returning: s.quantity.doubleValue(for: unit))
            }
            store.execute(query)
        }
    }

    private func latestSleepHours() async -> Double? {
        guard let type = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) else { return nil }
        return await withCheckedContinuation { cont in
            // 지난 24시간 수면 샘플 전부 가져와서 "실제 수면" 상태만 합산
            let since = Calendar.current.date(byAdding: .hour, value: -24, to: Date())!
            let pred = HKQuery.predicateForSamples(
                withStart: since, end: Date(), options: .strictStartDate
            )
            let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: false)
            let query = HKSampleQuery(
                sampleType: type, predicate: pred, limit: 200, sortDescriptors: [sort]
            ) { _, samples, _ in
                guard let samples = samples as? [HKCategorySample] else {
                    cont.resume(returning: nil); return
                }
                let asleepValues: Set<Int> = [
                    HKCategoryValueSleepAnalysis.asleepCore.rawValue,
                    HKCategoryValueSleepAnalysis.asleepDeep.rawValue,
                    HKCategoryValueSleepAnalysis.asleepREM.rawValue,
                    HKCategoryValueSleepAnalysis.asleepUnspecified.rawValue
                ]
                let totalSeconds = samples
                    .filter { asleepValues.contains($0.value) }
                    .reduce(0.0) { $0 + $1.endDate.timeIntervalSince($1.startDate) }
                let hours = totalSeconds / 3600.0
                cont.resume(returning: hours > 0 ? hours : nil)
            }
            store.execute(query)
        }
    }

    // MARK: - Backfill (과거 N일)

    struct DayReading {
        let dateIso: String     // Seoul 기준 YYYY-MM-DD
        let dayStart: Date      // 해당 날짜 00:00 local
        let hrvMs: Double?
        let rhrBpm: Double?
        let sleepHours: Double?
    }

    /// 지난 `days` 일 (오늘 제외) 날짜별 HRV / RHR / Sleep.
    /// - HRV, RHR: 그 날 하루(local) 샘플들의 평균.
    /// - Sleep: 그 날 아침 기상 전까지의 asleep 상태 합.
    func readingsForDaysBack(_ days: Int) async -> [DayReading] {
        guard isAvailable, days > 0 else { return [] }
        let cal = seoulCalendar()
        let today = cal.startOfDay(for: Date())

        var results: [DayReading] = []
        for offset in 1...days {
            guard let dayStart = cal.date(byAdding: .day, value: -offset, to: today) else { continue }
            guard let nextDay = cal.date(byAdding: .day, value: 1, to: dayStart) else { continue }

            async let hrv = averageQuantity(
                .heartRateVariabilitySDNN,
                unit: HKUnit.secondUnit(with: .milli),
                from: dayStart, to: nextDay
            )
            async let rhr = averageQuantity(
                .restingHeartRate,
                unit: HKUnit.count().unitDivided(by: .minute()),
                from: dayStart, to: nextDay
            )
            async let sleep = sleepHoursForNight(endingOn: dayStart, calendar: cal)

            let (h, r, s) = await (hrv, rhr, sleep)
            results.append(DayReading(
                dateIso: isoDate(dayStart),
                dayStart: dayStart,
                hrvMs: h, rhrBpm: r, sleepHours: s
            ))
        }
        // 오름차순 정렬 (옛날 → 오늘-1)
        return results.sorted { $0.dayStart < $1.dayStart }
    }

    private func averageQuantity(
        _ id: HKQuantityTypeIdentifier, unit: HKUnit,
        from start: Date, to end: Date
    ) async -> Double? {
        guard let type = HKQuantityType.quantityType(forIdentifier: id) else { return nil }
        return await withCheckedContinuation { cont in
            let pred = HKQuery.predicateForSamples(
                withStart: start, end: end, options: .strictStartDate
            )
            let query = HKSampleQuery(
                sampleType: type, predicate: pred, limit: 500, sortDescriptors: nil
            ) { _, samples, _ in
                guard let samples = samples as? [HKQuantitySample], !samples.isEmpty else {
                    cont.resume(returning: nil); return
                }
                let values = samples.map { $0.quantity.doubleValue(for: unit) }
                let avg = values.reduce(0.0, +) / Double(values.count)
                cont.resume(returning: avg)
            }
            store.execute(query)
        }
    }

    /// 전날 저녁 ~ 당일 정오 사이의 asleep 샘플 합.
    private func sleepHoursForNight(endingOn dayStart: Date, calendar: Calendar) async -> Double? {
        guard let type = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) else { return nil }
        guard let windowStart = calendar.date(byAdding: .hour, value: -12, to: dayStart) else { return nil }
        guard let windowEnd = calendar.date(byAdding: .hour, value: 12, to: dayStart) else { return nil }
        return await withCheckedContinuation { cont in
            let pred = HKQuery.predicateForSamples(
                withStart: windowStart, end: windowEnd, options: .strictStartDate
            )
            let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)
            let query = HKSampleQuery(
                sampleType: type, predicate: pred, limit: 400, sortDescriptors: [sort]
            ) { _, samples, _ in
                guard let samples = samples as? [HKCategorySample] else {
                    cont.resume(returning: nil); return
                }
                let asleepValues: Set<Int> = [
                    HKCategoryValueSleepAnalysis.asleepCore.rawValue,
                    HKCategoryValueSleepAnalysis.asleepDeep.rawValue,
                    HKCategoryValueSleepAnalysis.asleepREM.rawValue,
                    HKCategoryValueSleepAnalysis.asleepUnspecified.rawValue
                ]
                let totalSeconds = samples
                    .filter { asleepValues.contains($0.value) }
                    .reduce(0.0) { $0 + $1.endDate.timeIntervalSince($1.startDate) }
                let hours = totalSeconds / 3600.0
                cont.resume(returning: hours > 0 ? hours : nil)
            }
            store.execute(query)
        }
    }

    private func seoulCalendar() -> Calendar {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Asia/Seoul") ?? .current
        return cal
    }

    private func isoDate(_ d: Date) -> String {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = TimeZone(identifier: "Asia/Seoul") ?? .current
        return f.string(from: d)
    }
}
