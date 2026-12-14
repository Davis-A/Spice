package app.spice.grocery.sync

import androidx.room.withTransaction
import app.spice.grocery.data.ChangeLogEntry
import app.spice.grocery.data.Hlc
import app.spice.grocery.data.Ids
import app.spice.grocery.data.Item
import app.spice.grocery.data.ItemState
import app.spice.grocery.data.ShoppingList
import app.spice.grocery.data.SpiceDatabase
import app.spice.grocery.data.SyncRow
import app.spice.grocery.data.SyncState
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * One sync pass (SYNC.md, "Client"): pull every account's changes, push the outbox, then pull again if
 * anything was pushed. Local writes always go through [app.spice.grocery.data.Repository], which logs them;
 * this class writes through the DAOs directly so that what it applies isn't logged back out.
 */
class SyncEngine(private val db: SpiceDatabase, private val client: JmapClient, private val hlc: Hlc) {
    private val ad = Adapters(db)
    private val log = db.changeLog()
    private val sync = db.sync()
    private val listDao = db.lists()
    private val itemDao = db.items()

    /** [lost]: lists shared with you that this sync removed (their owner stopped sharing them, or deleted them). */
    data class Report(val pulled: Int, val pushed: Int, val problems: List<String>, val session: Session, val lost: List<ShoppingList> = emptyList())

    private var primary = ""
    private var accounts: Map<String, Account> = emptyMap()
    private val problems = mutableListOf<String>()
    private val lost = mutableListOf<ShoppingList>()

    suspend fun sync(): Report {
        problems.clear()
        lost.clear()
        val s = client.session(refresh = true)
        primary = s.primary
        accounts = s.accounts.associateBy { it.id }
        dropLostAccounts()
        if (sync.state(primary, ad.lists.type) == null) queueInitialUpload()
        var pulled = 0
        for (acct in s.accounts) pulled += pull(acct)
        val pushed = push()
        if (pushed > 0) for (acct in s.accounts) pulled += pull(acct)
        return Report(pulled, pushed, problems.toList(), s, lost.toList())
    }

    /**
     * Send local changes and nothing else: one request (plus the session, if not already known). For when the app is
     * going away and may be frozen or ended any moment; the next full sync fetches whatever others changed. Safe
     * without a fetch first: edits are field patches, and stale state changes are caught by expectedStates as usual.
     * Does nothing before the first full sync (that uploads everything, and goes the normal way).
     */
    suspend fun flush(): Int {
        problems.clear()
        lost.clear()
        val s = client.session(refresh = false)
        primary = s.primary
        accounts = s.accounts.associateBy { it.id }
        if (sync.state(primary, ad.lists.type) == null) return 0
        return push()
    }

    @Suppress("UNCHECKED_CAST")
    private fun Adapter<*>.any() = this as Adapter<Any>

    private fun shared(accountId: String): Account? = accounts[accountId]?.takeIf { it.id != primary }

    // ------------------------------------------------------------------ accounts

    /** Lists whose owner stopped sharing them disappear, with their items. */
    private suspend fun dropLostAccounts() = db.withTransaction {
        for (l in listDao.shared()) {
            val acct = l.accountId ?: continue
            if (acct in accounts) continue
            if (!l.deleted) lost += l
            for (id in itemDao.idsInListIncludingDeleted(l.id)) {
                log.clear("item", id); sync.deleteRow("item", id)
            }
            itemDao.purgeList(l.id)
            log.clear("list", l.id); sync.deleteRow("list", l.id)
            listDao.purge(l.id)
            sync.deleteStatesFor(acct)
            sync.deleteRowsFor(acct)
        }
    }

    /** First connection: everything you have is queued for upload ("*" marks it as such). */
    private suspend fun queueInitialUpload() = db.withTransaction {
        val stamp = hlc.now()
        for (a in ad.all) {
            val aa = a.any()
            for (id in aa.ownIds()) {
                val row = aa.get(id) ?: continue
                if (aa.isDeleted(row) || sync.row(a.entity, id) != null) continue
                log.insert(ChangeLogEntry(entity = a.entity, rowId = id, field = "*", value = null, hlc = stamp))
            }
        }
    }

    // ------------------------------------------------------------------ pull

    private fun args(accountId: String, vararg kv: Pair<String, JsonElement>) = buildJsonObject {
        put("accountId", accountId)
        kv.forEach { (k, v) -> put(k, v) }
    }

