package com.sitng13.strivesync.coach

import android.content.Context
import com.sitng13.strivesync.net.SupabaseRpc
import com.sitng13.strivesync.net.UserText
import kotlinx.serialization.Serializable
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate

@Serializable
data class RosterPlayer(val id: String, val display_name: String? = null)

/** 팀 명단 조회, GPS 저장, 지난번 이름 연결 기억 — iOS TeamRosterService + MappingCache. */
class TeamRosterService(context: Context, private val rpc: SupabaseRpc) {

    @Serializable
    private data class Roster(val ok: Boolean = false, val players: List<RosterPlayer>? = null, val error: String? = null)

    @Serializable
    private data class Result(val ok: Boolean = false, val error: String? = null)

    private val cache = context.getSharedPreferences("strive_gps_mapping", Context.MODE_PRIVATE)

    fun rememberedPlayer(csvName: String): String? = cache.getString(csvName, null)

    fun remember(pairs: Map<String, String>) {
        cache.edit().apply { pairs.forEach { (k, v) -> putString(k, v) } }.apply()
    }

    suspend fun roster(teamId: String): List<RosterPlayer> {
        val r = rpc.json.decodeFromString<Roster>(rpc.rpc("get_team_roster", buildJsonObject { put("p_team_id", teamId) }))
        if (!r.ok) throw SupabaseRpc.RpcException(UserText.clean(r.error, "명단을 불러오지 못했습니다."))
        return r.players.orEmpty()
    }

    /** 파일 하나를 다 올린 뒤 저장된 선수들에게 한 번 알린다. 알리지 못해도 저장은 그대로 성공이다 (supabase/training-data.sql) */
    suspend fun notifyUploaded(teamId: String, date: LocalDate, playerIds: List<String>) {
        if (playerIds.isEmpty()) return
        try {
            rpc.rpc("notify_gps_uploaded", buildJsonObject {
                put("p_team_id", teamId); put("p_date", date.toString()); put("p_period", JsonNull)
                put("p_player_ids", JsonArray(playerIds.map(::JsonPrimitive)))
            })
        } catch (e: CancellationException) { throw e } catch (_: Exception) { }
    }

    /** 성공하면 null, 실패하면 이유 */
    suspend fun submit(playerId: String, date: LocalDate, sessionType: String, s: GpsPlayerSession, note: String?): String? {
        val r = rpc.json.decodeFromString<Result>(rpc.rpc("submit_gps_session", buildJsonObject {
            put("p_player_id", playerId)
            put("p_date", date.toString())
            put("p_session_type", sessionType)
            put("p_gps", s.payload(sessionType))
            note?.let { put("p_note", it) }
        }))
        return if (r.ok) null else UserText.clean(r.error, "저장하지 못했어요")
    }
}
