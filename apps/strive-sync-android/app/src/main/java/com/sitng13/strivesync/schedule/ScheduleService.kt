package com.sitng13.strivesync.schedule

import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.net.SupabaseRpc
import com.sitng13.strivesync.net.UserText
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter

enum class ScheduleKind(val key: String, val label: String) {
    TRAINING("training", "훈련"), MATCH("match", "경기"), REST("rest", "휴식"), OTHER("other", "기타")
}

@Serializable
data class WeekData(
    val ok: Boolean = false,
    val error: String? = null,
    val week_start: String? = null,
    val week_end: String? = null,
    val today: String? = null,
    val days: List<DayData> = emptyList()
)

@Serializable
data class DayData(
    val date: String,
    val dow: String = "",
    val type: String = "rest",
    val sessions: List<SessionItem> = emptyList()
) {
    val dowLabel: String
        get() = mapOf("sun" to "일", "mon" to "월", "tue" to "화", "wed" to "수", "thu" to "목", "fri" to "금", "sat" to "토")[dow] ?: dow
    /** 화면에 보일 종류와 글 (WeekRule.kt) */
    val shown: WeekRule.Day get() = WeekRule.day(type, sessions.map { it.kind to it.title }, Config.isCenter)
}

@Serializable
data class SessionItem(
    val kind: String? = null,
    val time: String? = null,            // "HH:MM"
    val opponent: String? = null,
    val home_away: String? = null,
    val venue: String? = null,
    val title: String? = null,
    val duration_min: Double? = null,
    val planned_rpe: Double? = null,
    val session_type: String? = null,
    val description: String? = null,
    val is_individual: Boolean? = null,
    val timezone: String? = null,        // 일정이 열리는 곳의 시간대
    val log_paths: List<String>? = null, // 훈련일지 사진 경로. 옛 서버는 보내지 않는다
    val player_note: String? = null,     // 보강 처방: 코치가 선수에게 보낸 메모
    val exercises: List<RxExercise>? = null // 보강 처방: 운동 목록. 옛 서버는 보내지 않는다
) {
    /** 경기 이름. 센터는 회원이 넣은 홈·원정도 보이고, 정하지 않은 상대팀은 "경기"라고만 쓴다 */
    fun matchName(center: Boolean): String? = when {
        opponent == null -> null
        !center -> "vs $opponent"
        else -> listOfNotNull(if (opponent == "상대 미정") "경기" else "vs $opponent", when (home_away) { "home" -> "홈"; "away" -> "원정"; else -> null }).joinToString(" · ")
    }

    /** 일정 장소와 휴대폰의 시간대가 다르면 두 시각을 함께 보여준다. */
    fun timeLabel(date: String, phone: ZoneId = ZoneId.systemDefault()): String? {
        if (time.isNullOrEmpty()) return null
        val place = timezone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: return time
        val at = runCatching { LocalDateTime.of(LocalDate.parse(date), LocalTime.parse(time)).atZone(place) }.getOrNull() ?: return time
        val local = at.withZoneSameInstant(phone)
        if (local.offset == at.offset) return time
        val shown = if (local.toLocalDate() == at.toLocalDate()) "HH:mm" else "MM/dd HH:mm"
        return "$time 현지 (내 폰 ${local.format(DateTimeFormatter.ofPattern(shown))})"
    }
}

/** 보강 처방의 운동 하나. 서버가 단위까지 붙여 보낸다 ("2세트", "10회") */
@Serializable
data class RxExercise(
    val name: String? = null,
    val sets: String? = null,
    val amount: String? = null,
    val side: String? = null,
    val load: String? = null,
    val note: String? = null,
    val images: List<String>? = null,   // 시작·끝 사진. 확인된 사진이 없으면 빈 배열
    val video_id: String? = null,
    val video_query: String? = null
) {
    /** 정해 둔 영상이 있으면 그 영상, 없으면 유튜브 검색 */
    val videoUrl: String?
        get() = when {
            !video_id.isNullOrEmpty() -> "https://www.youtube.com/watch?v=" + java.net.URLEncoder.encode(video_id, "UTF-8")
            !video_query.isNullOrEmpty() -> "https://www.youtube.com/results?search_query=" + java.net.URLEncoder.encode(video_query, "UTF-8")
            else -> null
        }
    val videoLabel: String get() = if (video_id.isNullOrEmpty()) "유튜브에서 영상 찾기" else "동작 영상 보기"
    val label: String get() = name ?: "운동"
    val dose: String get() = listOfNotNull(sets, amount).joinToString(" × ")
    val detail: String get() = listOfNotNull(side, load).joinToString(" · ")
}