    private fun ref(callId: String, name: String, path: String) = buildJsonObject {
        put("resultOf", callId); put("name", name); put("path", path)
    }

    private suspend fun pull(acct: Account): Int {
        val personal = acct.id == primary
        var pending = ad.all.filter { personal || it.shareable }
        val fullNeeded = mutableSetOf<String>()
        var n = 0
        while (pending.isNotEmpty()) {
            val calls = mutableListOf<Call>()
            val plan = pending.map { a ->
                val since = if (a.type in fullNeeded) null else sync.state(acct.id, a.type)
                if (since == null) {
                    calls += Call("${a.type}/get", args(acct.id, "ids" to JsonNull), "${a.type}:full")
                } else {
                    calls += Call("${a.type}/changes", args(acct.id, "sinceState" to JsonPrimitive(since), "maxChanges" to JsonPrimitive(1000)), "${a.type}:ch")
                    for ((suffix, path) in listOf("cr" to "/created", "up" to "/updated")) {
                        calls += Call("${a.type}/get", args(acct.id, "#ids" to ref("${a.type}:ch", "${a.type}/changes", path)), "${a.type}:$suffix")
                    }
                }
                a to since
            }
            val replies = client.call(calls).associateBy { it.id }
            val again = mutableListOf<Adapter<*>>()
            db.withTransaction {
                for ((a, since) in plan) {
                    val aa = a.any()
                    if (since == null) {
                        val r = replies["${a.type}:full"] ?: continue
                        if (r.errorType != null) { problems += "${a.type}: ${r.errorType}"; continue }
                        val firstContact = a.type !in fullNeeded
                        val seen = HashSet<String>()
                        for (j in r.args.arr("list").orEmpty()) {
                            seen += apply(acct, aa, j as JsonObject, firstContact); n++
                        }
                        // Anything we had from this account that the server no longer has was destroyed.
                        for (id in sync.rowIds(a.entity, acct.id)) if (id !in seen) applyDestroyed(aa, id)
                        r.args.str("state")?.let { sync.putState(SyncState(acct.id, a.type, it)) }
                    } else {
                        val ch = replies["${a.type}:ch"] ?: continue
                        when (ch.errorType) {
                            null -> {}
                            "cannotCalculateChanges" -> { fullNeeded += a.type; again += a; continue }
                            else -> { problems += "${a.type}: ${ch.errorType}"; continue }
                        }
                        for (suffix in listOf("cr", "up")) {
                            for (j in replies["${a.type}:$suffix"]?.args?.arr("list").orEmpty()) {
                                apply(acct, aa, j as JsonObject, firstContact = false); n++
                            }
                        }
                        for (rid in ch.args["destroyed"].strings()) applyDestroyed(aa, aa.localId(shared(acct.id)?.id, rid))
                        ch.args.str("newState")?.let { sync.putState(SyncState(acct.id, a.type, it)) }
                        if ((ch.args["hasMoreChanges"] as? JsonPrimitive)?.content == "true") again += a
                    }
                }
            }
            pending = again
        }
        return n
    }

    /**
     * Store the server's copy, keeping any field changed locally since the last push (it goes out next).
     * On first contact the server's copy wins outright.
     */
    private suspend fun apply(acct: Account, a: Adapter<Any>, j: JsonObject, firstContact: Boolean): String {
        val shared = shared(acct.id)
        val id = a.localId(shared?.id, j.str("id")!!)
        val existing = a.get(id)
        if (firstContact) log.clear(a.entity, id)
        val pending = log.pendingFields(a.entity, id).toSet()
        val stamp = hlc.now()
        var row = a.fromJson(id, shared, j, existing, stamp)
        if (existing != null && pending.isNotEmpty()) {
            row = if ("*" in pending || "id" in pending) existing
            else {
                val local = a.toJson(existing)
                val merged = JsonObject(j + local.filterKeys { it in pending })
                a.withDeleted(a.fromJson(id, shared, merged, existing, stamp), if ("deleted" in pending) a.isDeleted(existing) else false)
            }
        }
        a.upsert(row)
        // A pending state change or delete was decided against the old state: keep that as its base so the
        // server can tell it's stale (expectedStates).
        val base = if ("state" in pending || "deleted" in pending) sync.row(a.entity, id)?.baseState else j.str("state")
        sync.putRow(SyncRow(a.entity, id, acct.id, base))
        return id
    }

