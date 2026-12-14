package app.spice.grocery.sync

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import okhttp3.sse.EventSources
import java.io.IOException
import java.util.concurrent.TimeUnit

/** A minimal JMAP (RFC 8620) client for the Spice capabilities. */
object Jmap {
    const val CORE = "urn:ietf:params:jmap:core"
    const val LISTS = "urn:x-spice:jmap:lists"
    const val LIBRARY = "urn:x-spice:jmap:library"
    /** RFC 9670: the server's directory of people, for sharing. Only sent when listing them. */
    const val PRINCIPALS = "urn:ietf:params:jmap:principals"
    /** Session capability: invites can be made in the app (`POST /invite`); `mayInvitePeople` for admins. */
    const val INVITES = "urn:x-spice:invites"
    val USING = listOf(CORE, LISTS, LIBRARY)
}

class JmapException(message: String, val unauthorized: Boolean = false, val forbidden: Boolean = false) : IOException(message)

data class Account(val id: String, val name: String, val isPersonal: Boolean, val isReadOnly: Boolean)

data class Session(
    val username: String,
    val apiUrl: String,
    val eventSourceUrl: String,
    val primary: String,
    val accounts: List<Account>,
    /** The server lets this device make invites for your other devices. */
    val canInviteDevices: Boolean = false,
    /** You're an admin: you can make invites for new people too. */
    val canInvitePeople: Boolean = false,
)

/** An invite made in the app: its code and when it stops working (UTC, as the server sent it). */
data class MadeInvite(val code: String, val expiresAt: String)

/** One method call; [id] is the call id. */
data class Call(val name: String, val args: JsonObject, val id: String)

/** One method response. Errors come back with name "error" and the error type in [errorType]. */
data class Reply(val name: String, val args: JsonObject, val id: String) {
    val errorType: String? get() = if (name == "error") args["type"]?.jsonPrimitive?.contentOrNull else null
}

class JmapClient(baseUrl: String, private val token: String, private val http: OkHttpClient = defaultHttp) {
    private val base = baseUrl.trimEnd('/')
    private val json = Json { ignoreUnknownKeys = true }
    private var session: Session? = null

    suspend fun session(refresh: Boolean = false): Session {
        session?.takeIf { !refresh }?.let { return it }
        val body = execute(Request.Builder().url("$base/.well-known/jmap").get())
        val o = json.parseToJsonElement(body).jsonObject
        val accounts = o["accounts"]!!.jsonObject.map { (id, a) ->
            val ao = a.jsonObject
            Account(id, ao.str("name") ?: id, ao["isPersonal"]?.jsonPrimitive?.booleanOrNull == true,
                ao["isReadOnly"]?.jsonPrimitive?.booleanOrNull == true)
        }
        val invites = o.obj("capabilities")?.obj(Jmap.INVITES)
        val s = Session(
            canInviteDevices = invites != null,
            canInvitePeople = invites?.get("mayInvitePeople")?.jsonPrimitive?.booleanOrNull == true,
            username = o.str("username") ?: "",
            apiUrl = o.str("apiUrl") ?: "$base/jmap",
            eventSourceUrl = o.str("eventSourceUrl") ?: "$base/eventsource?types={types}&closeafter={closeafter}&ping={ping}",
            primary = o["primaryAccounts"]?.jsonObject?.str(Jmap.LISTS) ?: throw JmapException("server has no Spice lists account"),
            accounts = accounts,
        )
        session = s
        return s
    }

    suspend fun call(calls: List<Call>, using: List<String> = Jmap.USING): List<Reply> {
        if (calls.isEmpty()) return emptyList()
        val s = session()
        val req = buildJsonObject {
            put("using", buildJsonArray { using.forEach { add(JsonPrimitive(it)) } })
            // Which app and build sent this, for the server's log (other JMAP servers ignore unknown properties).
            put("client", JsonPrimitive("android"))
            put("client_git_version", JsonPrimitive(app.spice.grocery.BuildConfig.GIT_VERSION))
            put("methodCalls", buildJsonArray {
                calls.forEach { c -> add(buildJsonArray { add(JsonPrimitive(c.name)); add(c.args); add(JsonPrimitive(c.id)) }) }
            })
        }
        val body = execute(
            Request.Builder().url(s.apiUrl).post(req.toString().toRequestBody("application/json".toMediaType())),
        )
        return json.parseToJsonElement(body).jsonObject["methodResponses"]!!.jsonArray.map {
            val a = it.jsonArray
            Reply(a[0].jsonPrimitive.content, a[1].jsonObject, a[2].jsonPrimitive.content)
        }
    }

    /** `POST /invite`: an invite for another of your devices, or (admins) for new people. */
    suspend fun makeInvite(people: Boolean, signOutOthers: Boolean): MadeInvite {
        val req = buildJsonObject {
            put("kind", if (people) "people" else "device")
            put("signOutOthers", signOutOthers)
        }
        val body = try {
            execute(Request.Builder().url("$base/invite").post(req.toString().toRequestBody("application/json".toMediaType())))
        } catch (e: JmapException) {
            if (e.forbidden) throw JmapException("only admins can invite new people") else throw e
        }
        val o = json.parseToJsonElement(body).jsonObject
        return MadeInvite(o.str("code") ?: throw JmapException("the server sent no code"), o.str("expiresAt") ?: "")
    }

    /** RFC 8620 §7.3 push. [onState] gets each StateChange's "changed" map. */
    suspend fun listen(onState: (JsonObject) -> Unit, onClosed: (Throwable?) -> Unit): EventSource {
        val url = session().eventSourceUrl.replace("{types}", "*").replace("{closeafter}", "no").replace("{ping}", "60")
        val req = Request.Builder().url(url).header("Authorization", "Bearer $token").header("Accept", "text/event-stream").build()
        val client = http.newBuilder().readTimeout(150, TimeUnit.SECONDS).build()
        return EventSources.createFactory(client).newEventSource(req, object : EventSourceListener() {
            override fun onEvent(eventSource: EventSource, id: String?, type: String?, data: String) {
                if (type != "state") return
                runCatching { json.parseToJsonElement(data).jsonObject["changed"]?.jsonObject }.getOrNull()?.let(onState)
            }
            override fun onClosed(eventSource: EventSource) = onClosed(null)
            override fun onFailure(eventSource: EventSource, t: Throwable?, response: okhttp3.Response?) =
                onClosed(t ?: JmapException("push failed: ${response?.code}"))
        })
    }

    private suspend fun execute(b: Request.Builder): String = withContext(Dispatchers.IO) {
        val req = b.header("Authorization", "Bearer $token").header("Accept", "application/json").build()
        http.newCall(req).execute().use { resp ->
            val text = resp.body.string()
            when {
                resp.code == 401 -> throw JmapException(
                    "this device has been signed out of the server. Disconnect, then sign in again with a new invite",
                    unauthorized = true,
                )
                resp.code == 403 -> throw JmapException("not allowed", forbidden = true)
                !resp.isSuccessful -> throw JmapException("server error ${resp.code}: ${text.take(200)}")
                else -> text
            }
        }
    }

    companion object {
        val defaultHttp: OkHttpClient by lazy {
            OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).build()
        }
    }
}

internal fun JsonObject.str(k: String): String? = (this[k] as? JsonPrimitive)?.contentOrNull
internal fun JsonObject.obj(k: String): JsonObject? = this[k] as? JsonObject
internal fun JsonObject.arr(k: String): JsonArray? = this[k] as? JsonArray
internal fun JsonElement?.strings(): List<String> = (this as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
