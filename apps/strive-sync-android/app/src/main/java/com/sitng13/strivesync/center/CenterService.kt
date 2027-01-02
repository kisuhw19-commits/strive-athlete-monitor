package com.sitng13.strivesync.center

import com.sitng13.strivesync.net.SupabaseRpc
import com.sitng13.strivesync.schedule.RxExercise
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToLong

/** 코치가 보낸 것. 코치 메모는 서버가 보내지 않는다 — iOS CenterView.swift 와 같은 값 */
@Serializable
data class CenterToday(val date: String, val acked: Boolean = false, val messages: List<CenterMessage> = emptyList())

@Serializable
data class CenterMessage(
    val id: String,
    val kind: String,                // note | workout | plan_request
    val body: String? = null,
    val sent_at: String,
    val reply: String? = null,       // done | hurt | ok | bad
    val workout: CenterWorkout? = null
)

@Serializable
data class CenterWorkout(val id: String, val date: String, val items: List<CenterItem>? = null)

@Serializable
data class CenterItem(
    val name: String,
    val kind: String,                       // kg | reps | time | min | run
    val sets: List<List<Double?>>? = null,
    val how_to: String? = null,             // 하는 방법. 운동 목록에서 지운 운동이면 없다
    val video: String? = null               // 영상 검색어
) {
    /** "운동 크게 보기"에 넣을 모양. 세트마다 값이 다르면 세트별로 적는다. iPhone CenterItem.rx 와 같은 결과여야 한다 */
    val rx: RxExercise
        get() {
            val all = sets.orEmpty(); val same = all.all { it == all.first() }
            return RxExercise(
                name = name, sets = if (all.isEmpty() || kind == "min" && all.size == 1) null else "${all.size}세트",
                amount = if (same) all.firstOrNull()?.let { CenterText.one(it, kind) } else null,
                load = if (same) null else all.mapIndexed { i, s -> "${i + 1}세트 ${CenterText.one(s, kind) ?: "–"}" }.joinToString(" · "),
                note = how_to, video_query = video ?: "$name 운동 자세"
            )
        }
}

/** 선수·회원이 코치에게 보낸 운동 요청. 구단용과 센터용 서버의 함수 이름이 같다. status: open 기다림 | sent 운동을 받음 | closed 코치가 운동 없이 확인함 */
@Serializable
data class CenterRequest(val id: String, val body: String, val status: String, val created_at: String)

/** 운동 요청의 글자 규칙. iPhone CenterAsk 와 같다 */
object CenterAsk {
    const val LIMIT = 200
    val examples = listOf("상체 위주로 30분", "하체 위주로 30분", "코어 20분", "가볍게 회복")
    /** 예시를 누르면 비어 있을 때는 그대로, 적던 글이 있으면 뒤에 붙인다. 두 번 붙이지 않는다 */
    fun adding(example: String, text: String): String {
        val t = text.trim()
        return if (t.isEmpty()) example else if (example in t) text else "$t, $example".take(LIMIT)
    }
    fun detail(r: CenterRequest?) = if (r?.status == "closed") "코치가 요청을 확인했어요. 다시 요청할 수 있어요" else "하고 싶은 운동을 코치에게 보내요"
}

/** 글자와 규칙. iPhone CenterText 와 같은 결과여야 한다 */
object CenterText {
    private val units = mapOf("kg" to listOf("kg", "회"), "reps" to listOf("회"), "time" to listOf("초"), "min" to listOf("분"), "run" to listOf("m", "초"))
    private val seoul = ZoneId.of("Asia/Seoul")

    fun number(v: Double?): String {
        if (v == null) return "–"
        val r = (v * 100).roundToLong() / 100.0
        return if (r == r.toLong().toDouble()) "${r.toLong()}" else "$r"
    }

    /** 한 세트의 값. 정하지 않은 값(무게 등)은 뺀다 */
    fun one(set: List<Double?>, kind: String): String? =
        set.zip(units[kind] ?: listOf("")).mapNotNull { (v, u) -> v?.let { number(it) + u } }.joinToString(" × ").ifEmpty { null }

    /** 코치 화면 suggest.js 의 say 와 같은 글. 세트가 모두 같으면 묶고, 다르면 가장 좋은 세트를 보여준다 */
    fun sets(sets: List<List<Double?>>, kind: String): String {
        if (sets.isEmpty()) return ""
        fun List<Double?>.at(i: Int) = getOrNull(i)
        val best = sets.reduce { a, b ->
            if (kind == "run") { if ((b.at(1) ?: Double.MAX_VALUE) < (a.at(1) ?: Double.MAX_VALUE)) b else a }
            else {
                val a0 = a.at(0) ?: 0.0; val b0 = b.at(0) ?: 0.0
                if (b0 > a0 || b0 == a0 && (b.at(1) ?: 0.0) > (a.at(1) ?: 0.0)) b else a
            }
        }
        val parts = (units[kind] ?: listOf("")).mapIndexed { i, u -> number(best.at(i)) + u }
        return when {
            kind == "min" && sets.size == 1 -> parts[0]
            sets.all { it == sets[0] } -> "${parts.joinToString(" × ")} × ${sets.size}세트"
            else -> "${sets.size}세트, 최고 ${parts.joinToString(" ")}"
        }
    }

