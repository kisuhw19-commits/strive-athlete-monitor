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
                userInfo: [NSLocalizedDescriptionKey: "이 기기에서는 건강 앱을 쓸 수 없습니다."]
            )
        }
        let readTypes = Set(sampleTypes())
        try await store.requestAuthorization(toShare: [], read: readTypes)
    }

    /// 건강 데이터 권한을 아직 물어본 적이 없는지. (허용·거절 여부는 iOS 가 알려주지 않는다)
    func needsAuthorizationRequest() async -> Bool {
        guard isAvailable else { return false }
        let status = try? await store.statusForAuthorizationRequest(toShare: [], read: Set(sampleTypes()))
        return status == .shouldRequest
    }

    /// 지난 7일 안에 읽을 수 있는 수면이 있는지. 허용을 껐는지 기록이 없는지는 iOS 가 구분해 주지 않는다
    func hasRecentSleep() async throws -> Bool {
        let now = Date()
        return try await !asleepIntervals(from: now.addingTimeInterval(-7 * 86_400), to: now).isEmpty
    }

    private func sampleTypes() -> [HKObjectType] {
        var types: [HKObjectType] = []
        if let t = HKQuantityType.quantityType(forIdentifier: .heartRateVariabilitySDNN) { types.append(t) }
        if let t = HKQuantityType.quantityType(forIdentifier: .restingHeartRate) { types.append(t) }
        if let t = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) { types.append(t) }
        return types
    }

    // MARK: - Reading
    // 기준 (오늘·과거 공통)
    //   수면   : 그날 끝난 가장 긴 수면 1개(3시간 이상). 겹친 기록은 한 번만 센다. 낮잠은 제외.
    //   HRV    : 그 수면 중에 잰 값의 평균. 없으면 nil — 다른 시간대 값으로 채우지 않는다.
    //   안정심박: 그날 기록의 평균. 지난 날짜 값을 가져오지 않는다.

    struct Reading {
        let hrvMs: Double?
        let hrvSamples: Int
        let rhrBpm: Double?
        let sleepHours: Double?
        let sleepEnd: Date?
        let recordedAt: Date
    }

    func latestReading() async throws -> Reading {
        let cal = seoulCalendar()
        let now = Date()
        let r = try await dayReading(cal.startOfDay(for: now), calendar: cal)
        return Reading(
            hrvMs: r.hrvMs, hrvSamples: r.hrvSamples, rhrBpm: r.rhrBpm,
            sleepHours: r.sleepHours, sleepEnd: r.sleepEnd, recordedAt: now
        )
    }

    // MARK: - Backfill (과거 N일)

    struct DayReading {
        let dateIso: String     // Seoul 기준 YYYY-MM-DD
        let dayStart: Date      // 해당 날짜 00:00 (Seoul)
        let hrvMs: Double?
        let hrvSamples: Int
        let rhrBpm: Double?
        let sleepHours: Double?
        let sleepEnd: Date?
    }

    /// 지난 `days` 일 (오늘 제외) 날짜별 HRV / RHR / Sleep. 오늘과 같은 기준.
    func readingsForDaysBack(_ days: Int) async throws -> [DayReading] {
        guard isAvailable, days > 0 else { return [] }
        let cal = seoulCalendar()
        let today = cal.startOfDay(for: Date())
        var results: [DayReading] = []
        for offset in stride(from: days, through: 1, by: -1) {
            guard let dayStart = cal.date(byAdding: .day, value: -offset, to: today) else { continue }
            results.append(try await dayReading(dayStart, calendar: cal))
        }
        return results
    }

    private func dayReading(_ dayStart: Date, calendar: Calendar) async throws -> DayReading {
        let nextDay = calendar.date(byAdding: .day, value: 1, to: dayStart) ?? dayStart.addingTimeInterval(86_400)
        // 자정을 넘기는 수면이 잘려 보이지 않도록 앞뒤로 넉넉히 읽고, 끝난 날짜로 고른다.
        let segments = try await asleepIntervals(
            from: dayStart.addingTimeInterval(-18 * 3600), to: nextDay.addingTimeInterval(12 * 3600)
        )
        let night = SleepNight.main(from: segments, endingIn: dayStart, nextDay)

        var hrv: [Double] = []
        if let night {
            hrv = try await quantitySamples(
                .heartRateVariabilitySDNN, unit: .secondUnit(with: .milli), from: night.start, to: night.end
            ).filter { night.contains($0.date) }.map(\.value)
        }
        let rhr = try await quantitySamples(
            .restingHeartRate, unit: HKUnit.count().unitDivided(by: .minute()), from: dayStart, to: nextDay
        ).map(\.value)

        return DayReading(
            dateIso: isoDate(dayStart), dayStart: dayStart,
            hrvMs: Self.mean(hrv), hrvSamples: hrv.count, rhrBpm: Self.mean(rhr),
            sleepHours: night?.hours, sleepEnd: night?.end
        )
    }

    private static func mean(_ v: [Double]) -> Double? {
        v.isEmpty ? nil : v.reduce(0, +) / Double(v.count)
    }

    // 조회 오류(폰 잠금 등)는 "측정 없음"과 구분해 그대로 던진다.
    private func samples(_ type: HKSampleType, from start: Date, to end: Date) async throws -> [HKSample] {
        try await withCheckedThrowingContinuation { cont in
            let pred = HKQuery.predicateForSamples(withStart: start, end: end, options: [])
            let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)
            store.execute(HKSampleQuery(
                sampleType: type, predicate: pred, limit: HKObjectQueryNoLimit, sortDescriptors: [sort]
            ) { _, samples, error in
                if let error { cont.resume(throwing: error) } else { cont.resume(returning: samples ?? []) }
            })
        }
    }

    private func quantitySamples(
        _ id: HKQuantityTypeIdentifier, unit: HKUnit, from start: Date, to end: Date
    ) async throws -> [(date: Date, value: Double)] {
        guard let type = HKQuantityType.quantityType(forIdentifier: id) else { return [] }
        return try await samples(type, from: start, to: end)
            .compactMap { $0 as? HKQuantitySample }
            .filter { $0.startDate >= start && $0.startDate < end }
            .map { (date: $0.startDate, value: $0.quantity.doubleValue(for: unit)) }
    }

    private func asleepIntervals(from start: Date, to end: Date) async throws -> [DateInterval] {
        guard let type = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) else { return [] }
        let asleep: Set<Int> = [
            HKCategoryValueSleepAnalysis.asleepCore.rawValue,
            HKCategoryValueSleepAnalysis.asleepDeep.rawValue,
            HKCategoryValueSleepAnalysis.asleepREM.rawValue,
            HKCategoryValueSleepAnalysis.asleepUnspecified.rawValue
        ]
        return try await samples(type, from: start, to: end)
            .compactMap { $0 as? HKCategorySample }
            .filter { asleep.contains($0.value) && $0.endDate > $0.startDate }
            .map { DateInterval(start: $0.startDate, end: $0.endDate) }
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

