package com.sitng13.strivesync

import com.sitng13.strivesync.config.Server
import com.sitng13.strivesync.signup.InviteAnswer
import com.sitng13.strivesync.signup.InviteMatch
import com.sitng13.strivesync.signup.InviteResult
import com.sitng13.strivesync.signup.InviteRule
import com.sitng13.strivesync.center.CenterMessage
import com.sitng13.strivesync.center.CenterDay
import com.sitng13.strivesync.center.CenterItem
import com.sitng13.strivesync.center.CenterPlan
import com.sitng13.strivesync.center.CenterText
import com.sitng13.strivesync.center.CenterToday
import com.sitng13.strivesync.coach.GpsCsvParser
import com.sitng13.strivesync.consent.ConsentDoc
import com.sitng13.strivesync.consent.ConsentRule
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
import com.sitng13.strivesync.ui.birthdateOf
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
    @Test fun `운동 요청 예시는 적던 글 뒤에 한 번만 붙는다`() {
        val a = com.sitng13.strivesync.center.CenterAsk
        assertEquals("코어 20분", a.adding("코어 20분", "  ")); assertEquals("집에서, 코어 20분", a.adding("코어 20분", "집에서 ")); assertEquals("코어 20분 할래요", a.adding("코어 20분", "코어 20분 할래요"))
        assertEquals(200, a.adding("코어 20분", "가".repeat(199)).length)
        assertTrue(a.detail(null).startsWith("하고 싶은")); assertTrue(a.detail(com.sitng13.strivesync.center.CenterRequest("1", "가", "closed", "")).startsWith("코치가 요청을 확인"))
    }

    @Test fun `동의 - 만 14세 생일부터 되고 필수만 세어 남은 수를 알려준다`() {
        val today = java.time.LocalDate.of(2026, 12, 29)
        assertFalse(ConsentRule.under14(java.time.LocalDate.of(2012, 12, 29), today)); assertTrue(ConsentRule.under14(java.time.LocalDate.of(2012, 12, 30), today))
        val docs = listOf("info", "health", "staff").map { ConsentDoc(it, 1, true, it) } + ConsentDoc("ai", 1, false, "ai")
        assertEquals("필수 항목 3개가 남았어요", ConsentRule.hint(docs, mapOf("ai" to true))); assertEquals(3, ConsentRule.left(docs, mapOf("ai" to true)))
        val must = mapOf("info" to true, "health" to true, "staff" to true)
        assertEquals("선택 항목은 동의하지 않아도 됩니다", ConsentRule.hint(docs, must)); assertEquals(0, ConsentRule.left(docs, must))
        assertEquals("모두 확인했어요", ConsentRule.hint(docs, must + ("ai" to true))); assertEquals("모두 확인했어요", ConsentRule.hint(docs.dropLast(1), must))
    }

    @Test fun `센터 운동 세트는 코치 화면과 같은 글로 보인다`() {
        assertEquals("82.5kg × 5회 × 2세트", CenterText.sets(listOf(listOf(82.5, 5.0), listOf(82.5, 5.0)), "kg"))
        assertEquals("2세트, 최고 85kg 5회", CenterText.sets(listOf(listOf(82.5, 5.0), listOf(85.0, 5.0)), "kg"))
        assertEquals("15분", CenterText.sets(listOf(listOf(15.0, null)), "min"))
        assertEquals("2세트, 최고 20m 3.32초", CenterText.sets(listOf(listOf(20.0, 3.4), listOf(20.0, 3.32)), "run"))
        assertEquals("10회 × 1세트", CenterText.sets(listOf(listOf(10.0, null)), "reps")); assertEquals("", CenterText.sets(emptyList(), "kg"))
    }

    @Test fun `센터 운동을 크게 볼 때의 값과 영상`() {
        val kg = CenterItem("힙 쓰러스트", "kg", listOf(listOf(80.0, 8.0), listOf(80.0, 8.0)), "엉덩이를 올립니다.", "barbell hip thrust").rx
        assertEquals(listOf("2세트", "80kg × 8회", "", "엉덩이를 올립니다."), listOf(kg.sets, kg.amount, kg.detail, kg.note))
        assertEquals("https://www.youtube.com/results?search_query=barbell+hip+thrust", kg.videoUrl)
        val mixed = CenterItem("힙 쓰러스트", "kg", listOf(listOf(80.0, 8.0), listOf(null, 6.0))).rx
        assertNull(mixed.amount); assertEquals("1세트 80kg × 8회 · 2세트 6회", mixed.detail); assertNull(mixed.note)
        assertTrue(mixed.videoUrl!!.contains(java.net.URLEncoder.encode("힙 쓰러스트 운동 자세", "UTF-8")))
        val min = CenterItem("누워서 복식 호흡", "min", listOf(listOf(3.0, null))).rx
        assertNull(min.sets); assertEquals("3분", min.amount)
        val none = CenterItem("플랭크", "time").rx; assertNull(none.sets); assertNull(none.amount); assertEquals("", none.detail)
    }

    @Test fun `한 주 일정의 지난주와 같게, 경기 이름`() {
        val days = listOf(CenterDay("2030-01-08", CenterPlan.NONE, other_id = "o9", lesson = "16:00"), CenterDay("2030-01-09"), CenterDay("2030-01-10"))
        val last = listOf(CenterDay("2030-01-01", CenterPlan.OTHER, title = "학교 시험", other_id = "o1"), CenterDay("2030-01-02", CenterPlan.MATCH, time = "14:00", home_away = "home", opponent = "가상고"), CenterDay("2030-01-03"))
        assertEquals(listOf(CenterDay("2030-01-08", CenterPlan.OTHER, title = "학교 시험", other_id = "o9", lesson = "16:00"), CenterDay("2030-01-09", CenterPlan.MATCH), CenterDay("2030-01-10")), CenterDay.shifted(days, last))
        assertNull(CenterDay.shifted(days, days.map { CenterDay(it.date) })); assertTrue(CenterDay("2030-01-08", CenterPlan.OTHER, title = "  ").missingTitle)
        fun name(o: String?, h: String?, c: Boolean) = com.sitng13.strivesync.schedule.SessionItem(kind = "match", opponent = o, home_away = h).matchName(c)
        assertEquals(listOf("경기 · 원정", "vs 가상고 · 홈", "경기", "vs 상대 미정", null), listOf(name("상대 미정", "away", true), name("가상고", "home", true), name("상대 미정", null, true), name("상대 미정", "away", false), name(null, "home", true)))
    }

    @Test fun `센터에서 받은 것은 오늘 것만, 없으면 답하지 않은 마지막 것`() {
        fun m(id: String, at: String, kind: String = "note", reply: String? = null) = CenterMessage(id, kind, "글", at, reply)
        fun ids(vararg x: CenterMessage) = CenterText.visible(CenterToday("2026-12-28", false, x.toList())).map { it.id }
        assertEquals(listOf("a"), ids(m("a", "2026-12-27T15:30:00.5+00:00"), m("b", "2026-12-27T14:59:00+00:00")))   // 한국 0시 30분 = 오늘
        assertEquals(listOf("b"), ids(m("b", "2026-12-26T03:00:00+00:00")))
        assertEquals(emptyList<String>(), ids(m("b", "2026-12-26T03:00:00+00:00", reply = "ok"), m("c", "2026-12-25T03:00:00+00:00")))
        assertEquals(emptyList<String>(), ids(m("p", "2026-12-26T03:00:00+00:00", "plan_request")))                   // 지난 일정 부탁은 남기지 않는다
    }

    @Test fun `옛 로그인 정보는 구단 서버로 읽는다`() {
        val j = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }
        val old = j.decodeFromString<com.sitng13.strivesync.auth.AuthSession>("""{"accessToken":"a","refreshToken":"b","expiresAt":1,"userId":"u","email":"e"}""")
        assertEquals(Server.CLUB, Server.of(old.server)); assertEquals(Server.CENTER, Server.of("center")); assertEquals(Server.CLUB, Server.of(null))
        assertNotEquals(Server.CLUB.url, Server.CENTER.url); assertNotEquals(Server.CLUB.anonKey, Server.CENTER.anonKey)
    }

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

    @Test fun `훈련 시간은 센터 회원과 개인 선수에게, 그 시간대 GPS 시간이 없을 때만 묻는다`() {
        val ask = { t: String?, g: List<GpsPeriod>?, p: String? -> SessionTime.shouldAsk(t, false, g, p) }
        val member = { g: List<GpsPeriod>?, p: String? -> SessionTime.shouldAsk("shlab", true, g, p) }
        assertTrue(member(null, "afternoon"))
        assertTrue(member(listOf(GpsPeriod("morning", 80.0)), "afternoon"))
        assertFalse(member(listOf(GpsPeriod("afternoon", 80.0)), "afternoon"))
        assertFalse(member(null, null))
        assertFalse(ask("shlab", null, "afternoon"))   // 구단 서버라면 묻지 않는다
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

    @Test fun `일정 한 주와 하루 표시는 기준표와 같다`() {
        val t = kotlinx.serialization.json.Json.parseToJsonElement(java.io.File("../../../qa/fixtures/app-week.json").readText()).jsonObject
        fun kotlinx.serialization.json.JsonElement?.text() = this?.takeIf { it !is kotlinx.serialization.json.JsonNull }?.jsonPrimitive?.content
        for (r in t["start"]!!.jsonArray.map { it.jsonArray }) {
            val got = com.sitng13.strivesync.schedule.WeekRule.start(java.time.LocalDate.parse(r[0].text()), r[1].text()!!.toInt(), r[2].text() == "true")
            assertEquals(r.toString(), r[3].text(), got?.toString())
        }
        for (r in t["month"]!!.jsonArray.map { it.jsonArray }) {
            val m = com.sitng13.strivesync.schedule.WeekRule.month(java.time.LocalDate.parse(r[0].text()), r[1].text()!!.toInt())
            assertEquals(r.toString(), r[2].text() to r[3].jsonArray.map { it.text() }, m.month.toString() to m.starts.map { it.toString() })
        }
        for (r in t["day"]!!.jsonArray.map { it.jsonObject }) {
            val d = com.sitng13.strivesync.schedule.WeekRule.day(r["type"].text()!!, r["sessions"]!!.jsonArray.map { it.jsonArray }.map { it[0].text() to it[1].text() }, r["center"].text() == "true")
            assertEquals(r.toString(), listOf(r["kind"].text(), r["label"].text(), r["read"].text()), listOf(d.kind, d.label, d.read))
        }
    }

    @Test fun `끝난 훈련에만 RPE 를 물어본다`() {
        val seoul = java.time.ZoneId.of("Asia/Seoul")
        fun s(time: String?, kind: String = "training", min: Double? = 60.0, tz: String? = null, rx: Boolean = false) = com.sitng13.strivesync.schedule.SessionItem(
            kind = kind, time = time, duration_min = min, timezone = tz, exercises = if (rx) listOf(com.sitng13.strivesync.schedule.RxExercise(name = "가")) else null)
        fun due(list: List<com.sitng13.strivesync.schedule.SessionItem>, at: String, vararg done: String?) = com.sitng13.strivesync.condition.SessionDue.period(
            list, "2030-01-07", done.map { com.sitng13.strivesync.condition.DoneSession(it, 5.0) }, java.time.LocalDateTime.parse("2030-01-07T$at").atZone(seoul).toInstant(), seoul)
        assertEquals(null, due(listOf(s("10:00")), "10:59")); assertEquals("morning", due(listOf(s("10:00")), "11:00"))
        assertEquals(null, due(listOf(s("10:00")), "12:00", "morning"))
        assertEquals("afternoon", due(listOf(s("10:00"), s("15:00", "match")), "18:00", "morning"))
        assertEquals(null, due(listOf(s("10:00")), "12:00", null as String?))            // 시간대 없이 저장한 기록
        assertEquals(null, due(listOf(s(null), s("09:00", "rest"), s("09:00", rx = true)), "23:00"))
        assertEquals(null, due(listOf(s("10:00", min = null)), "11:29")); assertEquals("morning", due(listOf(s("10:00", min = null)), "11:30"))
        assertEquals("evening", due(listOf(s("16:00"), s("19:30")), "21:00", "afternoon"))   // 오후를 넣어도 야간은 따로 묻는다
        assertEquals(null, due(listOf(s("16:00"), s("19:30")), "21:00", "afternoon", "evening"))
        assertEquals("afternoon", due(listOf(s("16:00"), s("19:30")), "21:00", "evening"))
        assertEquals(null, due(listOf(s("19:00")), "21:00", "afternoon")); assertEquals(null, due(listOf(s("17:30")), "21:00", "evening"))   // 하나뿐이면 어느 쪽으로 넣어도 된다
        assertEquals("afternoon", due(listOf(s("18:59")), "21:00", "morning"))
        assertEquals("evening", due(listOf(s("19:00")), "21:00", "morning")); assertEquals("야간", com.sitng13.strivesync.condition.SessionDue.name("evening"))
        assertEquals("""{"rpe":4,"session_period":"evening"}""", SessionInputService.payload(SessionPeriod.EVENING, 4, null, null)["internal_load"].toString())
        assertEquals(null, due(listOf(s("10:00", tz = "Asia/Kuala_Lumpur")), "11:30")); assertEquals("morning", due(listOf(s("10:00", tz = "Asia/Kuala_Lumpur")), "12:00"))
    }

    @Test fun `초대 코드 답을 합친다`() {
        val brand = com.sitng13.strivesync.theme.TeamBrand("가상FC")
        val club = InviteAnswer.Match(InviteMatch(Server.CLUB, "yfc", "YFC", brand)); val center = InviteAnswer.Match(InviteMatch(Server.CENTER, "lab", "LAB", brand))
        val none = InviteAnswer.Refused("invalid_code"); val off = InviteAnswer.Unreachable
        fun text(vararg a: InviteAnswer, account: Server? = null) = (InviteRule.decide(a.toList(), account) as InviteResult.Fail).text
        assertEquals(club.match, (InviteRule.decide(listOf(club, off)) as InviteResult.Found).match)
        assertEquals(2, (InviteRule.decide(listOf(club, center)) as InviteResult.Choose).matches.size)
        assertEquals(club.match, (InviteRule.decide(listOf(club, center), Server.CLUB) as InviteResult.Found).match)
        assertEquals(InviteRule.INVALID, text(none, none)); assertEquals(InviteRule.UNREACHABLE, text(none, off)); assertEquals(InviteRule.UNREACHABLE, text(none, InviteAnswer.Refused("unknown")))
        assertTrue(text(none, InviteAnswer.Refused("code_exhausted")).startsWith("사용 인원이 찬")); assertTrue(text(InviteAnswer.Refused("expired_code"), off).startsWith("기한이 지난"))
        assertTrue(text(none, center, account = Server.CLUB).startsWith("센터 코드입니다"))
        assertEquals("가상FC로 가입됩니다", InviteRule.joins("가상FC", false)); assertEquals("서울로 가입됩니다", InviteRule.joins("서울", false)); assertEquals("대전으로 가입됩니다", InviteRule.joins("대전", false))
        assertEquals("SH LAB 센터로 가입됩니다", InviteRule.joins("SH LAB", true)); assertEquals("강남센터로 가입됩니다", InviteRule.joins("강남센터", true))
    }

    // ───── 훈련 데이터 ─────
    private val td get() = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }.decodeFromString<com.sitng13.strivesync.stats.TrainingData>(java.io.File("../../../qa/fixtures/app-training.json").readText())

    @Test fun `훈련 데이터의 나눈 값과 글자`() {
        val R = com.sitng13.strivesync.stats.TrainingRule; val M = com.sitng13.strivesync.stats.TrainingMetric.TD; val day = td.day!!
        assertEquals(listOf("morning" to 3120.0, "afternoon" to 5840.0), M.parts(day)); assertEquals("3,120 + 5,840", R.split(M.parts(day)))
        assertEquals(listOf<Pair<String?, Double>>(null to 8960.0), M.parts(day.copy(gps = day.gps.map { it.copy(period = null) })))   // 시간대를 모르면 한 색
        assertEquals("오전 + 오후 · 138분", R.head(day)); assertEquals("오전 · 56분", R.head(day.copy(gps = day.gps.take(1), rpe = emptyList(), mins = 56.0)))
        assertEquals("—", R.value(M, null)); assertEquals("0m", R.value(M, 0.0))
        assertEquals("4주 평균과 같음", R.versus(0.0)); assertEquals("4주 평균 대비 ⬆ 7%", R.versus(7.0)); assertEquals("4주 평균 대비 ⬇ 12%", R.versus(-12.0)); assertNull(R.versus(null))
    }

    @Test fun `오전 색은 구단 강조색과 겹치지 않는다`() {
        val R = com.sitng13.strivesync.stats.TrainingRule
        assertEquals("#3b82f6", R.morning("#a3e635")); assertEquals("#f97316", R.morning("#2563eb")); assertEquals("#14b8a6", R.evening("#9333ea"))
    }

    @Test fun `알림에서 온 값은 종류와 날짜가 맞을 때만 쓴다`() {
        val S = com.sitng13.strivesync.stats.TrainingService
        assertEquals("2027-01-02", S.pushDate("training", "2027-01-02"))
        listOf("coach_message" to "2027-01-02", "training" to "어제", "training" to null, null to "2027-01-02").forEach { (k, d) -> assertNull(S.pushDate(k, d)) }
    }
}
