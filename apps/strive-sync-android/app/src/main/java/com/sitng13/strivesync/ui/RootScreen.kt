package com.sitng13.strivesync.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.sitng13.strivesync.StriveSyncApp

/**
 * 로그인 여부에 따라 LoginScreen / MainTabScreen 분기.
 */
@Composable
fun RootScreen(app: StriveSyncApp) {
    val session by app.auth.session.collectAsState()
    if (session == null) {
        LoginScreen(app)
    } else {
        MainTabScreen(app)
    }
}
