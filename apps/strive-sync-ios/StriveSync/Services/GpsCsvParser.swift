// GpsCsvParser.swift — Catapult OpenField CSV 파서.
// 샘플: docs/samples/export_06-12-26.csv (12 컬럼, UTF-8, 쉼표 구분, 큰따옴표 wrap).
//
// 지원 컬럼 (대소문자 무시 + 공백 trim):
//   "Name"
//   "Total Duration"                               → duration_min
//   "Total Player Load"                            → player_load
//   "Total Distance (m)"                           → total_distance_m
//   "Meterage Per Minute"                          → distance_per_min_m
//   "Velocity Band 5 Total Distance (m)"           → hsr_distance_m (19.8~25 km/h)
//   "Velocity Band 6 Total Distance (m)"           → sprint_distance_m (>25 km/h)
//   "HSR + Sprint (Average_Session)"               → hsr_plus_sprint_m
//   "Acceleration B3 Efforts (Gen 2)"              → accel_b3_efforts
//   "Deceleration B3 Efforts (Gen 2)"              → decel_b3_efforts
//   "RHIE Total Bouts"                             → rhie_bouts
//   "Maximum Velocity (km/h)"                      → max_velocity_kmh
//
// 이름 정규화:
//   "성 이름"              → first="성", last="이름"      (원본 유지)
//   "(팀명)성 이름"        → teamTag="팀명", first/last
//   "Average" 행           → skip
//   duration = 0 행        → includeZero flag 로 제어 (기본 포함)

import Foundation

struct GpsPlayerSession: Identifiable {
    let id = UUID()
    let rawName: String          // CSV 원본 (예: "(수원)김 민준")
    let teamTag: String?         // "수원" or nil
    let normalizedName: String   // "김 민준" (teamTag 제외)
    let noSpaceName: String      // "김민준" (매칭용)

    // 지표
    let durationMin: Double?
    let playerLoad: Double?
    let totalDistanceM: Double?
    let distancePerMinM: Double?
    let hsrDistanceM: Double?
    let sprintDistanceM: Double?
    let hsrPlusSprintM: Double?
    let accelB3: Int?
    let decelB3: Int?
    let rhieBouts: Int?
    let maxVelocityKmh: Double?

    /// payload.gps 블록으로 직렬화 (Supabase 저장용)
    func gpsPayload(sessionType: String, note: String?) -> [String: Any] {
        var d: [String: Any] = [
            "source": "catapult_openfield",
            "session_type": sessionType,
        ]
        if let v = durationMin { d["duration_min"] = v }
        if let v = playerLoad { d["player_load"] = v }
        if let v = totalDistanceM { d["total_distance_m"] = v }
        if let v = distancePerMinM { d["distance_per_min_m"] = v }
        if let v = hsrDistanceM { d["hsr_distance_m"] = v }
        if let v = sprintDistanceM { d["sprint_distance_m"] = v }
        if let v = hsrPlusSprintM { d["hsr_plus_sprint_m"] = v }
        if let v = accelB3 { d["accel_b3_efforts"] = v }
        if let v = decelB3 { d["decel_b3_efforts"] = v }
        if let v = rhieBouts { d["rhie_bouts"] = v }
        if let v = maxVelocityKmh { d["max_velocity_kmh"] = v }
        if let n = note, !n.isEmpty { d["note"] = n }
        return d
    }
}

enum GpsVendor: String {
    case catapultOpenField = "Catapult OpenField"
    case unknown = "Unknown"
}

struct GpsParseResult {
    let vendor: GpsVendor
    let sessions: [GpsPlayerSession]
    let skippedRows: Int       // Average / 빈 / 파싱 실패
    let columnsFound: [String]
    let warnings: [String]
}

enum GpsParseError: LocalizedError {
    case emptyFile
    case cannotDecode
    case unknownVendor
    case headerMissingName

    var errorDescription: String? {
        switch self {
        case .emptyFile: return "CSV 가 비어있습니다."
        case .cannotDecode: return "파일을 UTF-8 로 읽을 수 없습니다."
        case .unknownVendor: return "지원하지 않는 CSV 포맷입니다 (현재는 Catapult OpenField 만 지원)."
        case .headerMissingName: return "CSV 헤더에 'Name' 컬럼이 없습니다."
        }
    }
}

final class GpsCsvParser {

    /// Catapult OpenField 영문 헤더 → 표준 키 매핑
    private static let headerMap: [String: String] = [
        "name": "name",
        "total duration": "duration_min",
        "total player load": "player_load",
        "total distance (m)": "total_distance_m",
        "meterage per minute": "distance_per_min_m",
        "velocity band 5 total distance (m)": "hsr_distance_m",
        "velocity band 6 total distance (m)": "sprint_distance_m",
        "hsr + sprint (average_session)": "hsr_plus_sprint_m",
        "acceleration b3 efforts (gen 2)": "accel_b3_efforts",
        "deceleration b3 efforts (gen 2)": "decel_b3_efforts",
        "rhie total bouts": "rhie_bouts",
        "maximum velocity (km/h)": "max_velocity_kmh",
    ]

