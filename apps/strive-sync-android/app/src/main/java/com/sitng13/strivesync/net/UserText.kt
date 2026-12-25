package com.sitng13.strivesync.net

/**
 * 화면에 보이는 문구. iPhone RootView.swift 의 UserText 와 같은 규칙.
 * 서버의 영어 오류나 내부 코드를 그대로 보이지 않는다. 한국어 안내문이 있으면 그것을, 없으면 다음 행동을 알려준다.
 */
object UserText {
    const val SAVE = "저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."
    const val LOAD = "불러오지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요."
    const val SEND = "보내지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."
    const val EXPIRED = "로그인이 만료됐어요. 다시 로그인해 주세요."

    private val message = Regex("\"message\"\\s*:\\s*\"([^\"]+)\"")
    private val korean = Regex("[가-힣]")
    private val technical = Regex("[A-Za-z]+_[A-Za-z]+|status \\d|오류 -?\\d|com\\.apple|[{}]")

    fun clean(raw: String?, fallback: String): String {
        var s = raw?.trim().orEmpty()
        if (s.isEmpty() || s.startsWith("네트워크 오류") || s.startsWith("응답 해석")) return fallback
        message.find(s)?.let { s = it.groupValues[1] }
        s = s.replace(Regex("^서버 오류( \\(\\d+\\))?:\\s*"), "").replace(Regex("^[A-Za-z0-9_]+:\\s*"), "")
        return if (korean.containsMatchIn(s) && !technical.containsMatchIn(s)) s else fallback
    }

    /** 로그인·가입 서버는 영어로 답한다 */
    fun auth(raw: String?, fallback: String): String {
        val m = raw.orEmpty().lowercase()
        return when {
            "invalid login" in m -> "이메일 또는 비밀번호가 맞지 않아요."
            "already" in m -> "이미 가입된 이메일이에요. 로그인해 주세요."
            "rate limit" in m || "too many" in m -> "요청이 많아요. 잠시 뒤 다시 시도해 주세요."
            "email" in m && ("invalid" in m || "validate" in m) -> "이메일 주소를 확인해 주세요."
            "password" in m -> "비밀번호를 확인해 주세요. 8자 이상이어야 합니다."
            else -> clean(raw, fallback)
        }
    }
}
