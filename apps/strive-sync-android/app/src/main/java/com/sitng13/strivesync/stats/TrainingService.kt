package com.sitng13.strivesync.stats

import com.sitng13.strivesync.net.SupabaseRpc
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.LocalDate
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

/** 선수 앱 "훈련 데이터". 계산은 서버(get_my_training, 명세 §5.5 D-11)가 하고 앱은 보여주기만 한다 — iOS TrainingService 와 같은 값 */
@Serializable
data class TrainingData(
    val ok: Boolean = false, val error: String? = null,
    val date: String = "", val today: String = "", val first: String = "",
    val day: TrainingDay? = null, val plan: String? = null, val team_plan: Boolean? = null,
    val matches: Int = 0, val match_avg: TrainingSum? = null, val match_pct: TrainingSum? = null,
    val maxv_pct: Double? = null, val maxv_best: Boolean? = null,
    val week: List<TrainingWeekDay>? = null, val weeks: List<TrainingWeek>? = null,
    val total: TrainingSum? = null, val total_no_rpe: Int? = null, val vs: TrainingSum? = null
)

/** td 총거리, hs 고속(스프린트 포함), sp 스프린트, act 고강도 액션 */
@Serializable
data class TrainingSum(val td: Double? = null, val hs: Double? = null, val sp: Double? = null, val act: Double? = null, val srpe: Double? = null)

@Serializable
data class TrainingGps(
    val period: String? = null, val td: Double? = null, val hs: Double? = null, val sp: Double? = null, val act: Double? = null,
    val acc: Double? = null, val dec: Double? = null, val maxv: Double? = null, val mins: Double? = null
)

@Serializable
data class TrainingRpe(val period: String? = null, val rpe: Double = 0.0, val mins: Double? = null, val srpe: Double? = null)

@Serializable
data class TrainingDay(
    val gps: List<TrainingGps> = emptyList(), val rpe: List<TrainingRpe> = emptyList(), val no_rpe: List<String?> = emptyList(),
    val td: Double? = null, val hs: Double? = null, val sp: Double? = null, val act: Double? = null, val acc: Double? = null, val dec: Double? = null,
    val maxv: Double? = null, val mins: Double? = null, val srpe: Double? = null
) {
    val isEmpty get() = gps.isEmpty() && rpe.isEmpty()
}

@Serializable
data class TrainingWeekDay(val date: String, val plan: String? = null, val day: TrainingDay? = null)

@Serializable
data class TrainingWeek(
    val start: String, val td: Double? = null, val hs: Double? = null, val sp: Double? = null, val act: Double? = null, val srpe: Double? = null, val rpe: Double? = null
)

enum class TrainingMetric(val title: String, val unit: String) {
    TD("총거리", "m"), HS("고속", "m"), SP("스프린트", "m"), ACT("고강도 액션", "회"), RPE("RPE", ""), SRPE("sRPE", "");

    fun of(s: TrainingSum?) = when (this) { TD -> s?.td; HS -> s?.hs; SP -> s?.sp; ACT -> s?.act; SRPE -> s?.srpe; RPE -> null }
    fun of(d: TrainingDay?) = when (this) { TD -> d?.td; HS -> d?.hs; SP -> d?.sp; ACT -> d?.act; SRPE -> d?.srpe; RPE -> null }
    fun of(w: TrainingWeek) = when (this) { TD -> w.td; HS -> w.hs; SP -> w.sp; ACT -> w.act; SRPE -> w.srpe; RPE -> w.rpe }
    private fun of(g: TrainingGps) = when (this) { TD -> g.td; HS -> g.hs; SP -> g.sp; ACT -> g.act; else -> null }

    /** 오전·오후로 나눈 값. 시간대를 모르는 기록이 하나라도 있으면 나누지 않고 하루 값 하나 (시간대 null) */
    fun parts(d: TrainingDay?): List<Pair<String?, Double>> {
        if (d == null) return emptyList()
        val all = when (this) {
            RPE -> return d.rpe.map { it.period to it.rpe }   // 더하지 않고 나란히 세운다
            SRPE -> d.rpe.map { it.period to it.srpe }
            else -> d.gps.map { it.period to of(it) }
        }
        val total = of(d) ?: return emptyList()
        return if (all.any { it.first == null || it.second == null }) listOf(null to total) else all.map { it.first to it.second!! }
    }
}

/** 글자와 색 규칙. iOS TrainingRule 과 같다 */
object TrainingRule {
    private val order = listOf("morning", "afternoon", "evening")
    fun name(period: String?) = when (period) { "morning" -> "오전"; "afternoon" -> "오후"; "evening" -> "야간"; else -> "훈련" }
    fun number(v: Double): String = "%,d".format(Locale.US, v.roundToInt())
    fun value(m: TrainingMetric, v: Double?) = if (v == null) "—" else if (m == TrainingMetric.RPE) rpe(v) else number(v) + m.unit
    fun rpe(v: Double): String = if (v == v.roundToInt().toDouble()) "${v.roundToInt()}" else "%.1f".format(Locale.US, v)
    fun speed(v: Double?) = if (v == null) "—" else "%.1fkm/h".format(Locale.US, v)

    /** "오후 · 82분", 두 번이면 "오전 + 오후 · 138분". 시간대를 모르면 시간만 */
    fun head(d: TrainingDay): String {
        val periods = (d.gps.map { it.period } + d.rpe.map { it.period }).filterNotNull().distinct().sortedBy { order.indexOf(it) }.joinToString(" + ") { name(it) }
        return listOf(periods, d.mins?.takeIf { it > 0 }?.let { "${it.roundToInt()}분" }.orEmpty()).filter { it.isNotEmpty() }.joinToString(" · ")
    }
    /** "3,120 + 5,840". 한 번이면 없다 */
    fun split(parts: List<Pair<String?, Double>>) = if (parts.size < 2) null else parts.joinToString(" + ") { number(it.second) }
    fun versus(pct: Double?): String? = pct?.roundToInt()?.let { if (it == 0) "4주 평균과 같음" else "4주 평균 대비 ${if (it > 0) "⬆" else "⬇"} ${abs(it)}%" }

    /** 오전 색. 구단 강조색이 파란 계열이면 주황 */
    fun morning(accent: String) = if (near(accent, "#3b82f6")) "#f97316" else "#3b82f6"
    fun evening(accent: String) = if (near(accent, "#a855f7")) "#14b8a6" else "#a855f7"
    private fun near(a: String, b: String): Boolean {
        fun c(s: String, i: Int) = s.substring(i, i + 2).toInt(16)
        return listOf(1, 3, 5).sumOf { val x = c(a, it) - c(b, it); x * x } < 120 * 120
    }
}

class TrainingService(private val rpc: SupabaseRpc) {
    /** 못 읽으면 null */
    suspend fun fetch(date: String?): TrainingData? = try {
        val body = JsonObject(if (date == null) emptyMap() else mapOf("p_date" to JsonPrimitive(date)))
        rpc.json.decodeFromString<TrainingData>(rpc.rpc("get_my_training", body)).takeIf { it.ok }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        null
    }

    companion object {
        /** 알림에서 온 날짜. 날짜가 아니면 버린다 */
        fun pushDate(kind: String?, date: String?): String? =
            if (kind != "training" || date == null) null else runCatching { LocalDate.parse(date).toString() }.getOrNull()
    }
}
