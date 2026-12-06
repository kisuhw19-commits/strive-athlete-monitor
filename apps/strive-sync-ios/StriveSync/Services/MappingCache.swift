// MappingCache.swift — CSV 선수 원본 이름 → player_id 매핑 로컬 저장.
// GPS 업로드 때 성공한 매핑을 기억해서 다음 업로드부터 자동 복원.
// UserDefaults 기반 — 민감 정보 아니라서 Keychain 불필요.

import Foundation

final class MappingCache {
    static let shared = MappingCache()

    private let defaults = UserDefaults.standard
    private let key = "strive.gps.player_mapping.v1"

    /// 전체 매핑 반환. { csvName: playerId }
    func load() -> [String: String] {
        return defaults.dictionary(forKey: key) as? [String: String] ?? [:]
    }

    /// 전체 매핑 저장
    func save(_ mapping: [String: String]) {
        defaults.set(mapping, forKey: key)
    }

    /// 개별 설정
    func set(csvName: String, playerId: String) {
        var m = load()
        m[csvName] = playerId
        save(m)
    }

    /// 복수 설정 (업로드 성공 후 한 번에)
    func setMany(_ pairs: [(csvName: String, playerId: String)]) {
        var m = load()
        for p in pairs { m[p.csvName] = p.playerId }
        save(m)
    }

    /// 개별 조회
    func get(csvName: String) -> String? {
        return load()[csvName]
    }

    /// 특정 CSV 이름 제거 (매칭 삭제)
    func remove(csvName: String) {
        var m = load()
        m.removeValue(forKey: csvName)
        save(m)
    }

    /// 전체 초기화
    func reset() {
        defaults.removeObject(forKey: key)
    }

    /// 캐시 크기
    var count: Int { load().count }
}
