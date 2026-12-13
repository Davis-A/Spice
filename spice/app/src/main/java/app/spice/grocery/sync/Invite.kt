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

/**
 * An invite (SYNC.md, "Signing in"), from any of its link forms:
 * * `https://<server>/join?code=…[&group=1]`: the shared link; the server is everything before `/join`;
 * * `spice://join?server=…&code=…[&group=1]`: this app's own link;
 * * `<web app>?server=…&code=…[&group=1]`: the web app's link.
 */
data class Invite(val server: String, val code: String, val group: Boolean = false) {
    val host: String get() = runCatching { server.toUri().host }.getOrNull() ?: server

    companion object {
        private val APP_LINK = Regex("""spice://join\?\S+""")
        private val WEB_LINK = Regex("""https?://\S+""")

        /** Finds an invite link anywhere in [text] (a whole texted message is fine). */
        fun parse(text: String): Invite? {
            APP_LINK.find(text)?.value?.let { link -> fromParams(link)?.let { return it } }
            for (m in WEB_LINK.findAll(text)) {
                val link = m.value.trimEnd('.', ',', ')', '!', '?')
                // The web app's form carries the server; the shared form is <server>/join?code=….
                fromParams(link)?.let { return it }
                val uri = runCatching { link.toUri() }.getOrNull() ?: continue
                val code = uri.getQueryParameter("code")?.trim()?.takeIf { it.isNotEmpty() } ?: continue
                val path = uri.path ?: continue
                if (!path.endsWith("/join")) continue
                val server = "${uri.scheme}://${uri.encodedAuthority}${path.removeSuffix("/join")}".trimEnd('/')
                return Invite(server, code, uri.getQueryParameter("group") == "1")
            }
            return null
        }

        private fun fromParams(link: String): Invite? {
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
