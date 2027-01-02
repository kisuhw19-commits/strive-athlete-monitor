package com.sitng13.strivesync

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import com.sitng13.strivesync.coach.GpsCsvParser
import com.sitng13.strivesync.config.Server
import com.sitng13.strivesync.consent.ConsentDoc
import com.sitng13.strivesync.consent.ConsentService
import com.sitng13.strivesync.coach.TeamRosterService
import com.sitng13.strivesync.net.SupabaseRpc
import com.sitng13.strivesync.schedule.ScheduleService
import com.sitng13.strivesync.stats.DayPoint
import com.sitng13.strivesync.stats.GpsPeriod
import com.sitng13.strivesync.stats.PlayerInfo
import com.sitng13.strivesync.stats.PlayerStats
import com.sitng13.strivesync.stats.TodayInput
import com.sitng13.strivesync.theme.TeamBrand
import com.sitng13.strivesync.ui.*
import com.sitng13.strivesync.whoop.WhoopService
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.LocalDate

/** 화면을 실제로 그리고 눌러 본다. 서버 대신 정해 둔 답을 쓴다. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-xhdpi")
class ScreenTest {
    @get:Rule val ui = createAndroidComposeRule<ComponentActivity>()
    private lateinit var app: StriveSyncApp
    private val sent = mutableListOf<Pair<String, JsonObject>>()
    private var failFile = false
    private var failReply = false
    private var whoopOn = true
    private var whoopLink = """{"ok":true,"state":"x"}"""
    private var centerToday = """{"date":"2026-12-20","acked":true,"messages":[]}"""
    private var centerRequest = "null"
    private var failAsk = false
    private var trainingReply: (String?) -> String = { """{"ok":false,"error":"no_player_mapping"}""" }
    private var thursday = "[]"
    private var weekReply: ((JsonObject) -> String)? = null
    private var brand = TeamBrand()
    private var conditionReply = 200 to """{"ok":true,"state":"no_answer","sessions":[]}"""
    private var centerWeek: (JsonObject) -> String = { b -> weekRows()(b) }
    private var passwordReply = 200 to """{"ok":true}"""

    private val invites = mutableMapOf<Server, Pair<Int, String>>()
    private val noCode = 200 to """{"ok":false,"error":"invalid_code"}"""
    private fun team(id: String, name: String) = 200 to """{"ok":true,"team_id":"$id","team_name":"$name","brand_name":null,"logo_url":null,"theme":null,"age_group":"${id.uppercase()}"}"""
    private val consentReplies = mutableMapOf<String, Pair<Int, String>>()
    private fun status(needs: Boolean, ai: Boolean = false, birth: Boolean = false) =
        """{"ok":true,"needs_consent":$needs,"needs_birthdate":$birth,"items":[{"item":"info","required":true,"version":1,"agreed":${!needs}},{"item":"ai","required":false,"version":3,"agreed":$ai}]}"""
    private val docsReply = 200 to """{"ok":true,"audience":"club","items":[
        {"item":"info","version":1,"required":true,"title":"개인정보 수집·이용","summary":"이름, 생년월일, 이메일, 일정 등","body":[{"k":"쓰는 목적","v":"본인 확인, 선수 관리"}]},
        {"item":"health","version":2,"required":true,"title":"건강정보 수집·이용","summary":"컨디션, 통증·부상, 수면, 심박, 체중, 훈련 기록","body":[{"k":"모으는 정보","v":"피로도, 근육통"}]},
        {"item":"staff","version":1,"required":true,"title":"소속 팀 스태프 열람","summary":"코치진, 구단 관계자, 의무 트레이너가 봅니다","body":[]},
        {"item":"ai","version":3,"required":false,"title":"AI 분석 이용","summary":"코치가 AI를 쓸 때 기록이 미국으로 전송됩니다","body":[{"k":"받는 곳","v":"Anthropic (미국)"}]}]}"""

    @Before fun setup() {
        app = StriveSyncApp.instance
        val fake = object : SupabaseRpc(app.auth) {
            override suspend fun rpc(name: String, body: JsonObject): String {
                sent += name to body
                return when (name) {
                    "get_my_training" -> trainingReply(body["p_date"]?.jsonPrimitive?.content)
                    "get_my_week_schedule" -> weekReply?.invoke(body) ?: fromStart(body, """{"ok":true,"week_start":"2026-12-20","week_end":"2026-12-26","today":"2026-12-23","days":[
                        {"date":"2026-12-20","dow":"sun","type":"rest","sessions":[]},
                        {"date":"2026-12-21","dow":"mon","type":"recovery","sessions":[]},{"date":"2026-12-22","dow":"tue","type":"rest","sessions":[]},
                        {"date":"2026-12-23","dow":"wed","type":"training","sessions":[{"kind":"training","time":"10:00","title":"기술 훈련","venue":"구장","duration_min":90,"planned_rpe":6,"timezone":null,"log_paths":["t/a.jpg","t/b.jpg"],"extra":1},{"kind":"training","title":"일지 없는 훈련","log_paths":[]}]},
                        {"date":"2026-12-24","dow":"thu","type":"other","sessions":$thursday},{"date":"2026-12-25","dow":"fri","type":"rest","sessions":[]},{"date":"2026-12-26","dow":"sat","type":"match","sessions":[]}]}""")
                    "is_my_whoop_connected" -> if (whoopOn) """{"ok":true,"connected":true,"last_pull_at":"2026-12-23T08:00:00Z"}""" else """{"ok":true,"connected":false}"""
                    "start_my_whoop_link" -> whoopLink
                    "get_team_roster" -> """{"ok":true,"players":[{"id":"p1","display_name":"가나다"},{"id":"p2","display_name":"라마바"}]}"""
                    "center_my_today" -> centerToday
                    "center_my_week" -> centerWeek(body)
                    "get_my_workout_request" -> centerRequest
                    "request_workout" -> { if (failAsk) throw RpcException("이미 보낸 요청이 있습니다. 코치가 확인하면 운동이 옵니다."); centerRequest = """{"id":"q1","body":"상체 위주로 30분","status":"open","created_at":"2026-12-20T01:00:00+00:00"}"""; centerRequest }
                    "cancel_workout_request" -> { centerRequest = "null"; "" }
                    "center_my_lessons" -> """[{"id":"w9","date":"2026-12-18","channel":"lesson","items":[{"name":"트랩바 데드리프트","kind":"kg","sets":[[82.5,5],[85,5]]}]}]"""
                    "center_reply" -> { if (failReply) throw RpcException("코치가 취소한 내용입니다."); "" }
                    else -> """{"ok":true}"""
                }
            }
            override suspend fun file(bucket: String, path: String): ByteArray {
                if (failFile) throw RpcException("파일을 불러오지 못했습니다 (400).")
                assertEquals("training-logs", bucket)
                val b = android.graphics.Bitmap.createBitmap(120, 90, android.graphics.Bitmap.Config.ARGB_8888).apply { eraseColor(android.graphics.Color.WHITE) }
                return java.io.ByteArrayOutputStream().also { b.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray()
            }
            override suspend fun call(name: String, body: JsonObject, anon: Boolean): Pair<Int, String> { sent += name to body; return consentReplies[name] ?: (404 to "{}") }
            override suspend fun ask(server: Server, name: String, body: JsonObject): Pair<Int, String> { sent += "$name ${server.key}" to body; return invites[server] ?: throw java.io.IOException("offline") }
            override suspend fun function(name: String, body: JsonObject): Pair<Int, String> { sent += name to body; return if (name == "my-condition") conditionReply else passwordReply }
        }
        app.rpc = fake
        app.center = com.sitng13.strivesync.center.CenterService(fake)
        Server.CLUB.let { com.sitng13.strivesync.config.Config.server = it }
        app.schedule = ScheduleService(fake)
        app.whoop = WhoopService(app.auth, fake)
        app.condition = com.sitng13.strivesync.condition.ConditionService(fake)
        app.training = com.sitng13.strivesync.stats.TrainingService(fake)
        app.getSharedPreferences("ui", 0).edit().putBoolean("tabGuideSeen", true).commit()
        app.roster = TeamRosterService(app, fake)
    }

    private fun waitFor(text: String) = ui.waitUntil(10_000) { ui.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty() }

    @Test fun `로그인 화면이 뜬다`() {
        ui.setContent { RootScreen(app) }
        waitFor("담당 코치에게 초기화")
    }

    @Test fun `웰니스는 세 문항을 모두 답해야 저장된다`() {
        val s = WellnessFormState()
        ui.setContent { Column(Modifier.verticalScroll(rememberScrollState())) { WellnessForm(app, s) } }
        fun save() = ui.onNodeWithText("✓ 컨디션 저장").performScrollTo()
        save().assertIsNotEnabled()
        ui.onAllNodesWithText("3")[0].performScrollTo().performClick()
        ui.onAllNodesWithText("4")[1].performScrollTo().performClick()
        assertEquals(3, s.fatigue); assertEquals(4, s.soreness)
        ui.onNodeWithText("있음").performScrollTo().performClick()
        save().assertIsNotEnabled()
        ui.onNodeWithText("햄스트링").performScrollTo().performClick()
        save().assertIsNotEnabled()
        ui.onNode(hasSetTextAction()).performScrollTo().performTextInput("뛸 때 당김")
        save().assertIsEnabled()
        ui.onNodeWithText("없음").performScrollTo().performClick()
        ui.onNodeWithText("햄스트링").assertDoesNotExist()
        save().assertIsEnabled()
        ui.onNodeWithText("수면 시간 선택").performScrollTo().performClick()
        ui.onNodeWithText("실제로 잔 시간").assertExists()
        ui.onNodeWithText("확인").performClick()
        ui.onNodeWithText("7시간").assertExists()
        ui.onNodeWithText("더 입력하기 (체중, 특이사항)").performScrollTo().performClick()
        ui.onNodeWithText("체중 (kg)").assertExists()
    }

    @Test fun `주간 일정과 일정 추가`() {
        ui.setContent { Column(Modifier.verticalScroll(rememberScrollState())) { WeekScheduleSection(app, 0) } }
        waitFor("10:00  기술 훈련"); ui.onNodeWithText("90분 · 계획 RPE 6").assertExists()
        ui.onNodeWithText("+ 일정 추가").performClick()
        ui.onNodeWithText("저장").assertIsNotEnabled()
        ui.onNodeWithText("제목 (예: 웨이트, 러닝)").performTextInput("웨이트")
        ui.onNodeWithText("저장").performScrollTo().performClick()
        ui.waitUntil(5_000) { sent.any { it.first == "submit_my_schedule" } }
        val body = sent.last { it.first == "submit_my_schedule" }.second.toString()
        assertTrue(body, body.contains("\"p_date\":\"2026-12-23\"") && body.contains("웨이트") && body.contains("training"))
    }

    private val rx = """[{"kind":"training","title":"경기 전날 활성화","is_individual":true,"player_note":"가급적 오전에","description":"한 덩어리 글","exercises":[
        {"name":"World's Greatest Stretch","sets":"1세트","amount":"5회","side":"양쪽","load":"맨몸, 천천히","note":"발목, 고관절, 흉추 순으로 열어 줍니다.","images":["PHOTO0","PHOTO1"],"video_id":null,"video_query":"world greatest stretch"},
        {"name":"Side Plank","sets":"2세트","amount":"20초","side":"왼쪽","load":null,"note":null,"images":["file:///없는사진.jpg"],"video_id":"abc123"}]}]"""

    @Test fun `보강 처방은 운동마다 나누고 누르면 크게 보인다`() {
        thursday = rx
        ui.setContent { AppTheme(brand) { Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp)) { WeekScheduleSection(app, 0) } } }
        waitFor("2026년 12월"); waitFor("24"); ui.onNodeWithText("24").performClick()
        waitFor("가급적 오전에"); ui.onNodeWithText("한 덩어리 글").assertDoesNotExist()
        ui.onNodeWithText("1세트 × 5회").assertExists(); ui.onNodeWithText("양쪽 · 맨몸, 천천히").assertExists()
        ui.onNodeWithText("왼쪽").assertExists()
        save("rx-list")
        ui.onNodeWithText("Side Plank").performScrollTo().performClick()     // 누른 운동부터 열린다
        waitFor("2 / 2"); ui.onNodeWithText("20초").assertExists(); ui.onNodeWithText("마지막 운동입니다").assertExists()
        ui.onNodeWithText("이전").performClick(); waitFor("1 / 2"); waitFor("발목, 고관절"); ui.onNodeWithText("다음: Side Plank").assertExists()
        ui.onNodeWithText("다음 운동").performClick(); waitFor("2 / 2")
        // 손으로 밀어도 넘어간다. 오른쪽으로 밀면 앞 운동, 마지막에서 더 밀면 그대로
        ui.onNodeWithText("20초").performTouchInput { swipe(center, center + androidx.compose.ui.geometry.Offset(500f, 0f), 250) }; waitFor("1 / 2"); ui.onNodeWithText("옆으로 밀기 ›").assertExists()
        ui.onNodeWithText("발목, 고관절", substring = true).performTouchInput { swipe(center, center - androidx.compose.ui.geometry.Offset(500f, 0f), 250) }; waitFor("2 / 2"); ui.onNodeWithText("옆으로 밀기 ›").assertDoesNotExist()
        ui.onNodeWithText("20초").performTouchInput { swipe(center, center - androidx.compose.ui.geometry.Offset(500f, 0f), 250) }; ui.waitForIdle(); ui.onNodeWithText("2 / 2").assertExists()
        ui.onNodeWithText("목록으로").performClick(); ui.onNodeWithText("닫기").assertDoesNotExist()
    }

    @Test fun `운동 크게 보기 화면`() {
        val files = listOf(android.graphics.Color.rgb(90, 140, 90), android.graphics.Color.rgb(90, 90, 160)).mapIndexed { i, color ->
            java.io.File(app.cacheDir, "p$i.png").also { f ->
                val b = android.graphics.Bitmap.createBitmap(300, 200, android.graphics.Bitmap.Config.ARGB_8888).apply { eraseColor(color) }
                f.outputStream().use { b.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
            }
        }
        val json = files.foldIndexed(rx) { i, s, f -> s.replace("PHOTO$i", "file://${f.path}") }
        val list = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }.decodeFromString<List<com.sitng13.strivesync.schedule.SessionItem>>(json)[0].exercises!!
        ui.setContent { AppTheme(brand) { RxExercisePager("경기 전날 활성화", list, 0) {} } }
        ui.onNodeWithText("이전").assertDoesNotExist(); Thread.sleep(1500); ui.waitForIdle(); save("rx-big")
        ui.onNodeWithContentDescription("World's Greatest Stretch 동작 사진").assertExists(); ui.onNodeWithText("참고 사진").assertExists()
        ui.onNodeWithText("유튜브에서 영상 찾기").performScrollTo().performClick()
        val opened = org.robolectric.Shadows.shadowOf(ui.activity).nextStartedActivity
        assertEquals("https://www.youtube.com/results?search_query=world+greatest+stretch", opened.dataString)
        ui.onNodeWithText("다음 운동").performClick(); waitFor("2 / 2"); ui.onNodeWithText("동작 영상 보기").assertExists()
        ui.waitUntil(10_000) { ui.onAllNodesWithContentDescription("Side Plank 동작 사진").fetchSemanticsNodes().isEmpty() }   // 못 불러온 사진은 자리도 없다
    }

    @Test fun `훈련일지 보기`() {
        ui.setContent { Column(Modifier.verticalScroll(rememberScrollState())) { WeekScheduleSection(app, 0) } }
        waitFor("10:00  기술 훈련")
        ui.onAllNodesWithText("훈련일지 보기", substring = true).assertCountEquals(1) // 사진이 없는 훈련에는 버튼이 없다
        failFile = true
        ui.onNodeWithText("훈련일지 보기 (2장)").performScrollTo().performClick()
        waitFor("파일을 불러오지 못했습니다"); failFile = false
        ui.onNodeWithText("다시 시도").performClick()
        ui.waitUntil(10_000) { ui.onAllNodesWithContentDescription("훈련일지 사진").fetchSemanticsNodes().isNotEmpty() }
        ui.onNodeWithText("기술 훈련 1/2").assertExists()
        ui.onAllNodesWithContentDescription("훈련일지 사진")[0].performTouchInput { swipeLeft() }
        waitFor("기술 훈련 2/2")
        ui.onNodeWithText("닫기").performClick(); ui.onNodeWithText("닫기").assertDoesNotExist()
    }

    @Test fun `비밀번호 변경`() {
        var closed = false
        ui.setContent { PasswordChangeScreen(app, forced = false, onClose = { closed = true }) }
        fun type(label: String, v: String) = ui.onNodeWithText(label).performTextReplacement(v)
        type("현재 비밀번호", "before-pass"); type("새 비밀번호 (8자 이상)", "after-pass"); type("새 비밀번호 확인", "different")
        ui.onNodeWithText("변경").performClick()
        waitFor("서로 다릅니다"); assertTrue(sent.isEmpty())
        ui.onAllNodes(hasSetTextAction())[2].performTextReplacement("after-pass")
        passwordReply = 400 to """{"ok":false,"message":"현재 비밀번호가 맞지 않습니다."}"""
        ui.onNodeWithText("변경").performClick(); waitFor("현재 비밀번호가 맞지 않습니다.")
        passwordReply = 200 to """{"ok":true}"""
        ui.onNodeWithText("변경").performClick(); waitFor("비밀번호를 바꿨습니다")
        ui.onNodeWithText("확인").performClick(); assertTrue(closed)
    }

    @Test fun `WHOOP 연결은 일회용 번호로 연다`() {
        whoopOn = false; whoopLink = """{"ok":false,"error":"not_a_player"}"""
        ui.setContent { WhoopCard(app) }
        waitFor("WHOOP 연결하기"); ui.onAllNodesWithText("사이트 데이터", substring = true).assertCountEquals(0)
        ui.onNodeWithText("WHOOP 연결하기").performClick(); waitFor("로그인이 필요합니다")
        login()
        ui.onNodeWithText("WHOOP 연결하기").performClick(); waitFor("연결 화면을 열지 못했어요")
        whoopLink = """{"ok":true,"state":"${"0a".repeat(32)}"}"""
        val uri = kotlinx.coroutines.runBlocking { app.whoop.authorizeUri()!! }
        assertEquals("0a".repeat(32), uri.getQueryParameter("state"))
        assertTrue("로그인 값을 넣지 않아 주소가 짧다", uri.toString().length < 500)
        ui.onNodeWithText("WHOOP 연결하기").performClick(); waitFor("사이트 데이터에서 whoop")
    }

    @Test fun `허용 창이 더 나오지 않으면 직접 켜는 방법을 보여 준다`() {
        var opened = 0; var closed = 0
        ui.setContent { HealthHelpDialog(onOpen = { opened++ }, onClose = { closed++ }) }
        waitFor("Health Connect에서 직접 켜 주세요")
        ui.onNodeWithText("모두 허용을 켜고", substring = true).assertExists()
        ui.onNodeWithText("Health Connect 열기").performClick(); ui.onNodeWithText("닫기").performClick()
        assertEquals(1, opened); assertEquals(1, closed)
    }

    @Test fun `동기화 탭과 WHOOP`() {
        ui.setContent { SyncScreen(app) }
        waitFor("WHOOP 연결됨")
        // 해제와 로그아웃은 한 번 더 묻는다
        ui.onNodeWithText("WHOOP 연결 해제").performScrollTo().performClick()
        waitFor("WHOOP 연결을 해제할까요?"); ui.onNodeWithText("취소").performClick()
        assertTrue(sent.none { "disconnect" in it.first })
        ui.onNodeWithText("WHOOP 연결 해제").performClick(); ui.onNodeWithText("연결 해제").performClick()
        ui.waitUntil(5_000) { sent.any { "disconnect" in it.first } }
        ui.onNodeWithText("로그아웃").performScrollTo().performClick()
        waitFor("로그아웃할까요?"); ui.onNodeWithText("취소").performClick()
        ui.onNodeWithText("로그아웃할까요?").assertDoesNotExist()
        ui.onAllNodesWithText("Supabase", substring = true).assertCountEquals(0)
        ui.onNodeWithText("비밀번호 변경").performScrollTo().performClick()
        waitFor("다른 기기에서는 로그아웃")
    }

    @Test fun `코치 화면과 GPS 선수 매칭`() {
        val head = "Name,Total Duration,Total Player Load,Total Distance (m),Velocity Band 5 Total Distance (m),Velocity Band 6 Total Distance (m)"
        val csv = GpsCsvParser.parse("$head\n(팀)가 나다,90,500,10000,600,100\n모르는이름,80,400,9000,500,90")
        var complete = false
        ui.setContent { GpsMatchingScreen(app, csv.sessions, "t", LocalDate.of(2026, 12, 23), "match", null, {}, { complete = true }) }
        waitFor("매칭 1/2명")
        ui.onNodeWithText("건너뛰기").performClick(); ui.onNodeWithText("라마바 (p2)").performClick()
        ui.onNodeWithText("업로드").performClick(); waitFor("성공 2명")
        assertEquals(2, sent.count { it.first == "submit_gps_session" })
        ui.onNodeWithText("완료").performClick(); assertTrue(complete)
    }

    @Test fun `코치 탭`() {
        ui.setContent { CoachTabScreen(app) }
        ui.onNodeWithText("CSV 파일 선택").assertExists()
        ui.onNodeWithText("설정").performClick(); ui.onNodeWithText("비밀번호 변경").assertExists()
    }

    @Test fun `세션 입력과 홈`() {
        var closed = false
        ui.setContent { SessionInputScreen(app, ConditionMode.WELLNESS, { closed = true }) }
        ui.onNodeWithText("🏃 운동 후").performClick(); ui.onNodeWithText("세션 시간대").assertExists()
        ui.onNodeWithContentDescription("뒤로").performClick(); assertTrue(closed)
    }

    private fun stats(today: TodayInput?) = PlayerStats(
        ok = true, today_iso = "2026-12-23", player = PlayerInfo(id = "p-1", display_name = "가상선수", team_id = "t-1", name_english = "KIM GASANG", birthdate = "2008-03-12"),
        today = today, last_7d = listOf(DayPoint("2026-12-23", wellness_fatigue = today?.wellness_fatigue, wellness_soreness = today?.wellness_soreness))
    )
    private val noon = java.time.Instant.parse("2026-12-23T01:30:00Z")   // 한국 10:30, 훈련 중
    private fun openToday(today: TodayInput?, reply: String? = null, now: java.time.Instant = noon, openSchedule: () -> Unit = {}) {
        reply?.let { conditionReply = 200 to it }
        val m = StatsModel { stats(today) }
        ui.setContent { AppTheme(brand) { TodayScreen(app, m, openSchedule) { now } } }
        waitFor("10:00  기술 훈련"); waitFor("가상선수")
    }
    private fun openRecords(today: TodayInput?) {
        val m = StatsModel { stats(today) }
        ui.setContent { AppTheme(brand) { MyStatsScreen(app, m) } }
        waitFor("신체 기록")
    }

    @Test fun `새로고침에 실패해도 보던 기록이 남는다`() {
        var n = 0
        val m = StatsModel { if (++n == 2) throw SupabaseRpc.RpcException("연결 안 됨"); stats(null) }
        ui.setContent { AppTheme(brand) { MyStatsScreen(app, m) } }
        waitFor("신체 기록")
        ui.onNodeWithContentDescription("새로고침").performClick()
        waitFor("새로고침하지 못했어요")
        ui.onNodeWithText("신체 기록").assertExists(); ui.onNodeWithText("기록을 불러오지 못했어요").assertDoesNotExist()
        ui.onNodeWithContentDescription("새로고침").performClick()
        ui.waitUntil(5_000) { ui.onAllNodesWithText("새로고침하지 못했어요", substring = true).fetchSemanticsNodes().isEmpty() }
    }

    @Test fun `오늘 답이 없으면 입력 버튼이 나오고 누르면 입력 화면이 열린다`() {
        openToday(TodayInput(hrv = 20.0, sleep = 5.0))        // 워치 기록만 있는 날
        ui.onNodeWithText("KIM GASANG · 2008.03.12").assertExists()
        waitFor("아직 오늘 컨디션을 입력하지 않았어요"); save("today-empty")
        ui.onAllNodesWithText("좋은 하루", substring = true).assertCountEquals(0)
        ui.onNodeWithText("+ 일정 추가").assertDoesNotExist()
        listOf("p-1", "t-1").forEach { ui.onAllNodesWithText(it, substring = true).assertCountEquals(0) }   // 내부 번호
        ui.onNodeWithText("컨디션 입력하기").performClick(); waitFor("지금 통증이 있나요?")
        ui.onNodeWithContentDescription("뒤로").performClick(); waitFor("아침 컨디션"); ui.onNodeWithText("지금 통증이 있나요?").assertDoesNotExist()
    }

    private val scored = """{"ok":true,"state":"score","score":65,"answers_only":false,"device":"WHOOP","items":[
        {"key":"fatigue","value":5,"usual":3,"score":60},{"key":"soreness","value":6,"usual":3.2,"score":50},{"key":"sleep","value":6.5,"usual":7.1,"score":73},
        {"key":"hrv","value":58,"usual":66,"score":70,"days":2},{"key":"rhr","value":58,"usual":55,"score":71}],"sessions":[{"period":"morning","rpe":7}],"extra":1}"""

    @Test fun `점수와 항목별 이유를 함께 보여준다`() {
        openToday(TodayInput(wellness_fatigue = 6.0, wellness_soreness = 5.0), scored)
        waitFor("80점 = 나의 평소"); ui.onNodeWithText("65", substring = true).assertExists()
        listOf("평소 3", "평소 3.2", "6시간 30분", "2일째 낮음", "58ms", "58회", "평소 55회", "오전 RPE 7", "다시 입력").forEach { ui.onNodeWithText(it).assertExists() }
        listOf("위험", "부상", "훈련 가능").forEach { ui.onAllNodesWithText(it, substring = true).assertCountEquals(0) }
        save("today-score")
    }

    @Test fun `기록이 모자라면 점수 대신 남은 날 수`() {
        openToday(TodayInput(wellness_fatigue = 8.0, wellness_soreness = 8.0), """{"ok":true,"state":"collecting","have":5,"need":14,"remaining":9,"sessions":[]}""")
        waitFor("점수를 보려면 9일 데이터가 더 필요합니다."); ui.onNodeWithText("5 / 14일").assertExists(); ui.onNodeWithText("80점", substring = true).assertDoesNotExist()
        save("today-collect")
    }

    @Test fun `통증이 있으면 점수를 숨기고, 답하지 않았으면 입력할 수 있다`() {
        openToday(null, """{"ok":true,"state":"pain","answered":false,"sessions":[]}""")
        waitFor("통증 확인 먼저"); ui.onNodeWithText("80점", substring = true).assertDoesNotExist()
        ui.onNodeWithText("컨디션 입력하기").assertExists(); save("today-pain")
    }

    @Test fun `점수를 못 읽어도 입력 여부는 보인다`() {
        conditionReply = 500 to "{}"
        openToday(TodayInput(wellness_fatigue = 8.0, wellness_soreness = 8.0))
        waitFor("오늘 입력 완료"); ui.onNodeWithText("점수는 지금 불러오지 못했어요", substring = true).assertExists(); ui.onNodeWithText("다시 입력").assertExists()
    }

    @Test fun `훈련이 끝나면 RPE 를 물어보고 달력 보기는 일정으로 간다`() {
        var moved = false
        java.util.TimeZone.setDefault(java.util.TimeZone.getTimeZone("Asia/Seoul"))
        openToday(null, now = java.time.Instant.parse("2026-12-23T02:31:00Z")) { moved = true }   // 10:00 + 90분 뒤
        waitFor("오전 운동이 끝났어요"); save("today-due")
        ui.onNodeWithText("RPE 입력하기").performScrollTo().performClick(); waitFor("세션 시간대")
        ui.onNodeWithContentDescription("뒤로").performClick(); waitFor("달력 보기")
        ui.onNodeWithText("달력 보기").performScrollTo().performClick(); assertTrue(moved)
    }

    @Test fun `입력 위치 안내는 한 번만`() {
        app.getSharedPreferences("ui", 0).edit().clear().commit()
        openToday(null); ui.onNodeWithText("입력은 이 화면에서 해요").assertExists(); save("today-guide")
        ui.onNodeWithText("확인").performClick(); ui.onNodeWithText("입력은 이 화면에서 해요").assertDoesNotExist()
        assertTrue(app.getSharedPreferences("ui", 0).getBoolean("tabGuideSeen", false))
    }

    @Test fun `피로도 8로 답한 날은 차트에도 8`() {
        openRecords(TodayInput(wellness_fatigue = 3.0, wellness_soreness = 9.0))   // 서버 값 = 11 - 답
        save("records")
        ui.onNodeWithText("컨디션 (피로도 · 근육통)").performScrollTo().performClick(); waitFor("10이 매우 피곤")
        ui.onNode(hasContentDescription("피로도 차트", substring = true) and hasContentDescription("8", substring = true)).assertExists()
        ui.onNode(hasContentDescription("근육통 차트", substring = true) and hasContentDescription("2", substring = true)).assertExists()
    }

    @Test fun `신체 기록은 기록 탭에서 열고 닫는다`() {
        openRecords(null)
        ui.onNodeWithText("신체 기록").performScrollTo().performClick(); waitFor("체성분 기록")
        ui.onNodeWithContentDescription("뒤로").performClick(); waitFor("체중, 체지방, 골격근 입력")
    }

    @Test fun `의무 트레이너와 구단 관계자는 웹 안내`() {
        assertTrue(com.sitng13.strivesync.auth.RoleInfo(role = "official").usesWeb && com.sitng13.strivesync.auth.RoleInfo(role = "medical").usesWeb)
        ui.setContent { AppTheme { Notice(app, "컴퓨터에서 사용해 주세요", "이 계정은 컴퓨터 웹 화면에서 사용합니다.", web = true) } }
        ui.onNodeWithText("coach-dashboard.html", substring = true).assertExists(); ui.onNodeWithText("로그아웃").assertExists()
        save("staff-web")
    }

    @Test fun `생년월일을 고르지 않으면 가입할 수 없다`() {
        ui.setContent { AppTheme { SignupScreen(app) {} } }
        ui.onNodeWithText("생년월일을 골라야 가입할 수 있어요.").performScrollTo().assertExists(); save("signup")
        ui.onAllNodesWithText("선택").assertCountEquals(3)
        ui.onNodeWithText("가입 완료").performScrollTo().performClick()
        ui.onNodeWithText("아직 채우지 않은 칸이 있어요: 이메일, 비밀번호(8자 이상), 초대 코드, 이름, 원 소속팀, 등번호, 생년월일").assertExists()
        assertTrue(sent.isEmpty())
    }

    private fun code(text: String) { ui.onNodeWithText("예: TEAM-2026").performScrollTo().performTextReplacement(text); ui.onNodeWithText("확인").performClick() }

    @Test fun `코드가 구단용과 센터용을 정한다`() {
        ui.setContent { AppTheme { SignupScreen(app) {} } }
        invites[Server.CLUB] = noCode; invites[Server.CENTER] = team("shlab", "SH LAB")
        code("abc"); waitFor("SH LAB 센터로 가입됩니다"); assertEquals(Server.CENTER, com.sitng13.strivesync.config.Config.server); save("signup-code")
        assertEquals("ABC", args("resolve_invite_code club").single()["p_code"]!!.jsonPrimitive.content)
        ui.onNodeWithText("ABC").performTextReplacement("ABCD"); ui.waitUntil(5_000) { com.sitng13.strivesync.config.Config.server == Server.CLUB }   // 코드를 고치면 되돌린다
        invites[Server.CLUB] = team("vfc", "가상FC"); ui.onNodeWithText("확인").performClick(); waitFor("같은 코드를 쓰는 곳이 두 곳이에요")
        ui.onNodeWithText("가상FC (구단)").performClick(); waitFor("가상FC로 가입됩니다"); assertEquals(Server.CLUB, com.sitng13.strivesync.config.Config.server)
        invites[Server.CLUB] = noCode; invites.remove(Server.CENTER); code("X"); waitFor("코드를 확인하지 못했어요")
        invites[Server.CENTER] = noCode; ui.onNodeWithText("확인").performClick(); waitFor("유효하지 않은 코드입니다")
    }

    @Test fun `끊긴 가입 - 확인을 누르지 않아도 이어서 다시 신청한다`() {
        login(); invites[Server.CLUB] = team("vfc", "가상FC"); invites[Server.CENTER] = noCode
        ui.setContent { AppTheme { SignupScreen(app) {} } }
        ui.onNodeWithText("다시 신청하기").assertExists(); ui.onNodeWithText("이메일").assertDoesNotExist()
        fun put(label: String, v: String) = ui.onNodeWithText(label).performScrollTo().performTextInput(v)
        put("예: TEAM-2026", "ga-1"); put("이름 (한글)", "가나다"); put("원 소속팀 (예: 우리FC U18)", "가고교"); put("등번호 (1-99)", "7")
        listOf("2008년" to "2008", "1월" to "1월", "2일" to "2일").forEachIndexed { i, (_, pick) ->
            ui.onAllNodesWithText("선택")[0].performScrollTo().performClick(); ui.onNode(hasText(pick) and hasClickAction()).performScrollTo().performClick(); ui.waitForIdle()
        }
        consentReplies["alpha_self_register"] = 200 to """{"ok":false,"error":"code_exhausted","hint":"사용 인원이 찬 코드입니다. 코치에게 새 코드를 받아 주세요."}"""
        ui.onNodeWithText("다시 신청").performScrollTo().performClick(); waitFor("사용 인원이 찬 코드입니다")
        val sentBody = args("alpha_self_register").single()
        assertEquals(listOf("GA-1", "vfc", "VFC", "2008-01-02"), listOf("p_code", "p_team_id", "p_age_group", "p_birthdate").map { sentBody[it]!!.jsonPrimitive.content })
        consentReplies["alpha_self_register"] = 200 to """{"ok":true}"""
        ui.onNodeWithText("다시 신청").performScrollTo().performClick(); waitFor("코치 승인을 기다리세요")
    }

    @Test fun `등록되지 않은 계정은 다시 신청할 수 있다`() {
        var applied = false
        ui.setContent { AppTheme { Notice(app, "팀에 등록되지 않은 계정입니다", "초대 코드로 다시 신청할 수 있습니다.", canDelete = true, onApply = { applied = true }) } }
        ui.onNodeWithText("초대 코드로 다시 신청").performClick(); assertTrue(applied); save("reapply")
    }

    @Test fun `키보드 위의 이전과 다음은 입력칸만 순서대로 오간다`() {
        ui.setContent { AppTheme { KeyboardFrame(open = true) { SignupScreen(app) {} } } }
        ui.onNodeWithText("완료").assertDoesNotExist()   // 칸을 고르기 전에는 띠가 없다
        val order = listOf("예: TEAM-2026", "이메일", "비밀번호 (8자 이상)", "이름 (한글)", "영문 이름 (예: Minjun Kim)", "원 소속팀 (예: 우리FC U18)", "등번호 (1-99)")
        ui.onNodeWithText(order.first()).performClick()
        ui.onNodeWithText("이전").assertIsNotEnabled()
        for (label in order.drop(1)) {
            ui.onNodeWithText("다음").performClick()
            ui.onNodeWithText(label).assertIsFocused().assertIsDisplayed()
        }
        save("signup-keyboard")
        ui.onNodeWithText("다음").assertIsNotEnabled()
        ui.onNodeWithText("이전").performClick()
        ui.onNodeWithText("원 소속팀 (예: 우리FC U18)").assertIsFocused()
        ui.onNodeWithText("완료").performClick()
        ui.onNodeWithText("완료").assertDoesNotExist()
    }

    @Test fun `입력칸이 하나인 화면에는 완료만 나온다`() {
        ui.setContent { AppTheme { KeyboardFrame(open = true) { Column(Modifier.verticalScroll(rememberScrollState())) { WellnessForm(app, WellnessFormState().apply { pain = true }) } } } }
        ui.onNode(hasSetTextAction()).performScrollTo().performClick()
        ui.onNodeWithText("완료").assertExists()
        ui.onNodeWithText("다음").assertDoesNotExist()
    }

    @Test fun `글자를 크게 해도 일정과 점수 버튼이 보인다`() {
        org.robolectric.RuntimeEnvironment.setFontScale(1.5f)
        ui.setContent { AppTheme { Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp)) { WeekScheduleSection(app, 0) } } }
        waitFor("10:00  기술 훈련"); save("schedule-large")
        for (t in listOf("20", "23", "27", "회복", "훈련", "경기")) {       // 7칸 안에서 잘리지 않는다
            val layout = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
            ui.onAllNodesWithText(t, useUnmergedTree = true)[0].performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult) { it(layout) }
            val l = layout.single(); val end = l.getBoundingBox(t.length - 1)
            assertTrue("$t 줄 ${l.lineCount} 칸 ${l.size} 마지막 글자 $end", l.lineCount == 1 && end.right <= l.size.width + 1 && end.bottom <= l.size.height + 1)
        }
    }

    /** 시작 날짜를 받으면 그날부터 7일. 적어 둔 날이 아니면 빈 날 */
    private fun fromStart(body: JsonObject, reply: String): String {
        val start = body["p_week_start"]?.jsonPrimitive?.content?.let { java.time.LocalDate.parse(it) } ?: return reply
        val known = kotlinx.serialization.json.Json.parseToJsonElement(reply).jsonObject["days"]!!.jsonArray.associateBy { it.jsonObject["date"]!!.jsonPrimitive.content }
        val days = (0L..6L).map { start.plusDays(it) }.joinToString(",") { d -> known[d.toString()]?.toString() ?: """{"date":"$d","dow":"${d.dayOfWeek.name.take(3).lowercase()}","type":"rest","sessions":[]}""" }
        return """{"ok":true,"week_start":"$start","week_end":"${start.plusDays(6)}","today":"2026-12-23","days":[$days]}"""
    }

    /** 서버처럼 받은 날짜부터 7일을 준다 */
    private fun serverWeek(today: String, sessions: Map<String, Pair<String, String>>) = { body: JsonObject ->
        val start = java.time.LocalDate.parse(body["p_week_start"]!!.jsonPrimitive.content)
        val days = (0L..6L).map { start.plusDays(it) }.joinToString(",") { d ->
            val (type, list) = sessions[d.toString()] ?: ("rest" to "[]")
            "{\"date\":\"$d\",\"dow\":\"${d.dayOfWeek.name.take(3).lowercase()}\",\"type\":\"$type\",\"sessions\":$list}"
        }
        "{\"ok\":true,\"week_start\":\"$start\",\"week_end\":\"${start.plusDays(6)}\",\"today\":\"$today\",\"days\":[$days]}"
    }

    @Test fun `구단 일정은 월요일부터 시작하는 한 달 달력, 빈 날과 휴식과 기타를 구분한다`() {
        weekReply = serverWeek("2027-01-03", mapOf(
            "2026-12-28" to ("other" to """[{"kind":"other","time":"09:00","title":"원정 이동"}]"""), "2027-01-05" to ("rest" to """[{"kind":"rest","title":null}]"""),
            "2027-01-06" to ("rest" to """[{"kind":"other","title":"스폰서 사인회 행사"}]"""), "2027-01-03" to ("match" to """[{"kind":"match","opponent":"가상 시티","time":"14:00"}]"""),
            "2027-01-07" to ("training" to """[{"kind":"training","time":"10:00","title":"전술 훈련"}]"""), "2027-01-08" to ("recovery" to """[{"kind":"recovery","title":"회복"}]""")))
        ui.setContent { AppTheme { Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp)) { WeekScheduleSection(app, 0) } } }
        waitFor("2027년 1월"); waitFor("vs 가상 시티"); save("month-club")
        // 12월 28일(월)부터 1월 31일(일)까지 다섯 주를 월요일 날짜로 부른다
        assertEquals(listOf("2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"), args("get_my_week_schedule").takeLast(5).map { it["p_week_start"]!!.jsonPrimitive.content }.sorted())
        fun cells() = ui.onAllNodes(hasContentDescription("요일", substring = true)).fetchSemanticsNodes()
        assertEquals(35, cells().size)
        for (week in cells().sortedBy { it.positionInRoot.y }.chunked(7)) assertEquals("한 줄의 7칸 높이", 1, week.map { it.size.height }.toSet().size)
        assertEquals("맨 앞 칸은 월요일", "12월 28일 월요일, 원정 이동", cells().minWith(compareBy({ it.positionInRoot.y }, { it.positionInRoot.x })).config[androidx.compose.ui.semantics.SemanticsProperties.ContentDescription].single())
        ui.onNodeWithContentDescription("1월 3일 일요일, 오늘, 경기").assertIsSelected()
        fun tap(name: String) = ui.onNodeWithContentDescription(name).performScrollTo().performClick()
        tap("1월 1일 금요일, 등록된 일정 없음"); ui.onNodeWithText("등록된 일정 없음").assertExists()
        tap("1월 5일 화요일, 휴식"); ui.onNodeWithText("등록된 일정 없음").assertDoesNotExist()
        tap("1월 6일 수요일, 스폰서 사인회 행사"); ui.onNodeWithText("스폰서 사인회 행사").assertExists()
        tap("12월 28일 월요일, 원정 이동"); ui.onNodeWithText("09:00  원정 이동").assertExists()
        tap("12월 28일 월요일, 원정 이동"); waitFor("날짜를 누르면 그날 일정이 나와요.")
        ui.onNodeWithText("이번 달로").assertDoesNotExist()
        ui.onNodeWithContentDescription("다음 달").performScrollTo().performClick(); waitFor("2027년 2월"); waitFor("날짜를 누르면 그날 일정이 나와요.")
        assertEquals(28, cells().size); save("month-next")                       // 2027년 2월은 네 주
        ui.onNodeWithText("이번 달로").performScrollTo().performClick(); waitFor("2027년 1월"); waitFor("vs 가상 시티")
        ui.onNodeWithContentDescription("이전 달").performScrollTo().performClick(); waitFor("2026년 12월"); waitFor("날짜를 누르면 그날 일정이 나와요."); assertEquals(35, cells().size)
    }

    @Test fun `한 주라도 못 읽으면 빈 달력 대신 다시 시도를 보여준다`() {
        val good = serverWeek("2027-01-03", emptyMap()); var broken = true
        weekReply = { b -> if (broken && b["p_week_start"]!!.jsonPrimitive.content == "2027-01-18") """{"ok":false,"error":"x"}""" else good(b) }
        ui.setContent { AppTheme { WeekScheduleSection(app, 0) } }
        waitFor("다시 시도"); ui.onAllNodes(hasContentDescription("요일", substring = true)).assertCountEquals(0)
        broken = false; ui.onNodeWithText("다시 시도").performClick(); waitFor("2027년 1월")
        ui.waitUntil(5_000) { ui.onAllNodes(hasContentDescription("요일", substring = true)).fetchSemanticsNodes().size == 35 }
    }

    @Test fun `센터 일정은 전과 같이 서버 기본 주를 쓴다`() {
        com.sitng13.strivesync.config.Config.server = Server.CENTER
        ui.setContent { AppTheme { WeekScheduleSection(app, 0) } }
        waitFor("12.20 ~ 12.26")
        assertTrue(args("get_my_week_schedule").none { "p_week_start" in it }); ui.onNodeWithContentDescription("일요일 20일, 휴식").assertExists()
    }

    @Test fun `점수 버튼은 44 이상`() {
        ui.setContent { AppTheme(brand) { Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp)) { WellnessForm(app, WellnessFormState().apply { fatigue = 3; soreness = 8; pain = true; painAreas = setOf("햄스트링") }) } } }
        ui.waitForIdle(); save("wellness")
        val px = with(ui.density) { 44.dp.toPx() }
        listOf("1", "8", "10").forEach { n -> ui.onAllNodesWithText(n).fetchSemanticsNodes().forEach { assertTrue("$n ${it.size}", it.size.height >= px) } }
    }

    private fun theme(name: String) = kotlinx.serialization.json.Json.parseToJsonElement(java.io.File("../../../qa/fixtures/app-theme.json").readText())
        .jsonArray.first { it.jsonObject["name"]!!.jsonPrimitive.content == name }.jsonObject["theme"]

    @Test fun `구단 테마 - 버튼색과 카드색이 같은 구단`() {
        brand = TeamBrand(brand_name = "가상FC", theme = theme("버튼색이 카드색과 같음"))
        openToday(TodayInput(wellness_fatigue = 6.0, wellness_soreness = 5.0), scored); waitFor("80점 = 나의 평소"); save("team-today")
    }

    @Test fun `구단 테마 - 흰 카드 구단의 입력 화면`() {
        ui.setContent { AppTheme(TeamBrand(theme = theme("흰 카드"))) { MainTabScreen(app) } }
        waitFor("컨디션 입력하기"); listOf("오늘", "일정", "기록", "내 정보").forEach { assertTrue(it, ui.onAllNodesWithText(it).fetchSemanticsNodes().isNotEmpty()) }
        ui.onNodeWithText("컨디션 입력하기").performClick(); waitFor("지금 통증이 있나요?")
        ui.onNodeWithText("내 정보").assertDoesNotExist()   // 입력하는 동안에는 탭을 숨긴다
        ui.onAllNodesWithText("3")[0].performClick(); save("team-input")
        ui.onNodeWithContentDescription("뒤로").performClick(); waitFor("내 정보")
        ui.onNodeWithText("일정").performClick(); waitFor("2026년 12월"); save("team-schedule")
        ui.onNodeWithText("내 정보").performClick(); waitFor("WHOOP 연결됨"); save("team-sync")
    }

    @Test fun `로그인 화면은 기본 테마`() { ui.setContent { AppTheme { LoginScreen(app) } }; ui.onNodeWithText("SH PERFORMANCE LAB").assertExists(); save("login") }

    @Test fun `테마 저장 - 다시 열면 그대로, 로그아웃하면 기본`() {
        val a = TeamBrand(team_name = "가", theme = theme("흰 카드")); val b = TeamBrand(team_name = "나", theme = theme("노란 카드"))
        app.theme.set(a)
        assertEquals(a, com.sitng13.strivesync.theme.ThemeStore(app).brand.value)         // 앱을 다시 켠 것과 같다
        app.theme.preview(b); assertEquals(b, app.theme.brand.value)
        app.theme.endPreview(); assertEquals(a, app.theme.brand.value)
        kotlinx.coroutines.runBlocking { app.auth.signOut() }
        assertEquals(TeamBrand(), app.theme.brand.value); assertEquals(TeamBrand(), com.sitng13.strivesync.theme.ThemeStore(app).brand.value)
        assertEquals(com.sitng13.strivesync.theme.Palette.SH, TeamBrand(team_name = "개인").palette)
    }

    private fun openSession(team: String, gps: List<GpsPeriod>?) {
        ui.setContent { SessionInputScreen(app, ConditionMode.SESSION, {}) { PlayerStats(ok = true, player = PlayerInfo(team_id = team), today = TodayInput(gps_sessions = gps)) } }
        ui.waitForIdle()
    }
    private fun hasDuration() = ui.onAllNodesWithText("훈련 시간 (준비운동 포함)").fetchSemanticsNodes().isNotEmpty()

    @Test fun `개인 선수는 GPS 가 없으면 훈련 시간을 골라야 저장된다`() {
        openSession("personal", null)
        assertFalse(hasDuration())
        ui.onNodeWithText("오후").performClick(); waitFor("훈련 시간 (준비운동 포함)")
        ui.onNodeWithText("7").performScrollTo().performClick()
        ui.onNodeWithText("훈련 시간을 선택해 주세요.").assertExists()
        ui.onNodeWithText("저장").performScrollTo().assertIsNotEnabled()
        ui.onNodeWithText("90분").performScrollTo().performClick()
        ui.onNodeWithText("−5분").performScrollTo().performClick(); ui.onNodeWithText("85분").assertExists()
        ui.onNodeWithText("저장").performScrollTo().assertIsEnabled()
        ui.onNodeWithText("훈련 시간 (준비운동 포함)").performScrollTo(); save("duration")
    }

    @Test fun `센터 회원도 훈련 시간을 골라야 저장된다`() {
        com.sitng13.strivesync.config.Config.server = Server.CENTER
        openSession("shlab", listOf(GpsPeriod("morning", 82.0)))
        ui.onNodeWithText("오후").performClick(); waitFor("훈련 시간 (준비운동 포함)")
        ui.onNodeWithText("7").performScrollTo().performClick()
        ui.onNodeWithText("저장").performScrollTo().assertIsNotEnabled()
        ui.onNodeWithText("75분").performScrollTo().performClick()
        ui.onNodeWithText("저장").performScrollTo().assertIsEnabled()
        ui.onNodeWithText("오전").performScrollTo().performClick(); ui.waitForIdle(); assertFalse(hasDuration())   // 오전은 GPS 시간을 쓴다
    }

    @Test fun `그 시간대 GPS 가 있으면 훈련 시간을 묻지 않는다`() {
        openSession("personal", listOf(GpsPeriod("afternoon", 82.0)))
        ui.onNodeWithText("오후").performClick(); ui.waitForIdle(); assertFalse(hasDuration())
        ui.onNodeWithText("오전").performClick(); waitFor("훈련 시간 (준비운동 포함)")
        ui.onNodeWithText("오후").performClick(); ui.waitForIdle(); assertFalse(hasDuration())
        ui.onNodeWithText("야간").performClick(); waitFor("훈련 시간 (준비운동 포함)")   // 오후 GPS 는 야간 시간으로 쓰지 않는다
        ui.onNodeWithText("세션 시간대").performScrollTo(); save("evening")
    }

    @Test fun `팀 선수에게는 훈련 시간을 묻지 않는다`() {
        openSession("mu16", null)
        ui.onNodeWithText("오후").performClick(); ui.onNodeWithText("7").performScrollTo().performClick(); ui.waitForIdle()
        assertFalse(hasDuration())
        ui.onNodeWithText("저장").performScrollTo().assertIsEnabled()
    }

    @Test fun `지표 차트`() {
        val days = listOf(
            DayPoint("2026-12-05", hrv = 70.0, total_distance_m = 9100.0, sleep = 7.0), DayPoint("2026-12-08", hrv = 64.0, total_distance_m = 5200.0),
            DayPoint("2026-12-17", hrv = 72.0, total_distance_m = 6120.0, sleep = 7.5, wellness_fatigue = 7.0, max_velocity_kmh = 28.4),
            DayPoint("2026-12-18", hrv = 68.0, total_distance_m = 4300.0, sleep = 6.75, wellness_fatigue = 5.0, max_velocity_kmh = 26.1),
            DayPoint("2026-12-20", hrv = 75.0, total_distance_m = 10234.0, sleep = 8.25, wellness_fatigue = 4.0, max_velocity_kmh = 31.9),
            DayPoint("2026-12-23", hrv = 77.0, sleep = 7.9, wellness_fatigue = 8.0)
        )
        ui.setContent {
            AppTheme {
                Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp)) {
                    TrendSection(days, "2026-12-23", listOf(TrendMetric("총 거리", "m", colorGreen, bar = true) { it.total_distance_m }, TrendMetric("최고 속도", "km/h", colorYellow, bar = false, decimals = 1) { it.max_velocity_kmh }, TrendMetric.WELLNESS[0], TrendMetric.WEARABLE[2], TrendMetric.WELLNESS[5]))
                }
            }
        }
        ui.onNodeWithText("10,234").assertExists()                       // 마지막 기록
        ui.onNodeWithText("최근 7일 기록 없음: 체중").assertExists()
        save("week")
        ui.onNode(hasContentDescription("총 거리 차트", substring = true)).performTouchInput { click(androidx.compose.ui.geometry.Offset(width / 14f, height / 2f)) }
        ui.onNodeWithText("6,120").assertExists(); ui.onNodeWithText("12/17 (목)").assertExists()   // 첫 칸 = 6일 전
        ui.onNodeWithText("28일").performClick()
        save("month")
    }

    // ───── 훈련 데이터 (명세 §5.5 D-11) ─────
    private val trainingJson = java.io.File("../../../qa/fixtures/app-training.json").readText()
    private fun training(edit: (MutableMap<String, kotlinx.serialization.json.JsonElement>) -> Unit = {}) =
        JsonObject(kotlinx.serialization.json.Json.parseToJsonElement(trainingJson).jsonObject.toMutableMap().also(edit)).toString()
    private fun part(s: String) = kotlinx.serialization.json.Json.parseToJsonElement(s)
    private fun openTraining() { val m = StatsModel { stats(null) }; ui.setContent { AppTheme(brand) { MyStatsScreen(app, m) } }; waitFor("운동 강도 (RPE)") }

    @Test fun `기록 탭은 훈련 데이터가 펼쳐져 있고 두 번 훈련한 날을 합쳐 보여준다`() {
        trainingReply = { training() }; openTraining()
        ui.onNodeWithText("1월 7일 (목) · 오늘").assertExists(); ui.onNodeWithText("오전 + 오후 · 138분").assertExists()
        listOf("3,120 + 5,840", "224 + 492", "29.4km/h", "최고의 97%").forEach { ui.onNodeWithText(it, substring = true, useUnmergedTree = true).assertExists() }
        ui.onAllNodesWithText("8,960m", useUnmergedTree = true).assertCountEquals(1); ui.onAllNodesWithText("89%", useUnmergedTree = true).assertCountEquals(1)
        ui.onNodeWithContentDescription("다음 날").assertIsNotEnabled(); ui.onNodeWithText("%는 60분 이상 뛴 내 최근 3경기 평균과 비교한 값이에요").assertExists(); save("training-top")
        ui.onNodeWithText("이번 주 총 누적").performScrollTo(); save("training-chart")
        ui.onNodeWithText("4주 평균 대비 ⬆ 15%", useUnmergedTree = true).assertExists(); ui.onNodeWithText("4주 평균 대비 ⬇ 5%", useUnmergedTree = true).assertExists()
        ui.onNodeWithText("RPE 없는 훈련 1번", useUnmergedTree = true).performScrollTo(); save("training-total")
        ui.onNodeWithText("RPE").performScrollTo().performClick(); ui.onNodeWithContentDescription("목 RPE 4·6").assertExists(); save("training-rpe")
        ui.onNodeWithText("4주").performClick(); ui.onNodeWithText("한 주 평균").assertExists(); save("training-weeks")
        // 한 번에 하나만 펼쳐진다
        ui.onNodeWithText("컨디션 (피로도 · 근육통)").performScrollTo().performClick(); ui.waitForIdle(); ui.onNodeWithText("운동 강도 (RPE)").assertDoesNotExist()
        ui.onNodeWithText("컨디션 (피로도 · 근육통)").performClick(); ui.onNodeWithText("훈련 데이터").performScrollTo().performClick(); waitFor("운동 강도 (RPE)")
    }

    @Test fun `전날로 넘기고 돌아온다`() {
        trainingReply = { d -> if (d == null) training() else training { it["date"] = part("\"$d\""); it["day"] = part("null"); it["plan"] = part("\"rest\"") } }
        openTraining(); ui.onNodeWithContentDescription("전날").performClick(); waitFor("1월 6일 (수)"); ui.onNodeWithText("휴식").assertExists()
        assertEquals("2027-01-06", args("get_my_training").last()["p_date"]!!.jsonPrimitive.content)
        ui.onNodeWithContentDescription("다음 날").performClick(); waitFor("1월 7일 (목) · 오늘"); assertNull(args("get_my_training").last()["p_date"])
    }

    @Test fun `GPS 와 RPE 중 먼저 들어온 것부터 보인다`() {
        trainingReply = { training { it["day"] = part("""{"gps":[],"rpe":[{"period":"afternoon","rpe":6,"mins":null,"srpe":null}],"no_rpe":[]}""") ; it["match_pct"] = part("null") } }
        openTraining(); ui.onNodeWithText("GPS는 아직 업로드되지 않았어요").assertExists(); ui.onNodeWithText("GPS가 올라오면 계산돼요").assertExists()
    }

    @Test fun `RPE 를 안 넣었으면 입력 버튼이 나오고, 경기가 적으면 비교하지 않는다`() {
        trainingReply = { training { it["day"] = part("""{"gps":[{"period":"afternoon","td":5840,"hs":310,"sp":45,"act":null,"maxv":29.4,"mins":82}],"rpe":[],"no_rpe":["afternoon"],"td":5840,"hs":310,"sp":45,"act":null,"maxv":29.4,"mins":82}""")
            it["matches"] = part("2"); it["match_pct"] = part("""{"td":null,"hs":null}""") } }
        openTraining(); ui.onNodeWithText("경기 기록이 3번 쌓이면 내 경기와 비교해 드려요").assertExists(); ui.onAllNodesWithText("89%", useUnmergedTree = true).assertCountEquals(0)
        ui.onAllNodesWithText("—", useUnmergedTree = true).assertCountEquals(2)      // 고강도 액션, sRPE
        ui.onNodeWithText("RPE 입력하기").performScrollTo().performClick(); waitFor("세션 시간대")
    }

    @Test fun `오늘 탭에 요약이 보이고 자세히 보기를 누르면 기록 탭으로 간다`() {
        trainingReply = { training() }; var went = false
        val m = StatsModel { stats(null) }
        ui.setContent { AppTheme(brand) { TodayScreen(app, m, openRecords = { went = true }) { noon } } }
        waitFor("오늘 훈련 데이터"); ui.onNodeWithText("83회", useUnmergedTree = true).assertExists(); ui.onAllNodesWithText("아직 업로드되지 않았어요", substring = true).assertCountEquals(0); save("training-today")
        ui.onNodeWithText("자세히 보기").performClick(); assertTrue(went)
    }

    @Test fun `팀 훈련이 있고 GPS 가 없으면 기다린다고 알린다`() {
        trainingReply = { training { it["day"] = part("null") } }
        openToday(null); waitFor("아직 업로드되지 않았어요."); ui.onNodeWithText("자세히 보기").assertDoesNotExist()
    }

    @Test fun `팀 훈련이 없는 날에는 훈련 데이터 카드가 없다`() {
        trainingReply = { training { it["day"] = part("null"); it["team_plan"] = part("false") } }
        openToday(null); ui.onAllNodesWithText("오늘 훈련 데이터").assertCountEquals(0)
    }

    @Test fun `센터 회원은 GPS 자리가 없고 RPE 와 훈련 부하만 본다`() {
        com.sitng13.strivesync.config.Config.server = Server.CENTER
        val day = """{"gps":[],"rpe":[{"period":"afternoon","rpe":6,"mins":60,"srpe":360}],"no_rpe":[],"mins":60,"srpe":360}"""
        trainingReply = { training { it["day"] = part(day); it["matches"] = part("0"); it["match_pct"] = part("null"); it["week"] = part("""[{"date":"2027-01-07","day":$day}]""") } }
        openTraining(); ui.onNodeWithText("총거리").assertDoesNotExist(); ui.onAllNodesWithText("업로드되지", substring = true).assertCountEquals(0); ui.onAllNodesWithText("경기 기록이", substring = true).assertCountEquals(0)
        ui.onNodeWithText("이번 주 총 누적").performScrollTo(); save("training-center")
    }

    @Test fun `못 불러오면 다시 시도할 수 있다`() {
        val m = StatsModel { stats(null) }; ui.setContent { AppTheme(brand) { MyStatsScreen(app, m) } }
        waitFor("훈련 데이터를 불러오지 못했어요."); trainingReply = { training() }; ui.onNodeWithText("다시 시도").performClick(); waitFor("운동 강도 (RPE)")
    }

    // ───── 퍼포먼스 센터 회원 ─────
    private fun openToday(server: Server) {
        com.sitng13.strivesync.config.Config.server = server
        val model = StatsModel { PlayerStats(ok = true, player = PlayerInfo(display_name = "김가상")) }
        ui.setContent { AppTheme { TodayScreen(app, model) } }
        waitFor("아침 컨디션")
    }
    private fun args(name: String) = sent.filter { it.first == name }.map { it.second }

    @Test fun `구단 선수에게는 센터 화면이 없다`() {
        centerToday = """{"date":"2026-12-20","acked":true,"messages":[{"id":"m1","kind":"note","body":"센터 한마디","sent_at":"2026-12-20T01:00:00+00:00"}]}"""
        openToday(Server.CLUB)
        waitFor("오늘 일정")
        ui.onNodeWithText("담당 코치").assertDoesNotExist()
        assertTrue(args("center_my_today").isEmpty())
    }

    @Test fun `센터 회원은 코치에게 운동을 요청하고 취소한다`() = askAndCancel(Server.CENTER)
    @Test fun `구단 선수도 코치에게 운동을 요청하고 취소한다`() = askAndCancel(Server.CLUB)
    private fun askAndCancel(server: Server) {
        openToday(server)
        waitFor("운동 요청하기"); ui.onNodeWithText("하고 싶은 운동을 코치에게 보내요").assertExists()
        ui.onNodeWithText("운동 요청하기").performScrollTo().performClick()
        waitFor("코치에게 보내기"); ui.onNodeWithText("코치에게 보내기").assertIsNotEnabled()
        ui.onNodeWithText("상체 위주로 30분").performClick(); save("center-request")
        failAsk = true; ui.onNodeWithText("코치에게 보내기").performScrollTo().performClick(); waitFor("이미 보낸 요청이 있습니다")
        failAsk = false; ui.onNodeWithText("코치에게 보내기").performScrollTo().performClick()
        waitFor("운동을 요청했어요"); ui.onNodeWithText("코치가 확인하고 운동을 보내면 알려 드려요.").assertExists(); save("request-open-${server.name.lowercase()}")
        assertEquals("상체 위주로 30분", args("request_workout").last()["p_body"]!!.jsonPrimitive.content)
        ui.onNodeWithText("요청 취소").performScrollTo().performClick(); waitFor("운동 요청하기")
        assertEquals(1, args("cancel_workout_request").size)
    }

    @Test fun `코치가 운동 없이 확인하면 그렇게 알리고 다시 요청할 수 있다`() {
        centerRequest = """{"id":"q1","body":"상체","status":"closed","created_at":"2026-12-20T01:00:00+00:00"}"""
        openToday(Server.CENTER); waitFor("코치가 요청을 확인했어요. 다시 요청할 수 있어요")
        ui.onNodeWithText("운동 요청하기").assertExists()
    }

    @Test fun `센터 회원은 받은 운동을 보고 답한다`() {
        centerToday = """{"date":"2026-12-20","acked":true,"messages":[{"id":"m1","kind":"workout","body":"","sent_at":"2026-12-20T01:00:00.123456+00:00","reply":null,"workout":{"id":"w1","date":"2026-12-20","channel":"sent","items":[{"name":"플랭크","kind":"time","sets":[[30,null],[30,null]]}]}}]}"""
        openToday(Server.CENTER)
        waitFor("플랭크")
        ui.onNodeWithText("30초 × 2세트").assertExists(); ui.onNodeWithText("오늘 아침 답을 코치가 확인했어요").assertExists()
        ui.onNodeWithText("오늘 할 운동을 보냈어요.").assertExists()
        save("center-today")
        assertEquals("m1", args("center_mark_read").first()["p_ids"]!!.jsonArray[0].jsonPrimitive.content)
        failReply = true
        ui.onNodeWithText("아파서 멈췄어요").performScrollTo().performClick()
        waitFor("코치가 취소한 내용입니다.")
        failReply = false
        centerToday = centerToday.replace("\"reply\":null", "\"reply\":\"hurt\"")
        ui.onNodeWithText("아파서 멈췄어요").performScrollTo().performClick()
        waitFor("아파서 멈췄다고 답했어요")
        assertEquals("hurt", args("center_reply").last()["p_reply"]!!.jsonPrimitive.content)
        ui.onNodeWithText("바꾸기").performScrollTo().performClick()
        ui.onNodeWithText("다 했어요").assertExists()
    }

    @Test fun `센터 회원이 받은 운동을 누르면 하는 방법이 크게 나온다`() {
        centerToday = """{"date":"2026-12-20","acked":false,"messages":[{"id":"m1","kind":"workout","body":"","sent_at":"2026-12-20T01:00:00+00:00","reply":null,"workout":{"id":"w1","date":"2026-12-20","items":[{"name":"클램셸","kind":"reps","how_to":"옆으로 누워 위쪽 무릎을 엽니다.","video":"clamshell exercise","sets":[[10,null],[10,null]]},{"name":"직접 넣은 운동","kind":"min","how_to":null,"video":null,"sets":[[3,null]]}]}}]}"""
        openToday(Server.CENTER); waitFor("운동을 누르면 하는 방법이 나와요")
        ui.onNodeWithText("옆으로 누워 위쪽 무릎을 엽니다.").assertDoesNotExist()
        ui.onNodeWithText("클램셸").performScrollTo().performClick()
        waitFor("옆으로 누워 위쪽 무릎을 엽니다."); ui.onNodeWithText("1 / 2").assertExists(); ui.onNodeWithText("2세트").assertExists(); ui.onNodeWithText("10회").assertExists()
        ui.onNodeWithText("유튜브에서 영상 찾기").assertExists(); save("center-exercise")
        ui.onNodeWithText("다음 운동").performClick(); waitFor("마지막 운동입니다"); ui.onNodeWithText("목록으로").performClick()
        waitFor("다 했어요")
    }

    private fun weekRows(vararg extra: Pair<String, String>) = { body: JsonObject ->
        val start = LocalDate.parse(body["p_start"]!!.jsonPrimitive.content); val m = extra.toMap()
        (0L..6L).joinToString(",", "[", "]") { val d = start.plusDays(it).toString(); """{"date":"$d"${m[d]?.let { x -> ",$x" }.orEmpty()}}""" }
    }
    private fun savedWeek() = args("center_save_week").single()["p_days"]!!.jsonArray.map { it.jsonObject }

    @Test fun `센터 회원은 한 주 일정을 한 번에 넣는다`() {
        centerWeek = weekRows("2026-12-20" to """"kind":"training","lesson":"16:00"""")
        var closed = false
        ui.setContent { AppTheme { CenterWeekScreen(app) { closed = true } } }
        waitFor("이대로 저장")
        ui.onNodeWithText("레슨 16:00").assertExists()
        ui.onNodeWithContentDescription("12월 20일 (일) 훈련").performScrollTo().assertIsSelected()
        ui.onNodeWithContentDescription("12월 22일 (화) 경기").performScrollTo().performClick()
        ui.onNodeWithContentDescription("12월 22일 (화) 원정").performScrollTo().performClick()
        ui.onNodeWithText("시작 시각: 모름").assertExists(); ui.onNodeWithText("상대팀 (선택)").performScrollTo().performTextInput("가상고")
        ui.onNodeWithContentDescription("12월 23일 (수) 기타").performScrollTo().performClick()
        ui.onNodeWithText("이대로 저장").performScrollTo().performClick()
        waitFor("12월 23일 (수) 기타 일정의 내용을 적어 주세요."); ui.onNodeWithText("내용을 적어 주세요.").assertExists(); assertTrue(args("center_save_week").isEmpty())
        ui.onNodeWithText("내용 (예: 학교 시험, 가족 행사)").performScrollTo().performTextInput("학교 시험"); save("center-week")
        ui.onNodeWithText("이대로 저장").performScrollTo().performClick()
        ui.waitUntil(10_000) { closed }
        val days = savedWeek()
        assertEquals(listOf("training", "none", "match", "other", "none", "none", "none"), days.map { it["kind"]!!.jsonPrimitive.content })
        assertEquals("""{"date":"2026-12-22","kind":"match","time":null,"home_away":"away","opponent":"가상고"}""", days[2].toString())
        assertEquals("""{"date":"2026-12-23","kind":"other","title":"학교 시험"}""", days[3].toString())
    }

    @Test fun `저장한 기타를 훈련으로 바꾸면 그 줄을 함께 보낸다`() {
        centerWeek = weekRows("2026-12-21" to """"kind":"other","title":"치과","other_id":"o1"""")
        var closed = false
        ui.setContent { AppTheme { CenterWeekScreen(app) { closed = true } } }
        waitFor("치과"); ui.onNodeWithContentDescription("12월 21일 (월) 훈련").performScrollTo().performClick(); ui.onNodeWithText("치과").assertDoesNotExist()
        ui.onNodeWithText("이대로 저장").performScrollTo().performClick(); ui.waitUntil(10_000) { closed }
        assertEquals("""{"date":"2026-12-21","kind":"training","other_id":"o1"}""", savedWeek()[1].toString())
    }

    @Test fun `지난주에 넣은 일정이 없으면 알려준다`() {
        ui.setContent { AppTheme { CenterWeekScreen(app) { } } }
        waitFor("7일 모두 일정 없음으로 저장")
        ui.onNodeWithText("지난주와 같게").performScrollTo().performClick()
        waitFor("지난주에 넣은 일정이 없어요.")
        assertEquals("2026-12-13", args("center_my_week").last()["p_start"]!!.jsonPrimitive.content)
    }

    @Test fun `레슨 기록에는 운동과 무게만 보인다`() {
        ui.setContent { AppTheme { CenterLessonsScreen(app) { } } }
        waitFor("트랩바 데드리프트")
        ui.onNodeWithText("2세트, 최고 85kg 5회").assertExists(); ui.onNodeWithText("12월 18일 (금)").assertExists()
    }

    @Test fun `로그인 화면에서 센터를 고르면 센터 서버를 쓴다`() {
        ui.setContent { AppTheme { LoginScreen(app) } }
        ui.onNodeWithText("구단 선수와 개인 선수").assertExists()
        ui.onNodeWithText("센터").performClick()
        waitFor("퍼포먼스 센터에서 레슨받는 회원")
        assertTrue(com.sitng13.strivesync.config.Config.SUPABASE_URL == Server.CENTER.url)
        save("center-login")
    }

    @Test fun `동의 화면 - 처음엔 비어 있고 필수 셋을 고르면 저장된다`() {
        consentReplies["get_consent_documents"] = docsReply; consentReplies["give_my_consents"] = 200 to status(false)
        ui.setContent { AppTheme { ConsentGate(app) } }
        waitFor("계속 쓰려면 동의가 필요해요")
        ui.onAllNodes(isToggleable()).assertAll(isOff()); ui.onNodeWithText("필수 항목 3개가 남았어요").assertExists()
        ui.onNodeWithText("동의하고 계속 쓰기").assertIsNotEnabled()
        save("consent-empty")
        listOf("개인정보 수집·이용", "건강정보 수집·이용", "소속 팀 스태프 열람").forEach { ui.onNodeWithText(it).performScrollTo().performClick() }
        ui.onNodeWithText("선택 항목은 동의하지 않아도 됩니다").assertExists()
        ui.onNodeWithText("본인 확인, 선수 관리").assertDoesNotExist()
        ui.onAllNodesWithText("자세히")[0].performScrollTo().performClick(); ui.onNodeWithText("본인 확인, 선수 관리").assertExists()
        save("consent-required")
        ui.onNodeWithText("동의하고 계속 쓰기").assertIsEnabled().performClick()
        ui.waitUntil(5_000) { app.consent.gate.value == ConsentService.Gate.OK }
        val items = args("give_my_consents").single()["p_items"]!!.jsonArray.map { it.jsonObject }
        assertEquals(listOf("info 1 true", "health 2 true", "staff 1 true", "ai 3 false"), items.map { "${it["item"]!!.jsonPrimitive.content} ${it["version"]} ${it["agree"]}" })
        assertNull(args("give_my_consents").single()["p_birthdate"])
    }

    @Test fun `동의 화면 - 저장에 실패하면 알려주고 그대로 남는다`() {
        consentReplies["get_consent_documents"] = docsReply; consentReplies["give_my_consents"] = 500 to "{}"
        ui.setContent { AppTheme { ConsentGate(app) } }
        waitFor("계속 쓰려면")
        listOf("개인정보 수집·이용", "건강정보 수집·이용", "소속 팀 스태프 열람").forEach { ui.onNodeWithText(it).performScrollTo().performClick() }
        ui.onNodeWithText("동의하고 계속 쓰기").performClick(); waitFor("저장하지 못했어요")
        consentReplies["give_my_consents"] = 200 to """{"ok":false,"error":"under_14","message":"만 14세 미만은 보호자 동의가 필요합니다. 코치에게 말해 주세요."}"""
        ui.onNodeWithText("동의하고 계속 쓰기").performClick(); waitFor("보호자 동의가 필요해요")
        save("consent-under14")
    }

    @Test fun `동의 문구를 못 읽으면 앱으로 들어가지 않고 다시 확인한다`() {
        consentReplies["get_consent_documents"] = 500 to "{}"
        ui.setContent { AppTheme { ConsentGate(app) } }
        waitFor("동의 내용을 확인하지 못했어요")
        consentReplies["get_consent_documents"] = docsReply
        ui.onNodeWithText("다시 확인").performClick(); waitFor("계속 쓰려면 동의가 필요해요")
    }

    @Test fun `생년월일이 없는 선수는 골라야 저장된다`() {
        val docs = listOf(ConsentDoc("info", 1, true, "개인정보"))
        ui.setContent { AppTheme { ConsentScreen(docs, existing = true, askBirth = true, onExit = {}) { _, _ -> } } }
        ui.onNodeWithText("개인정보").performClick(); ui.onNodeWithText("생년월일을 골라 주세요").assertExists(); ui.onNodeWithText("동의하고 계속 쓰기").assertIsNotEnabled()
    }

    @Test fun `AI 스위치 - 끌 때 한 번 묻고 켤 때 문구를 보여준다`() {
        login()
        consentReplies["get_my_consents"] = 200 to status(false, ai = true); consentReplies["get_consent_documents"] = docsReply
        kotlinx.coroutines.runBlocking { app.consent.reload() }
        ui.setContent { AppTheme { PrivacyCard(app) } }
        ui.onNode(isToggleable()).assertIsOn(); save("consent-switch")
        consentReplies["set_my_ai_consent"] = 200 to status(false, ai = false)
        ui.onNode(isToggleable()).performClick(); assertTrue(args("set_my_ai_consent").isEmpty())
        ui.onNodeWithText("동의 거두기").performClick(); waitFor("내 기록을 AI에 보내지 않습니다.")
        assertEquals("false", args("set_my_ai_consent").single()["p_agree"].toString())
        consentReplies["set_my_ai_consent"] = 200 to status(false, ai = true)
        ui.onNode(isToggleable()).performClick(); waitFor("Anthropic (미국)"); ui.onNodeWithText("동의하기").performClick(); waitFor("이름 없이 보냅니다")
        assertEquals("3", args("set_my_ai_consent").last()["p_version"].toString())
    }

    @Test fun `센터에는 AI 스위치가 없다`() {
        login(); consentReplies["get_my_consents"] = 200 to """{"ok":true,"needs_consent":false,"items":[{"item":"info","version":1,"agreed":true}]}"""
        kotlinx.coroutines.runBlocking { app.consent.reload() }
        ui.setContent { AppTheme { PrivacyCard(app) } }
        ui.onNodeWithText("AI 분석 이용").assertDoesNotExist(); ui.onNodeWithText("개인정보 처리방침 보기").assertExists(); ui.onNodeWithText("계정 삭제").assertExists(); save("privacy-card")
    }

    @Test fun `동의 전에는 모으지 않고, 인터넷이 없으면 전에 확인한 계정만 쓴다`() = kotlinx.coroutines.runBlocking {
        login()
        consentReplies["get_my_consents"] = 200 to status(true); assertFalse(app.consent.mayCollect()); assertEquals(ConsentService.Gate.NEEDED, app.consent.gate.value)
        assertTrue(runCatching { app.sync.syncNow() }.exceptionOrNull() is com.sitng13.strivesync.sync.SyncService.SyncError.NoConsent)
        consentReplies["get_my_consents"] = 500 to "{}"; assertFalse(app.consent.mayCollect())                                    // 동의가 필요하다고 알고 있으면 그대로
        app.consent.clear(); assertFalse(app.consent.mayCollect()); assertEquals(ConsentService.Gate.FAILED, app.consent.gate.value)   // 모르면 막는다
        consentReplies["get_my_consents"] = 200 to status(false); assertTrue(app.consent.mayCollect())
        consentReplies["get_my_consents"] = 500 to "{}"; app.consent.clear(); assertTrue(app.consent.mayCollect())
        login("other"); app.consent.clear(); assertFalse(app.consent.mayCollect())                                                  // 다른 계정에는 이어지지 않는다
        consentReplies.remove("get_my_consents"); assertTrue(app.consent.mayCollect())                                             // 동의 기능이 없는 서버
    }

    @Test fun `계정 삭제 - 비밀번호를 넣고 한 번 더 확인해야 지운다`() {
        login(); app.getSharedPreferences("strive_prefs", 0).edit().putString("x", "1").commit()
        ui.setContent { AppTheme { AccountDeleteScreen(app) {} } }
        val button = ui.onNodeWithText("계정과 기록 모두 삭제")
        button.performScrollTo().assertIsNotEnabled(); save("account-delete")
        ui.onNode(hasSetTextAction()).performTextInput("bad-pass")
        passwordReply = 400 to """{"ok":false,"error":"wrong_password","message":"비밀번호가 맞지 않습니다."}"""
        button.performScrollTo().performClick(); assertTrue(args("account-delete").isEmpty())
        ui.onNodeWithText("삭제").performClick(); waitFor("비밀번호가 맞지 않습니다."); assertNotNull(app.auth.session.value)
        passwordReply = 404 to "{}"
        button.performScrollTo().performClick(); ui.onNodeWithText("삭제").performClick(); waitFor("삭제하지 못했습니다"); assertNotNull(app.auth.session.value)
        passwordReply = 200 to """{"ok":true}"""
        button.performScrollTo().performClick(); ui.onNodeWithText("삭제").performClick()
        ui.waitUntil(5_000) { app.auth.session.value == null }
        assertEquals("""{"password":"bad-pass"}""", args("account-delete").last().toString())
        assertFalse(app.getSharedPreferences("strive_prefs", 0).contains("x"))
        assertEquals("계정과 기록을 모두 삭제했습니다.", app.auth.notice.value)
    }

    @Test fun `삭제한 뒤 로그인 화면에서 끝났다고 알려준다`() {
        login(); kotlinx.coroutines.runBlocking { app.auth.accountDeleted() }
        ui.setContent { AppTheme { RootScreen(app) } }
        waitFor("계정과 기록을 모두 삭제했습니다."); save("account-deleted")
    }

    @Test fun `승인 대기와 동의 전 화면에서도 계정을 삭제할 수 있다`() {
        login(); consentReplies["get_consent_documents"] = docsReply
        val pending = androidx.compose.runtime.mutableStateOf(true)
        ui.setContent { AppTheme { if (pending.value) PendingApprovalScreen(app) else ConsentGate(app) } }
        ui.onNodeWithText("계정 삭제").performClick(); ui.onNodeWithText("계정과 기록 모두 삭제").assertExists(); ui.onNodeWithText("취소").performScrollTo().performClick()
        ui.onNodeWithText("계정과 기록 모두 삭제").assertDoesNotExist()
        pending.value = false; waitFor("계속 쓰려면"); ui.onNodeWithText("계정 삭제").assertExists()
    }

    /** 로그인한 상태를 만든다 (서버에 연결하지 않음) */
    @Suppress("UNCHECKED_CAST")
    private fun login(id: String = "u1") {
        val f = app.auth.javaClass.getDeclaredField("_session").apply { isAccessible = true }
        (f.get(app.auth) as kotlinx.coroutines.flow.MutableStateFlow<Any?>).value =
            com.sitng13.strivesync.auth.AuthSession(accessToken = "t", refreshToken = "r", expiresAt = System.currentTimeMillis() + 86_400_000, userId = id, email = "a@b.c")
    }

    /** GitHub 에서 화면 모양을 확인할 수 있게 그림으로 남긴다 */
    private fun save(name: String) {
        val dir = java.io.File("build/screens").apply { mkdirs() }
        val view = ui.activity.window.decorView
        val bmp = android.graphics.Bitmap.createBitmap(view.width, view.height, android.graphics.Bitmap.Config.ARGB_8888)
        ui.runOnIdle { view.draw(android.graphics.Canvas(bmp)) }
        java.io.File(dir, "$name.png").outputStream().use { bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
    }
}