    private suspend fun applyDestroyed(a: Adapter<Any>, id: String) {
        val existing = a.get(id)
        if (existing == null) { sync.deleteRow(a.entity, id); return }
        if (existing is ShoppingList && existing.accountId != null && !existing.deleted) lost += existing
        // Someone deleted it while you were putting it in the cart: what happened in the shop wins.
        if (existing is Item && !existing.deleted && "state" in log.pendingFields("item", id) &&
            existing.state == ItemState.CART
        ) {
            resurrect(existing); return
        }
        localDelete(a, existing)
    }

    private suspend fun localDelete(a: Adapter<Any>, row: Any) {
        val id = a.id(row)
        a.upsert(a.withDeleted(row, true))
        log.clear(a.entity, id)
        sync.deleteRow(a.entity, id)
    }

    /** Re-add an item the server destroyed, under a new id (the old one is a tombstone there). */
    private suspend fun resurrect(item: Item) {
        val copy = item.copy(id = Ids.newId(), deleted = false, updatedAt = hlc.now())
        itemDao.upsert(copy)
        log.insert(ChangeLogEntry(entity = "item", rowId = copy.id, field = "id", value = copy.id, hlc = copy.updatedAt))
        itemDao.upsert(item.copy(deleted = true))
        log.clear("item", item.id)
        sync.deleteRow("item", item.id)
    }

    // ------------------------------------------------------------------ push

    private enum class Kind { CREATE, UPDATE, DESTROY }

    private class Op(
        val a: Adapter<Any>, val localId: String, val row: Any, val upTo: Long, val fields: Set<String>,
        val kind: Kind, val account: String, val rid: String, val json: JsonObject? = null,
        val expected: String? = null, val sentState: String? = null,
    )

