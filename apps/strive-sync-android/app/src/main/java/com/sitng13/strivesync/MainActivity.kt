package com.sitng13.strivesync

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.sitng13.strivesync.ui.AppTheme
import com.sitng13.strivesync.ui.KeyboardFrame
import com.sitng13.strivesync.ui.RootScreen

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            val app = StriveSyncApp.instance
            val brand by app.theme.brand.collectAsState()
            AppTheme(brand) { KeyboardFrame { RootScreen(app) } }
        }
    }
}
