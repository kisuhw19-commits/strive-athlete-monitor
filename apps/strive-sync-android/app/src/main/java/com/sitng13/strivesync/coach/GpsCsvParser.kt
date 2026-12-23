package com.sitng13.strivesync.coach

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset

/** Catapult OpenField CSV 한 줄 = 선수 한 명. 지표 이름은 Supabase payload.gps 키와 같다. */
data class GpsPlayerSession(
    val rawName: String,             // CSV 원본 (예: "(수원)김 민준")
    val noSpaceName: String,         // 팀 표시와 빈칸을 뺀 이름 (매칭용)
    val values: Map<String, Double>
) {
    val durationMin: Double? get() = values["duration_min"]
    val totalDistanceM: Double? get() = values["total_distance_m"]

    fun payload(sessionType: String): JsonObject = buildJsonObject {
        put("source", "catapult_openfield")
        put("session_type", sessionType)
        for ((k, v) in values) if (k in GpsCsvParser.COUNTS) put(k, v.toInt()) else put(k, v)
    }
}

data class GpsParseResult(val sessions: List<GpsPlayerSession>, val skippedRows: Int, val metricCount: Int)

/** iOS GpsCsvParser 와 같은 규칙. */
object GpsCsvParser {
    class ParseException(message: String) : Exception(message)

    val COUNTS = setOf("accel_b3_efforts", "decel_b3_efforts", "rhie_bouts")

    private val HEADERS = mapOf(
        "name" to "name",
        "total duration" to "duration_min",
        "total player load" to "player_load",
        "total distance (m)" to "total_distance_m",
        "meterage per minute" to "distance_per_min_m",
        "velocity band 5 total distance (m)" to "hsr_distance_m",
        "velocity band 6 total distance (m)" to "sprint_distance_m",
        "hsr + sprint (average_session)" to "hsr_plus_sprint_m",
        "acceleration b3 efforts (gen 2)" to "accel_b3_efforts",
        "deceleration b3 efforts (gen 2)" to "decel_b3_efforts",
        "rhie total bouts" to "rhie_bouts",
        "maximum velocity (km/h)" to "max_velocity_kmh",
    )

    fun parse(bytes: ByteArray): GpsParseResult = parse(decode(bytes))

    fun parse(text: String): GpsParseResult {
        val lines = text.removePrefix("\uFEFF").split("\r\n", "\n", "\r").filter { it.isNotBlank() }
        if (lines.isEmpty()) throw ParseException("CSV 가 비어있습니다.")
        val headers = split(lines[0]).map { it.trim().lowercase() }
        val cols = headers.mapIndexedNotNull { i, h -> HEADERS[h]?.let { it to i } }.toMap()
        val nameCol = cols["name"] ?: throw ParseException("CSV 헤더에 'Name' 컬럼이 없습니다.")
        if (!cols.keys.containsAll(listOf("player_load", "hsr_distance_m", "sprint_distance_m"))) {
            throw ParseException("지원하지 않는 CSV 포맷입니다 (현재는 Catapult OpenField 만 지원).")
        }

        var skipped = 0
        val sessions = lines.drop(1).mapNotNull { line ->
            val cells = split(line).map { it.trim() }
            val name = cells.getOrNull(nameCol).orEmpty()
            if (cells.size < headers.size || name.isEmpty() || name.lowercase() in setOf("average", "total", "summary")) {
                skipped++
                return@mapNotNull null
            }
            val cleaned = Regex("^\\(([^)]+)\\)\\s*(.*)$").find(name)?.groupValues?.get(2) ?: name
            GpsPlayerSession(
                rawName = name,
                noSpaceName = cleaned.replace(" ", ""),
                values = cols.filterKeys { it != "name" }
                    .mapNotNull { (k, i) -> cells[i].replace(",", "").toDoubleOrNull()?.takeIf { it.isFinite() }?.let { k to it } }.toMap()
            )
        }
        return GpsParseResult(sessions, skipped, cols.size - 1)
    }

    private fun decode(bytes: ByteArray): String {
        if (bytes.size >= 2 && (bytes[0] == 0xFF.toByte() && bytes[1] == 0xFE.toByte() || bytes[0] == 0xFE.toByte() && bytes[1] == 0xFF.toByte())) {
            return String(bytes, Charsets.UTF_16)
        }
        return try {
            Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString()
        } catch (e: CharacterCodingException) {
            String(bytes, runCatching { Charset.forName("MS949") }.getOrDefault(Charsets.ISO_8859_1))   // 한글 엑셀에서 저장한 CSV
        }
    }

    /** 큰따옴표 안의 쉼표는 나누지 않는다 */
    private fun split(line: String): List<String> {
        val cells = mutableListOf<String>()
        val cur = StringBuilder()
        var quoted = false
        for (ch in line) when {
            ch == '"' -> quoted = !quoted
            ch == ',' && !quoted -> { cells += cur.toString(); cur.clear() }
            else -> cur.append(ch)
        }
        return cells + cur.toString()
    }
}

/** CSV 이름 → 로스터 선수. 1) 같은 이름 2) 이름 포함 3) player_id 포함 */
fun matchPlayer(s: GpsPlayerSession, roster: List<RosterPlayer>): String? {
    val n = s.noSpaceName
    if (n.isEmpty()) return null
    fun name(p: RosterPlayer) = p.display_name.orEmpty().replace(" ", "")
    return (roster.firstOrNull { name(it) == n }
        ?: roster.firstOrNull { name(it).isNotEmpty() && (name(it).contains(n) || n.contains(name(it))) }
        ?: roster.firstOrNull { it.id.lowercase().contains(n.lowercase()) })?.id
}
