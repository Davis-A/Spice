package app.spice.grocery.sync

import app.spice.grocery.data.ShoppingList
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/** Someone on the same server you can share lists with. [id] is their account id. */
data class Person(val id: String, val name: String)

enum class ShareLevel(val label: String) { NONE("Not shared"), VIEW("Can view"), EDIT("Can edit") }

/** Who one of your lists is shared with, and everyone it could be shared with. */
data class ListSharing(val people: List<Person>, val levels: Map<String, ShareLevel>)

/**
 * Sharing your own lists with other people on your server (SYNC.md, "Sharing"). Works over the network directly
 * rather than through the outbox: sharing needs the server anyway, and the answer should be immediate.
 */
class Sharing(private val client: JmapClient) {
    /** Everyone else on the server, and how [list] is shared with each of them. */
    suspend fun load(list: ShoppingList): ListSharing {
        val me = client.session(refresh = true).primary
        val r = client.call(
            listOf(
                Call("Principal/get", buildJsonObject { put("accountId", me) }, "p"),
                Call("ShoppingList/get", buildJsonObject {
                    put("accountId", me)
                    put("ids", buildJsonArray { add(JsonPrimitive(serverId(list))) })
                    put("properties", buildJsonArray { add(JsonPrimitive("shareWith")) })
                }, "l"),
            ),
            using = Jmap.USING + Jmap.PRINCIPALS,
        )
        r.firstOrNull { it.errorType != null }?.let { throw JmapException("The server said ${it.errorType}") }
        val people = (r[0].args["list"] as JsonArray).map { p ->
            val o = p.jsonObject
            Person(o.str("id")!!, o.str("name") ?: "?")
        }.filter { it.id != me }
        val found = (r[1].args["list"] as JsonArray)
        if (found.isEmpty()) throw JmapException("This list hasn't reached the server yet. Try again in a moment.")
        val shareWith = found[0].jsonObject["shareWith"] as? JsonObject
        val levels = shareWith.orEmpty().mapValues { (_, rights) ->
            if (rights.jsonObject["mayWrite"]?.jsonPrimitive?.booleanOrNull == true) ShareLevel.EDIT else ShareLevel.VIEW
        }
        return ListSharing(people, levels)
    }

    suspend fun set(list: ShoppingList, person: Person, level: ShareLevel) {
        val me = client.session().primary
        val id = serverId(list)
        val r = client.call(listOf(Call("ShoppingList/set", buildJsonObject {
            put("accountId", me)
            put("update", buildJsonObject {
                put(id, buildJsonObject {
                    if (level == ShareLevel.NONE) put("shareWith/${person.id}", JsonNull)
                    else put("shareWith/${person.id}", buildJsonObject { put("mayRead", true); put("mayWrite", level == ShareLevel.EDIT) })
                })
            })
        }, "s"))).single()
        r.errorType?.let { throw JmapException("The server said $it") }
        val problem = (r.args["notUpdated"] as? JsonObject)?.get(id)?.jsonObject
        if (problem != null) throw JmapException(problem.str("description")?.takeIf { it.isNotBlank() } ?: problem.str("type") ?: "not shared")
    }

    /** Your own lists keep their local id on the server. */
    private fun serverId(list: ShoppingList) = list.remoteId ?: list.id
}