data class ScheduleInput(
    val date: LocalDate,
    val kind: ScheduleKind,
    val title: String?,
    val startTime: LocalTime?,
    val durationMin: Int?,
    val location: String?,
    val opponent: String?,
    val note: String?
)

/** 선수 주간 일정 조회와 본인 일정 추가 — iOS ScheduleService / PlayerScheduleView 와 동일 RPC. */
class ScheduleService(private val rpc: SupabaseRpc) {

    @Serializable
    private data class Result(val ok: Boolean = true, val error: String? = null, val message: String? = null)

    /**
     * weekOffset 0 = 이번 주. 구단은 월요일부터, 센터는 일요일부터 (WeekRule).
     * 휴대폰 날짜로 먼저 부르고, 서버가 아는 오늘(선수 활동 지역)이 그 주에 없으면 그날로 한 번 더 부른다
     */
    suspend fun week(weekOffset: Int, known: String? = null, phone: LocalDate = LocalDate.now()): WeekData {
        suspend fun load(today: LocalDate): WeekData = rpc.json.decodeFromString(rpc.rpc("get_my_week_schedule", buildJsonObject {
            WeekRule.start(today, weekOffset, Config.isCenter)?.let { put("p_week_start", it.toString()) }
        }))
        val w = load((if (weekOffset == 0) null else date(known)) ?: phone)
        val today = date(w.today)
        return if (weekOffset == 0 && w.ok && today != null && w.days.none { it.date == w.today }) load(today) else w
    }

    /** monthOffset 0 = 이번 달. 달력에 놓일 주를 함께 불러 하나로 잇는다. 한 주라도 못 읽으면 달력을 보여주지 않는다 (빈 날로 잘못 보이지 않게) */
    suspend fun month(monthOffset: Int, known: String? = null, phone: LocalDate = LocalDate.now()): WeekData {
        suspend fun load(today: LocalDate): WeekData = coroutineScope {
            val parts = WeekRule.month(today, monthOffset).starts.map { s ->
                async { rpc.json.decodeFromString<WeekData>(rpc.rpc("get_my_week_schedule", buildJsonObject { put("p_week_start", s.toString()) })) }
            }.awaitAll()
            parts.firstOrNull { !it.ok } ?: parts.first().copy(week_end = parts.last().week_end, days = parts.flatMap { it.days })
        }
        val w = load((if (monthOffset == 0) null else date(known)) ?: phone)
        val today = date(w.today)
        return if (monthOffset == 0 && w.ok && today != null && YearMonth.from(today) != YearMonth.from(phone)) load(today) else w
    }

    private fun date(iso: String?): LocalDate? = iso?.let { runCatching { LocalDate.parse(it) }.getOrNull() }

    /** 훈련일지 사진. 비공개 저장 공간이라 로그인한 선수의 권한으로 받는다 */
    suspend fun logImage(path: String): ByteArray = rpc.file("training-logs", path)

    suspend fun submit(i: ScheduleInput) {
        val body = buildJsonObject {
            put("p_date", i.date.toString())
            put("p_kind", i.kind.key)
            i.title?.let { put("p_title", it) }
            i.startTime?.let { put("p_start_time", it.format(DateTimeFormatter.ofPattern("HH:mm"))) }
            i.durationMin?.takeIf { it > 0 }?.let { put("p_duration_min", it) }
            i.location?.let { put("p_location", it) }
            i.opponent?.let { put("p_opponent", it) }
            i.note?.let { put("p_note", it) }
        }
        val r = rpc.json.decodeFromString<Result>(rpc.rpc("submit_my_schedule", body))
        if (!r.ok) throw SupabaseRpc.RpcException(r.message ?: r.error ?: "저장하지 못했습니다.")
    }
}
