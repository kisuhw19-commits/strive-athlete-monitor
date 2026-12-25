package com.sitng13.strivesync

import com.sitng13.strivesync.coach.GpsCsvParser
import com.sitng13.strivesync.coach.RosterPlayer
import com.sitng13.strivesync.coach.matchPlayer
import com.sitng13.strivesync.health.SleepNight
import com.sitng13.strivesync.health.Span
import com.sitng13.strivesync.net.UserText
import com.sitng13.strivesync.schedule.SessionItem
import com.sitng13.strivesync.session.SessionInputService
import com.sitng13.strivesync.session.SessionPeriod
import com.sitng13.strivesync.stats.GpsPeriod
import com.sitng13.strivesync.stats.SessionTime
import com.sitng13.strivesync.stats.TodayInput
import com.sitng13.strivesync.ui.birthdateOf
import com.sitng13.strivesync.ui.selfHint
import com.sitng13.strivesync.ui.TrendMath
import com.sitng13.strivesync.ui.formatSleep
import com.sitng13.strivesync.theme.Palette
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

/** 화면·기기 없이 확인할 수 있는 계산 (iOS 와 같은 결과여야 한다) */
class LogicTest {
    private val day = Instant.parse("2026-12-22T15:00:00Z")          // 12/23 00:00 KST
    private val next = Instant.parse("2026-12-23T15:00:00Z")
    private fun h(hours: Double) = day.plusSeconds((hours * 3600).toLong())
    private fun night(vararg s: Pair<Double, Double>) = SleepNight.main(s.map { Span(h(it.first), h(it.second)) }, day, next)

    @Test fun `밤잠은 그날 끝난 가장 긴 수면 하나`() {
        assertEquals(8.0, night(-1.0 to 7.0, 14.0 to 15.5)!!.hours, 0.001)              // 낮잠 제외
        assertEquals(7.0, night(-1.0 to 3.0, 4.0 to 7.0)!!.hours, 0.001)                // 1시간 깬 것은 같은 밤, 깬 시간은 뺀다
        assertEquals(8.0, night(-1.0 to 7.0, -1.0 to 6.0)!!.hours, 0.001)               // 겹친 기록은 한 번만
        assertNull(night(1.0 to 3.5))                                                    // 3시간 미만
        assertNull(night(-10.0 to -2.0))                                                 // 전날 끝난 잠
        assertEquals(5.0, night(-1.0 to 2.0, 5.0 to 10.0)!!.hours, 0.001)               // 3시간 깨어 있으면 다른 수면
        assertNull(night())
    }

    @Test fun `수면 중 시각만 포함`() {
        val n = night(-1.0 to 3.0, 4.0 to 7.0)!!
        assertTrue(h(0.0) in n); assertFalse(h(3.5) in n); assertFalse(h(7.0) in n)
    }

    @Test fun `자는 도중에는 보내지 않는다`() {
        assertFalse(SleepNight.isFinished(h(3.0), h(3.1), 3, background = false))
        assertTrue(SleepNight.isFinished(h(6.0), h(6.1), 6, background = false))
        assertFalse(SleepNight.isFinished(h(6.0), h(6.5), 6, background = true))
        assertTrue(SleepNight.isFinished(h(6.0), h(7.0), 7, background = true))
    }

    @Test fun `현지 시각과 휴대폰 시각`() {
        val s = SessionItem(time = "23:30", timezone = "Asia/Kuala_Lumpur")
        assertEquals("23:30 현지 (내 폰 12/24 00:30)", s.timeLabel("2026-12-23", ZoneId.of("Asia/Seoul")))
        assertEquals("23:30", s.timeLabel("2026-12-23", ZoneId.of("Asia/Singapore")))
        assertEquals("18:00", SessionItem(time = "18:00").timeLabel("2026-12-23"))
        assertNull(SessionItem(timezone = "Asia/Seoul").timeLabel("2026-12-23"))
    }

