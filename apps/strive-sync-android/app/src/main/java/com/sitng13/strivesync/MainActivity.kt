package com.sitng13.strivesync

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.sitng13.strivesync.stats.TrainingService
import com.sitng13.strivesync.ui.AppTheme
import com.sitng13.strivesync.ui.KeyboardFrame
import com.sitng13.strivesync.ui.RootScreen

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) route(intent)
        setContent {
            val app = StriveSyncApp.instance
            val brand by app.theme.brand.collectAsState()
            AppTheme(brand) { KeyboardFrame { RootScreen(app) } }
        }
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); route(intent) }

    /** 알림을 눌러 들어왔을 때. 알림에 담긴 값은 종류와 날짜뿐이다 */
    private fun route(intent: Intent?) {
        TrainingService.pushDate(intent?.getStringExtra("kind"), intent?.getStringExtra("date"))?.let { StriveSyncApp.instance.openTraining.value = it }
    }
}