    /// 파일 URL 에서 파싱
    static func parse(fileURL: URL, includeZeroDuration: Bool = true) throws -> GpsParseResult {
        let data = try Data(contentsOf: fileURL)
        guard let text = String(data: data, encoding: .utf8)
                  ?? String(data: data, encoding: .utf16)
                  ?? String(data: data, encoding: .isoLatin1)
        else { throw GpsParseError.cannotDecode }
        return try parse(text: text, includeZeroDuration: includeZeroDuration)
    }

    /// 문자열에서 파싱
    static func parse(text: String, includeZeroDuration: Bool = true) throws -> GpsParseResult {
        var lines = text.split(whereSeparator: { $0 == "\n" || $0 == "\r\n" || $0 == "\r" })
            .map { String($0) }
            .filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        guard let headerLine = lines.first else { throw GpsParseError.emptyFile }
        lines.removeFirst()

        let headers = splitCsvLine(headerLine).map { $0.lowercased().trimmingCharacters(in: .whitespaces) }

        // 컬럼 인덱스 매핑
        var colIndex: [String: Int] = [:]
        for (i, h) in headers.enumerated() {
            if let std = headerMap[h] {
                colIndex[std] = i
            }
        }
        guard colIndex["name"] != nil else { throw GpsParseError.headerMissingName }

        // 벤더 판단: HSR + Sprint / Player Load / Velocity Band 등 Catapult 지문 체크
        let vendor: GpsVendor = (colIndex["player_load"] != nil
            && colIndex["hsr_distance_m"] != nil
            && colIndex["sprint_distance_m"] != nil)
            ? .catapultOpenField
            : .unknown

        if vendor == .unknown {
            throw GpsParseError.unknownVendor
        }

        var sessions: [GpsPlayerSession] = []
        var skipped = 0
        var warnings: [String] = []

        for (rowIdx, line) in lines.enumerated() {
            let cells = splitCsvLine(line)
            guard cells.count >= headers.count else {
                skipped += 1
                continue
            }
            func val(_ key: String) -> String? {
                guard let i = colIndex[key], i < cells.count else { return nil }
                let v = cells[i].trimmingCharacters(in: .whitespaces)
                return v.isEmpty ? nil : v
            }
            func num(_ key: String) -> Double? {
                guard let s = val(key) else { return nil }
                return Double(s.replacingOccurrences(of: ",", with: ""))
            }
            func intv(_ key: String) -> Int? {
                guard let d = num(key) else { return nil }
                return Int(d)
            }

            guard let name = val("name") else {
                skipped += 1
                continue
            }
            // "Average" / "총합" / 요약 행 skip
            if name.lowercased() == "average" || name.lowercased() == "total" || name.lowercased() == "summary" {
                skipped += 1
                continue
            }

            let duration = num("duration_min")
            if !includeZeroDuration, (duration ?? 0) == 0 {
                skipped += 1
                continue
            }

            // 이름 분해: "(팀)성 이름" 패턴
            var teamTag: String? = nil
            var cleaned = name
            if let regex = try? NSRegularExpression(pattern: "^\\(([^)]+)\\)\\s*(.*)$"),
               let m = regex.firstMatch(in: name, range: NSRange(name.startIndex..., in: name)) {
                if let r1 = Range(m.range(at: 1), in: name), let r2 = Range(m.range(at: 2), in: name) {
                    teamTag = String(name[r1]).trimmingCharacters(in: .whitespaces)
                    cleaned = String(name[r2]).trimmingCharacters(in: .whitespaces)
                }
            }
            let noSpace = cleaned.replacingOccurrences(of: " ", with: "")

            let session = GpsPlayerSession(
                rawName: name,
                teamTag: teamTag,
                normalizedName: cleaned,
                noSpaceName: noSpace,
                durationMin: duration,
                playerLoad: num("player_load"),
                totalDistanceM: num("total_distance_m"),
                distancePerMinM: num("distance_per_min_m"),
                hsrDistanceM: num("hsr_distance_m"),
                sprintDistanceM: num("sprint_distance_m"),
                hsrPlusSprintM: num("hsr_plus_sprint_m"),
                accelB3: intv("accel_b3_efforts"),
                decelB3: intv("decel_b3_efforts"),
                rhieBouts: intv("rhie_bouts"),
                maxVelocityKmh: num("max_velocity_kmh")
            )
            sessions.append(session)
            _ = rowIdx
        }

        let foundCols = colIndex.keys.sorted()
        return GpsParseResult(
            vendor: vendor,
            sessions: sessions,
            skippedRows: skipped,
            columnsFound: foundCols,
            warnings: warnings
        )
    }

    /// 큰따옴표 안의 쉼표 보존하는 CSV 분해 (간이 구현)
    private static func splitCsvLine(_ line: String) -> [String] {
        var cells: [String] = []
        var current = ""
        var inQuotes = false
        for ch in line {
            if ch == "\"" {
                inQuotes.toggle()
            } else if ch == "," && !inQuotes {
                cells.append(current)
                current = ""
            } else {
                current.append(ch)
            }
        }
        cells.append(current)
        return cells
    }
}