    @Test fun `수면 표기`() {
        assertEquals("7시간 30분", formatSleep(7.5)); assertEquals("7시간", formatSleep(7.0)); assertEquals("45분", formatSleep(0.75))
    }

    private val head = "\"Name\",\"Total Duration\",\"Total Player Load\",\"Total Distance (m)\",\"Velocity Band 5 Total Distance (m)\",\"Velocity Band 6 Total Distance (m)\",\"RHIE Total Bouts\""

    @Test fun `Catapult CSV`() {
        val r = GpsCsvParser.parse("\uFEFF$head\r\n\"(수원)가 나다\",\"90\",\"512.5\",\"10,234.5\",\"600\",\"\",\"4\"\r\n\"Average\",1,1,1,1,1,1\r\n")
        assertEquals(1, r.sessions.size); assertEquals(1, r.skippedRows); assertEquals(6, r.metricCount)
        val s = r.sessions[0]
        assertEquals("가나다", s.noSpaceName); assertEquals(10234.5, s.totalDistanceM!!, 0.001); assertNull(s.values["sprint_distance_m"])
        assertEquals("4", s.payload("match")["rhie_bouts"].toString())
        assertEquals("p2", matchPlayer(s, listOf(RosterPlayer("p1"), RosterPlayer("p2", "가 나다"))))
        assertNull(matchPlayer(s, listOf(RosterPlayer("p1"), RosterPlayer("p3", "라마바"))))
        assertThrows(GpsCsvParser.ParseException::class.java) { GpsCsvParser.parse("a,b\n1,2") }
        assertEquals("가나다", GpsCsvParser.parse("$head\n가나다,1,1,1,1,1,1".toByteArray(charset("MS949"))).sessions[0].noSpaceName)
    }

    @Test fun `차트 가로축은 빠진 날 없이 달력 날짜`() {
        val d = TrendMath.dates("2027-01-02", 7).map { it.toString() }
        assertEquals(listOf("2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"), d)
        assertEquals("토", TrendMath.weekday(TrendMath.dates("2027-01-02", 7).last()))
    }

    @Test fun `차트 눈금은 값을 모두 담고 떨어지는 숫자`() {
        assertEquals(listOf(0.0, 4000.0, 8000.0, 12000.0), TrendMath.ticks(listOf(10234.0, 4100.0), true, null))
        assertEquals(listOf(0.0, 5.0, 10.0), TrendMath.ticks(listOf(3.0), true, 10.0))
        for (v in listOf(listOf(70.2), listOf(52.0, 78.0), listOf(28.4, 31.9), listOf(50.0, 50.0), listOf(0.0))) for (zero in listOf(true, false)) {
            val t = TrendMath.ticks(v, zero, null)
            assertTrue("$v $t", t.first() <= v.min() && t.last() >= v.max() && t.last() > t.first() && t.size in 2..5)
        }
    }

    @Test fun `훈련 시간은 개인 선수에게, 그 시간대 GPS 시간이 없을 때만 묻는다`() {
        val ask = { t: String?, g: List<GpsPeriod>?, p: String? -> SessionTime.shouldAsk(t, g, p) }
        assertTrue(ask("personal", null, "morning"))
        assertTrue(ask("personal", listOf(GpsPeriod("afternoon", 80.0)), "morning"))
        assertTrue(ask("personal", listOf(GpsPeriod("morning", null)), "morning"))
        assertFalse(ask("personal", listOf(GpsPeriod("morning", 80.0)), "morning"))
        assertFalse(ask("personal", listOf(GpsPeriod(null, 80.0)), "morning"))
        assertFalse(ask("personal", null, null))
        assertFalse(ask("mu16", null, "morning"))
        assertFalse(ask(null, null, "morning"))
    }

