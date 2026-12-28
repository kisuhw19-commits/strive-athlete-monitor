package com.sitng13.strivesync.net

import com.sitng13.strivesync.auth.SupabaseAuth
import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.config.Server
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.client.statement.readBytes
import io.ktor.http.ContentType
import io.ktor.http.contentType
import io.ktor.http.encodeURLPath
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

/** 로그인한 사용자로 Supabase 함수를 부르는 공용 창구. 실패하면 화면에 보여줄 문구를 담은 RpcException. */
open class SupabaseRpc(private val auth: SupabaseAuth) {

    class RpcException(message: String) : Exception(message)

    val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private val client = HttpClient(OkHttp)

    /** DB 함수 호출 */
    open suspend fun rpc(name: String, body: JsonObject = JsonObject(emptyMap())): String {
        val (status, text) = post("rest/v1/rpc/$name", body)
        if (status !in 200..299) throw RpcException(UserText.clean(text, "처리하지 못했어요. 잠시 뒤 다시 시도해 주세요."))
        return text
    }

    /** 상태 코드가 필요한 DB 함수 호출. anon 이면 로그인 없이 부른다 (가입 전 화면) */
    open suspend fun call(name: String, body: JsonObject = JsonObject(emptyMap()), anon: Boolean = false): Pair<Int, String> = post("rest/v1/rpc/$name", body, anon)

    /** 서버를 정해서 로그인 없이 부른다 (초대 코드가 어느 서버의 것인지 찾을 때) */
    open suspend fun ask(server: Server, name: String, body: JsonObject): Pair<Int, String> {
        val resp = client.post("${server.url}/rest/v1/rpc/$name") {
            header("apikey", server.anonKey)
            header("Authorization", "Bearer ${server.anonKey}")
            contentType(ContentType.Application.Json)
            setBody(body.toString())
        }
        return resp.status.value to resp.bodyAsText()
    }

    /** Edge Function 호출. 거절 사유가 본문에 오므로 상태 코드와 함께 돌려준다 */
    open suspend fun function(name: String, body: JsonObject): Pair<Int, String> = post("functions/v1/$name", body)

    /** 비공개 저장 공간의 파일 받기 */
    open suspend fun file(bucket: String, path: String): ByteArray {
        val token = auth.validAccessToken() ?: throw RpcException(UserText.EXPIRED)
        try {
            val resp = client.get("${Config.SUPABASE_URL}/storage/v1/object/authenticated/$bucket/${path.encodeURLPath()}") {
                header("apikey", Config.SUPABASE_ANON_KEY)
                header("Authorization", "Bearer $token")
            }
            if (resp.status.value != 200) throw RpcException("파일을 불러오지 못했습니다.")
            return resp.readBytes()
        } catch (e: CancellationException) {
            throw e
        } catch (e: RpcException) {
            throw e
        } catch (e: Exception) {
            throw RpcException("인터넷 연결을 확인하고 다시 시도해 주세요.")
        }
    }

    private suspend fun post(path: String, body: JsonObject, anon: Boolean = false): Pair<Int, String> {
        val token = if (anon) Config.SUPABASE_ANON_KEY else auth.validAccessToken() ?: throw RpcException(UserText.EXPIRED)
        try {
            val resp = client.post("${Config.SUPABASE_URL}/$path") {
                header("apikey", Config.SUPABASE_ANON_KEY)
                header("Authorization", "Bearer $token")
                contentType(ContentType.Application.Json)
                setBody(body.toString())
            }
            return resp.status.value to resp.bodyAsText()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            throw RpcException("인터넷 연결을 확인하고 다시 시도해 주세요.")
        }
    }
}
