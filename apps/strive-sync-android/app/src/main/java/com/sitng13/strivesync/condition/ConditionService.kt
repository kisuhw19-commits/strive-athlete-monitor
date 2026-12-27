package com.sitng13.strivesync.condition

import com.sitng13.strivesync.net.SupabaseRpc
import com.sitng13.strivesync.schedule.SessionItem
import com.sitng13.strivesync.ui.formatSleep
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import kotlin.math.roundToInt

/** 오늘 컨디션. 점수는 서버(my-condition 함수, 명세 §6.2.2)가 계산하고 앱은 보여주기만 한다 — iOS MyCondition 과 같은 값 */
@Serializable
data class MyCondition(
    val ok: Boolean = false,
    val state: String? = null,          // no_answer | pain | collecting | score
    val answered: Boolean? = null,
    val score: Int? = null,
    val answers_only: Boolean? = null,
    val items: List<ConditionItem>? = null,
    val device: String? = null,
    val have: Int? = null,
    val need: Int? = null,
    val remaining: Int? = null,
    val sessions: List<DoneSession>? = null
) {
    val isAnswered: Boolean get() = if (state == "pain") answered == true else state != "no_answer"
}

@Serializable
data class ConditionItem(val key: String, val value: Double, val usual: Double? = null, val score: Double? = null, val days: Int? = null)

@Serializable
data class DoneSession(val period: String? = null, val rpe: Double)

class ConditionService(private val rpc: SupabaseRpc) {
    /** 못 읽으면 null. 화면은 내 기록으로 입력 여부만 보여준다 */
    suspend fun fetch(): MyCondition? = try {
        val (status, text) = rpc.function("my-condition", JsonObject(emptyMap()))
        if (status == 200) rpc.json.decodeFromString<MyCondition>(text).takeIf { it.ok && it.state != null } else null
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        null
    }
}

object ConditionText {
    fun remaining(n: Int) = if (n > 0) "점수를 보려면 ${n}일 데이터가 더 필요합니다." else "데이터가 모두 모였어요. 다음에 입력하는 날부터 점수를 보여드려요."
    fun name(key: String) = mapOf("fatigue" to "피로도", "soreness" to "근육통", "sleep" to "수면", "hrv" to "HRV", "rhr" to "안정시 심박")[key] ?: key
    fun number(v: Double) = if (v == v.roundToInt().toDouble()) "${v.roundToInt()}" else "%.1f".format(v)
    private fun format(key: String, v: Double) = when (key) {
        "sleep" -> formatSleep(v); "hrv" -> "${v.roundToInt()}ms"; "rhr" -> "${v.roundToInt()}회"; else -> number(v)
    }
    fun value(i: ConditionItem) = format(i.key, i.value)
    fun usual(i: ConditionItem) = if (i.key == "hrv" && (i.days ?: 0) > 0) "${i.days}일째 낮음" else i.usual?.let { "평소 ${format(i.key, it)}" } ?: ""
}

/** 끝난 훈련 가운데 RPE 가 없는 것. iPhone SessionDue 와 같은 규칙 */
object SessionDue {
    fun name(period: String?) = when (period) { "morning" -> "오전"; "afternoon" -> "오후"; "evening" -> "야간"; else -> "오늘" }

    /** 시작 시각으로 본 시간대. 12시 전 오전, 18시 전 오후, 그 뒤 야간 */
    fun slot(time: String) = (time.take(2).toIntOrNull() ?: 12).let { if (it < 12) "morning" else if (it < 18) "afternoon" else "evening" }

    /** 시간이 없으면 90분으로 본다. 시작 시각이 없는 일정은 언제 끝나는지 모르므로 묻지 않는다 */
    fun period(sessions: List<SessionItem>, date: String, done: List<DoneSession>, now: Instant, phone: ZoneId = ZoneId.systemDefault()): String? {
        val asked = sessions.filter { (it.kind == "match" || it.kind == "training") && !it.time.isNullOrEmpty() && it.exercises.isNullOrEmpty() }
        val slots = asked.map { slot(it.time!!) }.toSet()
        for (s in asked) {
            val zone = s.timezone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: phone
            val start = runCatching { LocalDateTime.of(LocalDate.parse(date), LocalTime.parse(s.time)).atZone(zone).toInstant() }.getOrNull() ?: continue
            if (now < start.plusSeconds(((s.duration_min ?: 0.0).takeIf { it > 0 } ?: 90.0).toLong() * 60)) continue
            val p = slot(s.time!!)
            // 저녁 무렵 훈련은 선수가 오후로도 야간으로도 넣는다. 그날 둘 중 하나만 있으면 어느 쪽으로 넣었든 한 것으로 본다
            val other = when (p) { "afternoon" -> "evening"; "evening" -> "afternoon"; else -> null }
            if (done.none { it.period == p || it.period == null || it.period == other && other !in slots }) return p
        }
        return null
    }
}
