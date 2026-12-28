package com.sitng13.strivesync.signup

import com.sitng13.strivesync.config.Server
import com.sitng13.strivesync.net.SupabaseRpc
import com.sitng13.strivesync.theme.TeamBrand
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/** 초대 코드가 가리키는 곳. 코드 하나로 구단용·센터용 서버와 팀이 모두 정해진다 */
data class InviteMatch(val server: Server, val teamId: String, val ageGroup: String, val brand: TeamBrand) {
    val name: String get() = brand.name ?: "우리 팀"
    /** "용인FC로 가입됩니다", "○○ 센터로 가입됩니다" */
    val joins: String get() = InviteRule.joins(name, server == Server.CENTER)
}

/** 서버 한 곳의 답 */
sealed interface InviteAnswer {
    data class Match(val match: InviteMatch) : InviteAnswer
    data class Refused(val error: String) : InviteAnswer
    data object Unreachable : InviteAnswer
}

sealed interface InviteResult {
    data class Found(val match: InviteMatch) : InviteResult
    data class Choose(val matches: List<InviteMatch>) : InviteResult
    data class Fail(val text: String) : InviteResult
}

/** iPhone Services/InviteCode.swift 의 InviteRule 과 같은 규칙 */
object InviteRule {
    private val reasons = mapOf(
        "expired_code" to "기한이 지난 코드입니다. 코치에게 새 코드를 받아 주세요.",
        "code_exhausted" to "사용 인원이 찬 코드입니다. 코치에게 새 코드를 받아 주세요.",
        "coach_code_not_allowed" to "스태프용 코드입니다. 선수용 코드를 받아 주세요."
    )
    const val INVALID = "유효하지 않은 코드입니다. 받은 코드를 다시 확인해 주세요."
    const val UNREACHABLE = "코드를 확인하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."

    /** account: 이미 만든 계정이 있는 서버. 그 서버의 코드로만 신청할 수 있다 */
    fun decide(answers: List<InviteAnswer>, account: Server? = null): InviteResult {
        val all = answers.filterIsInstance<InviteAnswer.Match>().map { it.match }
        val usable = if (account == null) all else all.filter { it.server == account }
        if (usable.size == 1) return InviteResult.Found(usable[0])
        if (usable.size > 1) return InviteResult.Choose(usable)
        if (all.isNotEmpty()) return InviteResult.Fail("${all[0].server.label} 코드입니다. 지금 계정은 ${account!!.label}용이라 쓸 수 없어요. 로그아웃한 뒤 회원가입에서 새로 가입해 주세요.")
        answers.firstNotNullOfOrNull { (it as? InviteAnswer.Refused)?.let { r -> reasons[r.error] } }?.let { return InviteResult.Fail(it) }
        // 한쪽이라도 확인하지 못했으면 "없는 코드"라고 단정하지 않는다
        return InviteResult.Fail(if (answers.any { it !is InviteAnswer.Refused || it.error != "invalid_code" }) UNREACHABLE else INVALID)
    }

    fun joins(name: String, center: Boolean): String {
        val n = if (center && !name.trimEnd().endsWith("센터")) "$name 센터" else name
        val tail = n.lastOrNull()?.let { if (it in '가'..'힣') (it - '가') % 28 else 0 } ?: 0
        return "$n${if (tail == 0 || tail == 8) "로" else "으로"} 가입됩니다"   // 받침이 없거나 ㄹ 이면 "로"
    }

    /** 가입 버튼을 눌렀을 때 비어 있거나 틀린 칸 */
    fun missing(existing: Boolean, email: String, password: String, code: String, name: String, origin: String, jersey: Int, hasBirth: Boolean): String? {
        val left = buildList {
            if (!existing && email.isBlank()) add("이메일")
            if (!existing && password.length < 8) add("비밀번호(8자 이상)")
            if (code.isBlank()) add("초대 코드")
            if (name.isBlank()) add("이름")
            if (origin.isBlank()) add("원 소속팀")
            if (jersey !in 1..99) add("등번호")
            if (!hasBirth) add("생년월일")
        }
        return if (left.isEmpty()) null else "아직 채우지 않은 칸이 있어요: ${left.joinToString(", ")}"
    }
}

class InviteService(private val rpc: () -> SupabaseRpc) {
    /** 구단용과 센터용 서버에 함께 묻는다 */
    suspend fun find(code: String, account: Server? = null): InviteResult = coroutineScope {
        InviteRule.decide(Server.entries.map { s -> async { ask(s, code) } }.awaitAll(), account)
    }

    private suspend fun ask(server: Server, code: String): InviteAnswer = try {
        val (status, text) = rpc().ask(server, "resolve_invite_code", buildJsonObject { put("p_code", code.trim().uppercase()) })
        val j = rpc().json.parseToJsonElement(text).jsonObject
        fun str(k: String) = j[k]?.jsonPrimitive?.contentOrNull
        when {
            status != 200 -> InviteAnswer.Unreachable
            j["ok"]?.jsonPrimitive?.booleanOrNull == true && !str("team_id").isNullOrBlank() -> InviteAnswer.Match(InviteMatch(
                server, str("team_id")!!, str("age_group") ?: str("team_id")!!.uppercase(),
                TeamBrand(str("team_name"), str("brand_name"), str("logo_url"), j["theme"] as? JsonObject)))
            else -> InviteAnswer.Refused(str("error") ?: "unknown")
        }
    } catch (e: CancellationException) { throw e } catch (e: Exception) { InviteAnswer.Unreachable }
}
