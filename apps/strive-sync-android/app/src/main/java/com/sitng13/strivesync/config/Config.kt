package com.sitng13.strivesync.config

/**
 * Supabase 프로젝트 상수. iOS 쪽 Config.swift 와 동일.
 * Publishable anon key 는 클라이언트 노출 OK (RLS 가 지켜줌).
 */
object Config {
    /** 의무 트레이너·구단 관계자에게 안내하는 웹 주소 */
    const val WEB_URL = "https://kisuhw19-commits.github.io/strive-athlete-monitor/frontend/coach-dashboard.html"

    const val SUPABASE_URL = "https://zxmminqdsmyoafpudtqr.supabase.co"
    const val SUPABASE_ANON_KEY = "sb_publishable__KqWDcJ_3-PIhwHIm6OzHg_9R2Fb6O5"

    // WHOOP OAuth client ID (비밀값은 서버에만 있다). iOS Config.swift 와 동일
    const val WHOOP_CLIENT_ID = "640f523e-ebbe-4686-9f4e-f878f6a342c5"

    const val SEOUL_TZ = "Asia/Seoul"
}
