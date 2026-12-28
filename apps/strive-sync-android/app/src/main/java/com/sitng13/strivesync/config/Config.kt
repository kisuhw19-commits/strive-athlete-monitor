package com.sitng13.strivesync.config

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * 구단용과 퍼포먼스 센터용은 DB와 계정이 따로다. iOS Config.swift 의 Server 와 같은 값.
 * 키는 화면에 드러나도 되는 공개 키다. 자료는 로그인과 DB 권한 규칙이 지킨다.
 */
enum class Server(val key: String, val label: String, val hint: String, val url: String, val anonKey: String) {
    CLUB("club", "구단", "구단 선수와 개인 선수", "https://zxmminqdsmyoafpudtqr.supabase.co", "sb_publishable__KqWDcJ_3-PIhwHIm6OzHg_9R2Fb6O5"),
    CENTER("center", "센터", "퍼포먼스 센터에서 레슨받는 회원", "https://ujddfrkvilnzoaomgfiz.supabase.co", "sb_publishable_3v1g32GdjHXLq5HoTKEtug_yR04D40P");

    companion object { fun of(key: String?) = entries.firstOrNull { it.key == key } ?: CLUB }
}

/**
 * Supabase 프로젝트 상수. iOS 쪽 Config.swift 와 동일.
 * Publishable anon key 는 클라이언트 노출 OK (RLS 가 지켜줌).
 */
object Config {
    /** 지금 쓰는 서버. 로그인할 때 고르고 로그인한 동안에는 바꾸지 않는다. 저장은 SupabaseAuth 가 한다 */
    var server: Server by mutableStateOf(Server.CLUB)   // 화면이 바뀐 값을 바로 따라가게
    val isCenter: Boolean get() = server == Server.CENTER
    val SUPABASE_URL: String get() = server.url
    val SUPABASE_ANON_KEY: String get() = server.anonKey

    /** 스태프에게 안내하는 웹 주소 */
    val WEB_URL: String
        get() = "https://kisuhw19-commits.github.io/strive-athlete-monitor/" + if (isCenter) "center/index.html" else "frontend/coach-dashboard.html"

    /** 개인정보 처리방침. iOS Config.swift 와 같은 주소 */
    const val PRIVACY_URL = "https://kisuhw19-commits.github.io/strive-athlete-monitor/docs/privacy.html"

    // WHOOP OAuth client ID (비밀값은 서버에만 있다). iOS Config.swift 와 동일
    const val WHOOP_CLIENT_ID = "640f523e-ebbe-4686-9f4e-f878f6a342c5"

    const val SEOUL_TZ = "Asia/Seoul"
}
