package app.spice.grocery.sync

import android.net.Uri
import androidx.core.net.toUri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/** An invite from `spice-server invite` (SYNC.md, "Signing in"): `spice://join?server=…&code=…[&group=1]`. */
data class Invite(val server: String, val code: String, val group: Boolean = false) {
    val host: String get() = runCatching { server.toUri().host }.getOrNull() ?: server

    companion object {
        private val LINK = Regex("""spice://join\?\S+""")

        /** Finds an invite link anywhere in [text] (a whole texted message is fine). */
        fun parse(text: String): Invite? {
            val link = LINK.find(text)?.value ?: return null
            val uri = runCatching { link.toUri() }.getOrNull() ?: return null
            val server = uri.getQueryParameter("server")?.trim()?.trimEnd('/') ?: return null
            val code = uri.getQueryParameter("code")?.trim() ?: return null
            if (server.isEmpty() || code.isEmpty()) return null
            return Invite(server, code, uri.getQueryParameter("group") == "1")
        }

        fun fromUri(uri: Uri?): Invite? = uri?.takeIf { it.scheme == "spice" && it.host == "join" }?.let { parse(it.toString()) }
    }
}

sealed interface JoinResult {
    data class Joined(val token: String, val username: String, val name: String) : JoinResult
    data object NameRequired : JoinResult
    data class Failed(val message: String) : JoinResult
}

/** `POST {server}/join`: swap an invite code for this phone's own token. */
suspend fun redeemInvite(invite: Invite, device: String, name: String?): JoinResult = withContext(Dispatchers.IO) {
    val body = buildJsonObject {
        put("code", invite.code)
        put("device", device)
        if (!name.isNullOrBlank()) put("name", name.trim())
    }
    val req = Request.Builder().url("${invite.server.trimEnd('/')}/join")
        .post(body.toString().toRequestBody("application/json".toMediaType())).build()
    try {
        JmapClient.defaultHttp.newCall(req).execute().use { resp ->
            val json = runCatching { Json.parseToJsonElement(resp.body.string()).jsonObject }.getOrDefault(JsonObject(emptyMap()))
            when {
                resp.isSuccessful && json.str("token") != null ->
                    JoinResult.Joined(json.str("token")!!, json.str("username") ?: "", json.str("name") ?: "")
                json.str("type") == "nameRequired" -> JoinResult.NameRequired
                json.str("type") == "invalidInvite" -> JoinResult.Failed("This invite has expired or been used up. Ask for a new one.")
                else -> JoinResult.Failed("The server said ${resp.code}")
            }
        }
    } catch (e: java.io.IOException) {
        JoinResult.Failed("Couldn't reach ${invite.host}: ${e.message ?: e.javaClass.simpleName}")
    }
}
