package com.sitng13.strivesync.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import com.sitng13.strivesync.StriveSyncApp

@Composable
fun MainTabScreen(app: StriveSyncApp) {
    var selectedTab by remember { mutableStateOf(0) }

    Scaffold(
        bottomBar = {
            NavigationBar {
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
                0 -> MyStatsScreen(app)
                1 -> SessionInputScreen(app)
                2 -> BodyCompositionScreen(app)
                3 -> SyncScreen(app)
                else -> MyStatsScreen(app)
            }
        }
    }
}

private data class TabItem(val label: String, val icon: ImageVector)

private val tabs = listOf(
    TabItem("HOME", Icons.Filled.Home),
    TabItem("컨디션 입력", Icons.Filled.Edit),
    TabItem("신체", Icons.Filled.Person),
    TabItem("동기화", Icons.Filled.Sync)
)
