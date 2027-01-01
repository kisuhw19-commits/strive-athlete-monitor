package com.sitng13.strivesync.schedule

import java.time.LocalDate
import java.time.YearMonth

/** 선수 앱 일정의 한 주와 하루 표시 규칙. iPhone Services/WeekRule.swift 와 같은 규칙. 기준표: qa/fixtures/app-week.json */
object WeekRule {
    /**
     * 서버에 보낼 한 주의 시작 날짜. 구단은 늘 월요일을 보낸다 (서버 기본값은 옛 앱이 쓰는 일요일).
     * 센터는 예전처럼 이번 주는 보내지 않고, 다른 주는 일요일
     */
    fun start(today: LocalDate, offset: Int, center: Boolean): LocalDate? {
        if (center && offset == 0) return null
        val back = if (center) today.dayOfWeek.value % 7 else today.dayOfWeek.value - 1
        return today.plusWeeks(offset.toLong()).minusDays(back.toLong())
    }

    /** 구단 "일정" 탭의 한 달. starts: 달력에 놓일 주의 월요일들 (4~6주). 서버는 월요일마다 7일씩 준다 */
    data class Month(val month: YearMonth, val starts: List<LocalDate>)
    fun month(today: LocalDate, offset: Int): Month {
        val m = YearMonth.from(today).plusMonths(offset.toLong()); val first = m.atDay(1)
        return Month(m, generateSequence(first.minusDays(first.dayOfWeek.value - 1L)) { it.plusWeeks(1) }.takeWhile { it <= m.atEndOfMonth() }.toList())
    }

    /** kind: match | training | recovery | other | rest | none. label 은 7칸 카드의 글, read 는 화면 읽어 주기 */
    data class Day(val kind: String, val label: String, val read: String)

    /** 일정을 넣지 않은 날("등록된 일정 없음")과 코치가 넣은 휴식을 구분한다 */
    fun day(type: String, sessions: List<Pair<String?, String?>>, center: Boolean): Day {
        val other = sessions.firstOrNull { it.first == "other" }
        fun same(kind: String, name: String) = Day(kind, name, name)
        return when {
            type == "match" -> same(type, "경기")
            type == "training" -> same(type, "훈련")
            type == "recovery" -> same(type, "회복")
            center -> if (type == "other") same("other", "기타") else same("rest", "휴식")
            other != null -> same("other", other.second?.trim()?.ifEmpty { null } ?: "기타")
            sessions.isEmpty() -> Day("none", "–", "등록된 일정 없음")
            else -> same("rest", "휴식")
        }
    }

    /** 띄어쓰기에서만 줄이 나뉘게 글자 사이를 보이지 않는 문자로 잇는다 ("원정 이 / 동" 방지) */
    fun wrapped(text: String): String = text.split(" ").joinToString(" ") { it.toList().joinToString("\u2060") }
}
