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
import kotlinx.coroutines.launch

/** 선수 탭 — 오늘 / 일정 / 기록 / 내 정보. 입력은 "오늘"의 카드에서 연다 (2026-12-27, 소유자) */
@Composable
fun MainTabScreen(app: StriveSyncApp) {
    val scope = rememberCoroutineScope()
    // 앱을 열거나 다시 돌아올 때 오늘 워치 데이터를 자동으로 보낸다 (5분 간격 제한)
    OnResume { scope.launch { app.autoSync.run() } }

    var selectedTab by remember { mutableStateOf(0) }
    var inputOpen by remember { mutableStateOf(false) }
    val model = remember { StatsModel { app.stats.fetch() } }

    Scaffold(
        contentWindowInsets = WindowInsets(0),   // 위쪽 여백은 각 화면의 맨 위 띠가 갖는다
        bottomBar = {
            if (!inputOpen) NavigationBar {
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
                1 -> ScreenColumn("일정", 14.dp) { WeekScheduleSection(app, 0) }
                2 -> MyStatsScreen(app, model)
                3 -> SyncScreen(app)
                else -> TodayScreen(app, model, openSchedule = { selectedTab = 1 }, onInputOpen = { inputOpen = it })
            }
        }
    }
}

private data class TabItem(val label: String, val icon: ImageVector)

private val tabs = listOf(
    TabItem("오늘", Icons.Filled.Home),
    TabItem("일정", Icons.Filled.CalendarMonth),
    TabItem("기록", Icons.Filled.BarChart),
    TabItem("내 정보", Icons.Filled.Person)
)
