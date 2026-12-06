package com.sitng13.strivesync.config

/**
 * Supabase 프로젝트 상수. iOS 쪽 Config.swift 와 동일.
 * Publishable anon key 는 클라이언트 노출 OK (RLS 가 지켜줌).
 */
object Config {
    const val SUPABASE_URL = "https://zxmminqdsmyoafpudtqr.supabase.co"
    const val SUPABASE_ANON_KEY = "sb_publishable__KqWDcJ_3-PIhwHIm6OzHg_9R2Fb6O5"

    const val SEOUL_TZ = "Asia/Seoul"
}