    fun reply(r: String) = when (r) {
        "done" -> "다 했다고 답했어요."
        "ok" -> "괜찮다고 답했어요."
        "hurt" -> "아파서 멈췄다고 답했어요. 코치가 확인합니다."
        "bad" -> "불편한 곳이 있다고 답했어요. 코치가 확인합니다."
        else -> "답했어요."
    }

    /** 운동을 보냈으면 했는지, 한마디만 보냈으면 괜찮은지 묻는다. 일정 부탁에는 답 대신 입력 단추를 보인다 */
    fun choices(kind: String): List<Pair<String, String>> = when (kind) {
        "workout" -> listOf("done" to "다 했어요", "hurt" to "아파서 멈췄어요")
        "note" -> listOf("ok" to "괜찮아요", "bad" to "불편한 곳이 있어요")
        else -> emptyList()
    }

    /** 서버 시각 → 한국 날짜 */
    fun day(stamp: String): String? = runCatching { OffsetDateTime.parse(stamp).atZoneSameInstant(seoul).toLocalDate().toString() }.getOrNull()
    fun short(iso: String): String = runCatching { LocalDate.parse(iso).let { "${it.monthValue}월 ${it.dayOfMonth}일" } }.getOrDefault(iso)
    fun title(iso: String): String = runCatching { LocalDate.parse(iso).format(DateTimeFormatter.ofPattern("M월 d일 (E)", Locale.KOREAN)) }.getOrDefault(iso)

    /** 오늘 받은 것은 모두, 오늘 받은 것이 없으면 아직 답하지 않은 마지막 것 하나 */
    fun visible(t: CenterToday): List<CenterMessage> =
        t.messages.filter { day(it.sent_at) == t.date }.ifEmpty { listOfNotNull(t.messages.firstOrNull { it.kind != "plan_request" }?.takeIf { it.reply == null }) }
}

/** 회원이 고르는 하루 일정 */
@Serializable
enum class CenterPlan(val label: String) {
    @SerialName("training") TRAINING("훈련"), @SerialName("match") MATCH("경기"), @SerialName("other") OTHER("기타"), @SerialName("none") NONE("없음");
    val key get() = name.lowercase()
}

/** 한 주 입력 화면의 하루 (center_my_week). kind 가 없으면 아직 고르지 않은 날. iPhone CenterDay 와 같은 규칙 */
@Serializable
data class CenterDay(
    val date: String,
    val kind: CenterPlan? = null,
    val time: String? = null,           // 경기 시작 "HH:MM". 모르면 null
    val home_away: String? = null,      // home | away
    val opponent: String? = null,
    val title: String? = null,          // 기타 내용
    val other_id: String? = null,       // 이 날짜에 저장돼 있던 기타 한 줄. 종류를 바꿔도 함께 보낸다
    val lesson: String? = null
) {
    val missingTitle get() = kind == CenterPlan.OTHER && title.isNullOrBlank()

    /** 고르지 않은 날은 "없음"으로 보낸다. 입력하지 않은 것과 쉬는 것을 서버가 구분하게 한다 */
    val payload get() = buildJsonObject {
        put("date", date); put("kind", (kind ?: CenterPlan.NONE).key)
        if (kind == CenterPlan.MATCH) { put("time", time); put("home_away", home_away); put("opponent", opponent?.trim()?.ifEmpty { null }) }
        if (kind == CenterPlan.OTHER) put("title", title.orEmpty().trim())
        other_id?.let { put("other_id", it) }
    }

    companion object {
        /** 지난주 같은 요일의 값. 경기는 "경기"만 가져온다. 지난주에 넣은 것이 없으면 null */
        fun shifted(days: List<CenterDay>, last: List<CenterDay>): List<CenterDay>? =
            if (last.none { it.kind != null }) null
            else days.zip(last) { d, l -> CenterDay(d.date, l.kind, title = l.title.takeIf { l.kind == CenterPlan.OTHER }, other_id = d.other_id, lesson = d.lesson) }
    }
}

class CenterService(private val rpc: SupabaseRpc) {
    suspend fun today(): CenterToday = rpc.json.decodeFromString(rpc.rpc("center_my_today"))
    suspend fun lessons(): List<CenterWorkout> = rpc.json.decodeFromString(rpc.rpc("center_my_lessons"))
    suspend fun reply(id: String, value: String) { rpc.rpc("center_reply", buildJsonObject { put("p_id", id); put("p_reply", value) }) }
    /** 기다리는 요청, 또는 오늘 코치가 확인한 요청. 없으면 null */
    suspend fun request(): CenterRequest? = rpc.json.decodeFromString(rpc.rpc("get_my_workout_request").ifBlank { "null" })
    suspend fun ask(body: String) { rpc.rpc("request_workout", buildJsonObject { put("p_body", body) }) }
    suspend fun cancelRequest() { rpc.rpc("cancel_workout_request") }
    suspend fun week(start: String): List<CenterDay> = rpc.json.decodeFromString(rpc.rpc("center_my_week", buildJsonObject { put("p_start", start) }))
    suspend fun saveWeek(days: List<CenterDay>) { rpc.rpc("center_save_week", buildJsonObject { put("p_days", JsonArray(days.map { it.payload })) }) }

    /** 읽었다는 표시. 실패해도 화면에는 영향이 없다 */
    suspend fun markRead(ids: List<String>) {
        if (ids.isEmpty()) return
        try { rpc.rpc("center_mark_read", buildJsonObject { put("p_ids", JsonArray(ids.map(::JsonPrimitive))) }) }
        catch (e: CancellationException) { throw e } catch (_: Exception) { }
    }
}
