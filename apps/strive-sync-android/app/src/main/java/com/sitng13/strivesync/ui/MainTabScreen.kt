package com.sitng13.strivesync.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.config.Config
import kotlinx.coroutines.launch
import java.time.LocalDate

/** 선수 탭 — 오늘 / 일정 / 기록 / 내 정보. 입력은 "오늘"의 카드에서 연다 (2026-12-27, 소유자) */
@Composable
fun MainTabScreen(app: StriveSyncApp) {
    val scope = rememberCoroutineScope()
    // 앱을 열거나 다시 돌아올 때 오늘 워치 데이터를 자동으로 보낸다 (5분 간격 제한)
    OnResume { scope.launch { app.autoSync.run() } }

    var selectedTab by remember { mutableStateOf(0) }
    var inputOpen by remember { mutableStateOf(false) }
    val typing = LocalTyping.current?.open == true   // 키보드가 올라와 있으면 탭을 숨겨 자리를 넓힌다
    val model = remember { StatsModel { app.stats.fetch() } }
    val training = remember { TrainingModel { app.training.fetch(it) } }
    // 훈련 데이터 알림을 눌렀을 때: 오늘 것이면 "오늘", 지난 날이면 "기록"의 그 날짜
    val pushed by app.openTraining.collectAsState()
    LaunchedEffect(pushed) {
        val date = pushed ?: return@LaunchedEffect
        val today = LocalDate.now().toString()
        training.open(date.takeIf { it != today })
        inputOpen = false
        selectedTab = if (date == today) 0 else 2
        app.openTraining.value = null
    }

    Scaffold(
        contentWindowInsets = WindowInsets(0),   // 위쪽 여백은 각 화면의 맨 위 띠가 갖는다
        bottomBar = {
            if (!inputOpen && !typing) NavigationBar {
                tabs.forEachIndexed { idx, tab ->
                    NavigationBarItem(
                        selected = selectedTab == idx,
                        onClick = { selectedTab = idx },
                        icon = { Icon(tab.icon, contentDescription = tab.label) },
                        label = { Text(tab.label) }
                    )
                }
            }
        }
    ) { padding ->
        Column(modifier = Modifier.fillMaxSize().padding(padding)) {
            when (selectedTab) {
                1 -> ScheduleTab(app)
                2 -> MyStatsScreen(app, model, training, onInputOpen = { inputOpen = it })
                3 -> SyncScreen(app)
                else -> TodayScreen(app, model, openSchedule = { selectedTab = 1 }, onInputOpen = { inputOpen = it }, training = training, openRecords = { training.open(); selectedTab = 2 })
            }
        }
    }
}

@Composable
private fun ScheduleTab(app: StriveSyncApp) {
    var planning by remember { mutableStateOf(false) }
    if (planning) { CenterWeekScreen(app) { planning = false }; return }   // 닫으면 일정을 새로 읽는다
    ScreenColumn("일정", 14.dp) {
        if (Config.isCenter) MenuCard("한 주 일정 넣기", "소속팀 훈련과 경기를 7일치 한 번에", Icons.Filled.CalendarMonth) { planning = true }
        WeekScheduleSection(app, 0)
    }
}

private data class TabItem(val label: String, val icon: ImageVector)

private val tabs = listOf(
    TabItem("오늘", Icons.Filled.Home),
    TabItem("일정", Icons.Filled.CalendarMonth),
    TabItem("기록", Icons.Filled.BarChart),
    TabItem("내 정보", Icons.Filled.Person)
)