    private suspend fun push(): Int {
        val entries = log.all()
        if (entries.isEmpty()) return 0
        val ops = mutableListOf<Op>()
        for ((key, es) in entries.groupBy { it.entity to it.rowId }) {
            val (entity, id) = key
            val upTo = es.maxOf { it.seq }
            val a = ad.byEntity[entity]?.any()
            val row = a?.get(id)
            if (a == null || row == null) { log.clear(entity, id, upTo); continue }
            val fields = es.map { it.field }.toSet()
            val account = a.accountOf(row) ?: primary
            val remote = sync.row(entity, id)
            val rid = a.remoteId(row)
            when {
                a.isDeleted(row) ->
                    if (remote == null) log.clear(entity, id, upTo)
                    else ops += Op(a, id, row, upTo, fields, Kind.DESTROY, remote.accountId, rid, expected = remote.baseState)
                remote == null -> ops += Op(a, id, row, upTo, fields, Kind.CREATE, account, rid, a.toJson(row), sentState = a.state(row))
                remote.accountId != account -> {
                    // Moved between accounts (e.g. into a list someone shared with you): destroy there, create here.
                    ops += Op(a, id, row, upTo, fields, Kind.DESTROY, remote.accountId, rid)
                    ops += Op(a, id, row, upTo, fields, Kind.CREATE, account, rid, a.toJson(row), sentState = a.state(row))
                }
                else -> {
                    val full = a.toJson(row)
                    val patch = if ("*" in fields || "id" in fields) full else JsonObject(full.filterKeys { it in fields })
                    if (patch.isEmpty()) { log.clear(entity, id, upTo); continue }
                    val expected = if ("state" in patch) remote.baseState else null
                    ops += Op(a, id, row, upTo, fields, Kind.UPDATE, account, rid, patch, expected, a.state(row))
                }
            }
        }
        if (ops.isEmpty()) return 0

        val calls = mutableListOf<Call>()
        val opsByCall = mutableMapOf<String, List<Op>>()
        for ((account, aops) in ops.groupBy { it.account }) {
            for (a in ad.all) {
                val mine = aops.filter { it.a.entity == a.entity }
                if (mine.isEmpty()) continue
                val callId = "$account:${a.type}"
                val args = buildJsonObject {
                    put("accountId", account)
                    mine.filter { it.kind == Kind.CREATE }.takeIf { it.isNotEmpty() }?.let { c ->
                        put("create", JsonObject(c.associate { it.rid to it.json!! }))
                    }
                    mine.filter { it.kind == Kind.UPDATE }.takeIf { it.isNotEmpty() }?.let { u ->
                        put("update", JsonObject(u.associate { it.rid to it.json!! }))
                    }
                    mine.filter { it.kind == Kind.DESTROY }.takeIf { it.isNotEmpty() }?.let { d ->
                        put("destroy", JsonArray(d.map { JsonPrimitive(it.rid) }))
                    }
                    val expected = mine.filter { it.expected != null && it.kind != Kind.CREATE }
                    if (a === ad.items && expected.isNotEmpty()) {
                        put("expectedStates", JsonObject(expected.associate { it.rid to JsonPrimitive(it.expected) }))
                    }
                }
                calls += Call("${a.type}/set", args, callId)
                opsByCall[callId] = mine
            }
        }
        val replies = client.call(calls)
        val refetch = mutableListOf<Pair<String, Op>>()
        db.withTransaction {
            for (r in replies) {
                val mine = opsByCall[r.id] ?: continue
                if (r.errorType != null) { problems += "${r.id}: ${r.errorType}"; continue } // kept for a retry
                val created = r.args.obj("created")
                val notCreated = r.args.obj("notCreated")
                val updated = r.args.obj("updated")
                val notUpdated = r.args.obj("notUpdated")
                val destroyed = r.args["destroyed"].strings().toSet()
                val notDestroyed = r.args.obj("notDestroyed")
                for (op in mine.sortedBy { it.kind != Kind.DESTROY }) {
                    val e = op.a.entity
                    when (op.kind) {
                        Kind.CREATE -> when {
                            created?.containsKey(op.rid) == true -> {
                                sync.putRow(SyncRow(e, op.localId, op.account, op.sentState))
                                log.clear(e, op.localId, op.upTo)
                            }
                            else -> when (val err = notCreated?.obj(op.rid)?.str("type")) {
                                "alreadyExists" -> {
                                    sync.putRow(SyncRow(e, op.localId, op.account, op.sentState))
                                    log.clear(e, op.localId, op.upTo)
                                    refetch += op.account to op
                                }
                                "idDestroyed" ->
                                    // An undo after the delete was already synced comes back under a new id.
                                    if (op.row is Item && "*" !in op.fields) resurrect(op.row) else localDelete(op.a, op.row)
                                else -> { problems += "create ${op.a.type} ${op.rid}: $err"; log.clear(e, op.localId, op.upTo) }
                            }
                        }
                        Kind.UPDATE -> when {
                            updated?.containsKey(op.rid) == true -> {
                                log.clear(e, op.localId, op.upTo)
                                if (op.sentState != null && "state" in op.json!!) {
                                    sync.putRow(SyncRow(e, op.localId, op.account, op.sentState))
                                }
                            }
                            notUpdated?.obj(op.rid)?.str("type") == "notFound" -> applyDestroyed(op.a, op.localId)
                            else -> {
                                // A stale move that lost (itemStateConflict) or something we may not change: take the server's copy.
                                log.clear(e, op.localId, op.upTo)
                                refetch += op.account to op
                            }
                        }
                        Kind.DESTROY -> when {
                            op.rid in destroyed || notDestroyed?.obj(op.rid)?.str("type") == "notFound" -> {
                                if (sync.row(e, op.localId)?.accountId == op.account) sync.deleteRow(e, op.localId)
                                log.clear(e, op.localId, op.upTo)
                            }
                            else -> { log.clear(e, op.localId, op.upTo); refetch += op.account to op }
                        }
                    }
                }
            }
        }
        refetch(refetch)
        return ops.size
    }

    private suspend fun refetch(what: List<Pair<String, Op>>) {
        if (what.isEmpty()) return
        val groups = what.groupBy { (acct, op) -> acct to op.a }
        val calls = groups.keys.mapIndexed { i, (acct, a) ->
            Call("${a.type}/get", args(acct, "ids" to JsonArray(groups[acct to a]!!.map { JsonPrimitive(it.second.rid) }.distinct())), "r$i")
        }
        val replies = client.call(calls).associateBy { it.id }
        db.withTransaction {
            groups.keys.forEachIndexed { i, (acct, a) ->
                val r = replies["r$i"] ?: return@forEachIndexed
                val account = accounts[acct] ?: return@forEachIndexed
                for (j in r.args.arr("list").orEmpty()) apply(account, a, j as JsonObject, firstContact = false)
                for (rid in r.args["notFound"].strings()) applyDestroyed(a, a.localId(shared(acct)?.id, rid))
            }
        }
    }

}
