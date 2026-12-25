package com.sitng13.strivesync.theme

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** teams 표의 한 줄. 테마가 없는 팀은 theme 이 null */
@Serializable
data class TeamBrand(val team_name: String? = null, val brand_name: String? = null, val logo_url: String? = null, val theme: JsonElement? = null) {
    val name: String? get() = listOfNotNull(brand_name, team_name).firstOrNull { it.isNotBlank() }
    val palette: Palette get() = Palette.of(theme as? JsonObject)
}

/** 지금 쓰는 구단 테마. 마지막 테마를 휴대폰에 두어 다음에 열 때 바로 그 색으로 시작한다 (인터넷이 없어도 같다). */
class ThemeStore(context: Context) {
    private val prefs = context.getSharedPreferences("strive_theme", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }
    private val _brand = MutableStateFlow(saved())
    val brand: StateFlow<TeamBrand> = _brand

    private fun saved(): TeamBrand =
        prefs.getString(KEY, null)?.let { runCatching { json.decodeFromString<TeamBrand>(it) }.getOrNull() } ?: TeamBrand()

    /** 로그인한 팀의 테마 */
    fun set(brand: TeamBrand) {
        prefs.edit().putString(KEY, json.encodeToString(TeamBrand.serializer(), brand)).apply()
        _brand.value = brand
    }

    /** 가입 화면에서 초대 코드를 확인한 동안만. 저장하지 않는다 */
    fun preview(brand: TeamBrand) { _brand.value = brand }
    fun endPreview() { _brand.value = saved() }

    /** 로그아웃 */
    fun reset() {
        prefs.edit().remove(KEY).apply()
        _brand.value = TeamBrand()
    }

    private companion object { const val KEY = "brand" }
}