    @Test fun `세션 저장 내용 - 시간은 고른 경우에만 담는다`() {
        val load = { d: Int? -> SessionInputService.payload(SessionPeriod.AFTERNOON, 7, null, d)["internal_load"].toString() }
        assertEquals("""{"rpe":7,"session_period":"afternoon","duration_min":85}""", load(85))
        assertEquals("""{"rpe":7,"session_period":"afternoon"}""", load(null))
    }

    @Test fun `화면 문구에 서버 코드와 영어가 나오지 않는다`() {
        val f = "대신할 문구"
        assertEquals("이미 등록된 일정입니다.", UserText.clean("""서버 오류: {"code":"P0001","message":"이미 등록된 일정입니다.","hint":null}""", f))
        assertEquals("통증 부위를 골라 주세요.", UserText.clean("invalid_pain: 통증 부위를 골라 주세요.", f))
        assertEquals("보낼 데이터가 없습니다.", UserText.clean("보낼 데이터가 없습니다.", f))
        for (raw in listOf(null, "", "not_a_player", "not_a_player: ", "Unable to resolve host", "status 500 {}", "네트워크 오류: 타임아웃", "응답 해석 실패: x",
            """서버 오류 (400): {"message":"permission denied for table x"}""", "작업을 완료할 수 없습니다. (com.apple.healthkit 오류 5.)", "이미지 업로드 실패: status 400 x"))
            assertEquals("$raw", f, UserText.clean(raw, f))
        assertEquals("이메일 또는 비밀번호가 맞지 않아요.", UserText.auth("Invalid login credentials", f))
        assertEquals("이미 가입된 이메일이에요. 로그인해 주세요.", UserText.auth("User already registered", f))
        assertEquals(f, UserText.auth("Database error saving new user", f))
    }

    @Test fun `생년월일은 실제로 있는 지난 날짜만`() {
        assertEquals("2004-02-29", birthdateOf(2004, 2, 29).toString())
        assertNull(birthdateOf(2005, 2, 29)); assertNull(birthdateOf(2005, null, 1)); assertNull(birthdateOf(2999, 1, 1))
    }

    @Test fun `오늘 안내는 답이 있을 때만 상태를 말한다`() {
        fun title(t: TodayInput?) = selfHint(t).title
        val none = "아직 오늘 컨디션을 입력하지 않았어요"
        assertEquals(none, title(null)); assertEquals(none, title(TodayInput(hrv = 80.0, sleep = 8.0)))
        assertEquals("오늘 입력 완료", title(TodayInput(wellness_fatigue = 9.0, wellness_soreness = 9.0, hrv = 20.0)))
        assertEquals("수면 부족", title(TodayInput(wellness_fatigue = 9.0, sleep = 5.5)))
        assertEquals("통증 기록 있음", title(TodayInput(wellness_fatigue = 9.0, injury_reported = true)))
    }

    private val themes = kotlinx.serialization.json.Json.parseToJsonElement(java.io.File("../../../qa/fixtures/app-theme.json").readText()).jsonArray.map { it.jsonObject }

    @Test fun `구단 테마 색은 기준표와 같다`() {
        assertTrue(themes.size >= 8)
        for (row in themes) {
            val p = Palette.of(row["theme"] as? JsonObject); val name = row["name"].toString()
            val mine = mapOf("page" to p.page, "card" to p.card, "input" to p.input, "text" to p.text, "muted" to p.muted, "topbar" to p.topbar, "topbarText" to p.topbarText,
                "topbarLine" to p.topbarLine, "accent" to p.accent, "onAccent" to p.onAccent, "link" to p.link, "danger" to p.danger, "warn" to p.warn, "good" to p.good, "info" to p.info)
            assertEquals(name, row["palette"]!!.jsonObject.mapValues { it.value.jsonPrimitive.content }, mine)
            row["chart"]!!.jsonObject.forEach { (c, want) -> assertEquals("$name $c", want.jsonPrimitive.content, p.visible(c)) }
        }
    }
}