// MARK: - 밤잠 고르기 (HealthKit 없이 시험할 수 있는 순수 계산)

struct SleepNight {
    let segments: [DateInterval]   // 겹치지 않는 실제 수면 구간, 시간순

    static let minHours = 3.0                    // 이보다 짧으면 낮잠으로 본다
    static let maxGap: TimeInterval = 2 * 3600   // 이보다 오래 깨어 있으면 다른 수면으로 본다

    var start: Date { segments[0].start }
    var end: Date { segments[segments.count - 1].end }
    var hours: Double { segments.reduce(0) { $0 + $1.duration } / 3600 }
    func contains(_ d: Date) -> Bool { segments.contains { $0.start <= d && d < $0.end } }

    static func main(from raw: [DateInterval], endingIn dayStart: Date, _ nextDay: Date) -> SleepNight? {
        var merged: [DateInterval] = []
        for s in raw.sorted(by: { $0.start < $1.start }) {
            if let last = merged.last, s.start <= last.end {
                merged[merged.count - 1] = DateInterval(start: last.start, end: max(last.end, s.end))
            } else {
                merged.append(s)
            }
        }
        var nights: [[DateInterval]] = []
        for s in merged {
            if let last = nights.last?.last, s.start.timeIntervalSince(last.end) <= maxGap {
                nights[nights.count - 1].append(s)
            } else {
                nights.append([s])
            }
        }
        return nights.map { SleepNight(segments: $0) }
            .filter { $0.end >= dayStart && $0.end < nextDay && $0.hours >= minHours }
            .max { $0.hours < $1.hours }
    }

    /// 서버는 그날 처음 받은 값을 지키므로, 자는 도중의 값을 보내지 않는다.
    /// 선수가 직접 누르면 새벽 4시 이후, 자동 동기화는 추가로 깬 지 1시간이 지나야 보낸다.
    static func isFinished(end: Date, now: Date, hour: Int, background: Bool) -> Bool {
        hour >= 4 && (!background || now.timeIntervalSince(end) >= 3600)
    }
}
