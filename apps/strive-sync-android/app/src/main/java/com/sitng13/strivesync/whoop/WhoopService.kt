package com.sitng13.strivesync.whoop

import android.net.Uri
import com.sitng13.strivesync.auth.SupabaseAuth
import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.net.SupabaseRpc
import kotlinx.serialization.Serializable

@Serializable
data class WhoopStatus(
    val ok: Boolean = false,
    val connected: Boolean? = null,
    val last_pull_at: String? = null,
    val last_pull_error: String? = null
)

@Serializable
private data class WhoopLink(val ok: Boolean, val state: String? = null)

/** WHOOP 연결 상태·해제. 토큰 교환과 저장은 서버(whoop-oauth-callback)가 한다 — iOS WhoopService 와 동일. */
class WhoopService(private val auth: SupabaseAuth, private val rpc: SupabaseRpc) {

    /** 브라우저로 열 주소. 연결이 끝나면 서버가 com.sitng13.strivesync:// 로 앱을 다시 연다 */
    suspend fun authorizeUri(): Uri? {
        auth.validAccessToken() ?: return null
        // 서버가 준 일회용 번호(supabase/whoop-link.sql). 로그인 값은 앱 밖으로 보내지 않는다
        val state = rpc.json.decodeFromString<WhoopLink>(rpc.rpc("start_my_whoop_link")).state
            ?: throw SupabaseRpc.RpcException("WHOOP 연결 화면을 열지 못했어요. 다시 눌러 주세요.")
        return Uri.parse("https://api.prod.whoop.com/oauth/oauth2/auth").buildUpon()
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("client_id", Config.WHOOP_CLIENT_ID)
            .appendQueryParameter("redirect_uri", "${Config.SUPABASE_URL}/functions/v1/whoop-oauth-callback")
            .appendQueryParameter("scope", "offline read:profile read:recovery read:cycles read:sleep read:workout read:body_measurement")
            .appendQueryParameter("state", state)
            .build()
    }

    suspend fun status(): WhoopStatus? =
        try { rpc.json.decodeFromString<WhoopStatus>(rpc.rpc("is_my_whoop_connected")) }
        catch (e: SupabaseRpc.RpcException) { null }
        catch (e: IllegalArgumentException) { null }

    suspend fun disconnect() { rpc.rpc("disconnect_my_whoop") }
}
