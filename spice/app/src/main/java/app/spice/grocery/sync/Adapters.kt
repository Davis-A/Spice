package app.spice.grocery.sync

import app.spice.grocery.data.Barcode
import app.spice.grocery.data.Bundle
import app.spice.grocery.data.ListRef
import app.spice.grocery.data.CombinedList
import app.spice.grocery.data.BundleItem
import app.spice.grocery.data.CatalogItem
import app.spice.grocery.data.Category
import app.spice.grocery.data.Ids
import app.spice.grocery.data.Item
import app.spice.grocery.data.ItemState
import app.spice.grocery.data.ShoppingList
import app.spice.grocery.data.SpiceDatabase
import app.spice.grocery.data.Units
import app.spice.grocery.data.nameKey
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant

/**
 * Maps one local table to its JMAP type (SYNC.md, "Types"). JSON property names match the Kotlin field
 * names, so a change-log field name is also the property to send.
 */
abstract class Adapter<T : Any>(val entity: String, val type: String, val shareable: Boolean) {
    abstract suspend fun get(id: String): T?
    abstract suspend fun upsert(row: T)
    abstract fun id(row: T): String
    abstract fun isDeleted(row: T): Boolean
    abstract fun withDeleted(row: T, deleted: Boolean): T
    /** Every row in your own account, for the first upload. */
    abstract suspend fun ownIds(): List<String>
    /** The account a row belongs to; null means your own. */
    open suspend fun accountOf(row: T): String? = null
    open suspend fun remoteId(row: T): String = id(row)
    open suspend fun localId(account: String?, remoteId: String): String = remoteId
    abstract suspend fun toJson(row: T): JsonObject
    /** Build the local row from the server's copy. [shared] is the owner's account for a shared list's rows. */
    abstract suspend fun fromJson(localId: String, shared: Account?, j: JsonObject, existing: T?, stamp: String): T
    /** ListItem state, for expectedStates. */
    open fun state(row: T): String? = null
}

internal fun Long?.date(): JsonElement = this?.let { JsonPrimitive(Instant.ofEpochMilli(it).toString()) } ?: JsonNull
internal fun JsonObject.ms(k: String): Long? = str(k)?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }
private fun JsonObject.num(k: String): Double? = (this[k] as? JsonPrimitive)?.doubleOrNull
private fun JsonObject.int(k: String): Int? = (this[k] as? JsonPrimitive)?.intOrNull
private fun String?.orNull(): JsonElement = this?.let { JsonPrimitive(it) } ?: JsonNull
private fun Double?.orNull(): JsonElement = this?.let { JsonPrimitive(it) } ?: JsonNull

fun ItemState.wire(): String = name.lowercase()
fun itemState(s: String?): ItemState = ItemState.entries.firstOrNull { it.wire() == s } ?: ItemState.BUY

class Adapters(db: SpiceDatabase) {
    private val listDao = db.lists()
    private val itemDao = db.items()
    private val categoryDao = db.categories()
    private val catalogDao = db.catalog()
    private val barcodeDao = db.barcodes()
    private val bundleDao = db.bundles()
    private val combinedDao = db.combinedLists()

    val lists = object : Adapter<ShoppingList>("list", "ShoppingList", shareable = true) {
        override suspend fun get(id: String) = listDao.get(id)
        override suspend fun upsert(row: ShoppingList) = listDao.upsert(row)
        override fun id(row: ShoppingList) = row.id
        override fun isDeleted(row: ShoppingList) = row.deleted
        override fun withDeleted(row: ShoppingList, deleted: Boolean) = row.copy(deleted = deleted)
        override suspend fun ownIds() = listDao.allIds().filter { listDao.get(it)?.accountId == null }
        override suspend fun accountOf(row: ShoppingList) = row.accountId
        override suspend fun remoteId(row: ShoppingList) = row.remoteId ?: row.id

        /** Shared lists get local ids of their own: two people's seeded "Main List"s share an id. */
        override suspend fun localId(account: String?, remoteId: String): String =
            if (account == null) remoteId
            else listDao.byRemote(account, remoteId)?.id ?: Ids.seedId("shared-list:$account:$remoteId")

        override suspend fun toJson(row: ShoppingList) = buildJsonObject {
            put("name", JsonPrimitive(row.name))
            put("sortKey", JsonPrimitive(row.sortKey))
            put("sideActivityAt", row.sideActivityAt.date())
            put("createdAt", row.createdAt.date())
        }

        override suspend fun fromJson(localId: String, shared: Account?, j: JsonObject, existing: ShoppingList?, stamp: String): ShoppingList {
            val name = j.str("name") ?: existing?.name ?: "List"
            val canWrite = j.obj("myRights")?.get("mayWrite")?.jsonPrimitive?.content?.toBooleanStrictOrNull() ?: true
            return ShoppingList(
                id = localId, name = name, nameKey = nameKey(name), sortKey = j.str("sortKey") ?: "a0",
                sideActivityAt = j.ms("sideActivityAt"), createdAt = j.ms("createdAt") ?: 0,
                updatedAt = existing?.updatedAt ?: stamp, deleted = false,
                accountId = shared?.id, remoteId = if (shared != null) j.str("id") else null,
                ownerName = shared?.name, canWrite = canWrite,
            )
        }
    }

    val items = object : Adapter<Item>("item", "ListItem", shareable = true) {
        override suspend fun get(id: String) = itemDao.get(id)
        override suspend fun upsert(row: Item) = itemDao.upsert(row)
        override fun id(row: Item) = row.id
        override fun isDeleted(row: Item) = row.deleted
        override fun withDeleted(row: Item, deleted: Boolean) = row.copy(deleted = deleted)
        override suspend fun ownIds() = itemDao.ownIds()
        override suspend fun accountOf(row: Item) = listDao.get(row.listId)?.accountId
        override fun state(row: Item) = row.state.wire()

        override suspend fun toJson(row: Item) = buildJsonObject {
            val list = listDao.get(row.listId)
            put("listId", JsonPrimitive(list?.remoteId ?: row.listId))
            put("state", JsonPrimitive(row.state.wire()))
            put("name", JsonPrimitive(row.name))
            put("bundleName", row.bundleName.orNull())
            put("notes", JsonPrimitive(row.notes))
            put("amount", row.amount.orNull())
            put("unit", JsonPrimitive(row.unit))
            put("sortKey", JsonPrimitive(row.sortKey))
            put("addedAt", row.addedAt.date())
            put("stateChangedAt", row.stateChangedAt.date())
            put("createdAt", row.createdAt.date())
        }

        override suspend fun fromJson(localId: String, shared: Account?, j: JsonObject, existing: Item?, stamp: String): Item {
            val name = j.str("name") ?: existing?.name ?: "?"
            val listId = lists.localId(shared?.id, j.str("listId") ?: "")
            return Item(
                id = localId, listId = listId, state = itemState(j.str("state")), name = name, nameKey = nameKey(name),
                bundleName = j.str("bundleName"), notes = j.str("notes") ?: "", amount = j.num("amount"),
                unit = j.str("unit") ?: Units.UNIT, sortKey = j.str("sortKey") ?: "a0",
                addedAt = j.ms("addedAt") ?: 0, stateChangedAt = j.ms("stateChangedAt") ?: 0,
                createdAt = j.ms("createdAt") ?: 0, updatedAt = existing?.updatedAt ?: stamp, deleted = false,
            )
        }
    }

    val categories = object : Adapter<Category>("category", "Category", shareable = false) {
        override suspend fun get(id: String) = categoryDao.get(id)
        override suspend fun upsert(row: Category) = categoryDao.upsert(row)
        override fun id(row: Category) = row.id
        override fun isDeleted(row: Category) = row.deleted
        override fun withDeleted(row: Category, deleted: Boolean) = row.copy(deleted = deleted)
        override suspend fun ownIds() = categoryDao.allIds()
        override suspend fun toJson(row: Category) = buildJsonObject {
            put("name", JsonPrimitive(row.name))
            put("colorIndex", JsonPrimitive(row.colorIndex))
            put("sortKey", JsonPrimitive(row.sortKey))
            put("createdAt", row.createdAt.date())
        }
        override suspend fun fromJson(localId: String, shared: Account?, j: JsonObject, existing: Category?, stamp: String): Category {
            val name = j.str("name") ?: existing?.name ?: "?"
            return Category(localId, name, nameKey(name), j.int("colorIndex") ?: 0, j.str("sortKey") ?: "a0",
                j.ms("createdAt") ?: 0, existing?.updatedAt ?: stamp)
        }
    }

    val catalog = object : Adapter<CatalogItem>("catalog", "CatalogItem", shareable = false) {
        override suspend fun get(id: String) = catalogDao.get(id)
        override suspend fun upsert(row: CatalogItem) = catalogDao.upsert(row)
        override fun id(row: CatalogItem) = row.id
        override fun isDeleted(row: CatalogItem) = row.deleted
        override fun withDeleted(row: CatalogItem, deleted: Boolean) = row.copy(deleted = deleted)
        override suspend fun ownIds() = catalogDao.allIds()
        override suspend fun toJson(row: CatalogItem) = buildJsonObject {
            put("name", JsonPrimitive(row.name))
            put("categoryId", JsonPrimitive(row.categoryId))
            put("lastBoughtAt", row.lastBoughtAt.date())
            put("timesUsed", JsonPrimitive(row.timesUsed))
            put("createdAt", row.createdAt.date())
        }
        override suspend fun fromJson(localId: String, shared: Account?, j: JsonObject, existing: CatalogItem?, stamp: String): CatalogItem {
            val name = j.str("name") ?: existing?.name ?: "?"
            return CatalogItem(localId, name, nameKey(name), j.str("categoryId") ?: app.spice.grocery.data.Seed.UNCATEGORIZED_ID,
                j.ms("lastBoughtAt"), j.int("timesUsed") ?: 0, j.ms("createdAt") ?: 0, existing?.updatedAt ?: stamp)
        }
    }

    val barcodes = object : Adapter<Barcode>("barcode", "Barcode", shareable = false) {
        override suspend fun get(id: String) = barcodeDao.get(id)
        override suspend fun upsert(row: Barcode) = barcodeDao.upsert(row)
        override fun id(row: Barcode) = row.id
        override fun isDeleted(row: Barcode) = row.deleted
        override fun withDeleted(row: Barcode, deleted: Boolean) = row.copy(deleted = deleted)
        override suspend fun ownIds() = barcodeDao.allIds()
        override suspend fun toJson(row: Barcode) = buildJsonObject {
            put("code", JsonPrimitive(row.code))
            put("format", JsonPrimitive(row.format))
            put("catalogItemId", JsonPrimitive(row.catalogItemId))
            put("createdAt", row.createdAt.date())
        }
        override suspend fun fromJson(localId: String, shared: Account?, j: JsonObject, existing: Barcode?, stamp: String) =
            Barcode(localId, j.str("code") ?: "", j.str("format") ?: "", j.str("catalogItemId") ?: "",
                j.ms("createdAt") ?: 0, existing?.updatedAt ?: stamp)
    }

    val bundles = object : Adapter<Bundle>("bundle", "Bundle", shareable = false) {
        override suspend fun get(id: String) = bundleDao.get(id)
        override suspend fun upsert(row: Bundle) = bundleDao.upsert(row)
        override fun id(row: Bundle) = row.id
        override fun isDeleted(row: Bundle) = row.deleted
        override fun withDeleted(row: Bundle, deleted: Boolean) = row.copy(deleted = deleted)
        override suspend fun ownIds() = bundleDao.allIds()
        override suspend fun toJson(row: Bundle) = buildJsonObject {
            put("name", JsonPrimitive(row.name))
            put("sortKey", JsonPrimitive(row.sortKey))
            put("createdAt", row.createdAt.date())
        }
        override suspend fun fromJson(localId: String, shared: Account?, j: JsonObject, existing: Bundle?, stamp: String): Bundle {
            val name = j.str("name") ?: existing?.name ?: "?"
            return Bundle(localId, name, nameKey(name), j.str("sortKey") ?: "a0", j.ms("createdAt") ?: 0, existing?.updatedAt ?: stamp)
        }
    }

    val combinedLists = object : Adapter<CombinedList>("combined", "CombinedList", shareable = false) {
        override suspend fun get(id: String) = combinedDao.get(id)
        override suspend fun upsert(row: CombinedList) = combinedDao.upsert(row)
        override fun id(row: CombinedList) = row.id
        override fun isDeleted(row: CombinedList) = row.deleted
        override fun withDeleted(row: CombinedList, deleted: Boolean) = row.copy(deleted = deleted)
        override suspend fun ownIds() = combinedDao.allIds()
        override suspend fun toJson(row: CombinedList) = buildJsonObject {
            put("name", JsonPrimitive(row.name))
            put("sortKey", JsonPrimitive(row.sortKey))
            put("lists", Json.parseToJsonElement(row.lists))
            put("createdAt", row.createdAt.date())
        }
        override suspend fun fromJson(localId: String, shared: Account?, j: JsonObject, existing: CombinedList?, stamp: String): CombinedList {
            val name = j.str("name") ?: existing?.name ?: "?"
            val lists = j["lists"]?.let { ListRef.encode(ListRef.decode(it.toString())) } ?: existing?.lists ?: "[]"
            return CombinedList(localId, name, nameKey(name), j.str("sortKey") ?: "a0", lists, j.ms("createdAt") ?: 0,
                existing?.updatedAt ?: stamp)
        }
    }

    val bundleItems = object : Adapter<BundleItem>("bundleItem", "BundleItem", shareable = false) {
        override suspend fun get(id: String) = bundleDao.getItem(id)
        override suspend fun upsert(row: BundleItem) = bundleDao.upsertItem(row)
        override fun id(row: BundleItem) = row.id
        override fun isDeleted(row: BundleItem) = row.deleted
        override fun withDeleted(row: BundleItem, deleted: Boolean) = row.copy(deleted = deleted)
        override suspend fun ownIds() = bundleDao.allItemIds()
        override suspend fun toJson(row: BundleItem) = buildJsonObject {
            put("bundleId", JsonPrimitive(row.bundleId))
            put("name", JsonPrimitive(row.name))
            put("notes", JsonPrimitive(row.notes))
            put("amount", row.amount.orNull())
            put("unit", JsonPrimitive(row.unit))
            put("sortKey", JsonPrimitive(row.sortKey))
            put("addedAt", row.addedAt.date())
            put("createdAt", row.createdAt.date())
        }
        override suspend fun fromJson(localId: String, shared: Account?, j: JsonObject, existing: BundleItem?, stamp: String): BundleItem {
            val name = j.str("name") ?: existing?.name ?: "?"
            return BundleItem(localId, j.str("bundleId") ?: "", name, nameKey(name), j.str("notes") ?: "", j.num("amount"),
                j.str("unit") ?: Units.UNIT, j.str("sortKey") ?: "a0", j.ms("addedAt") ?: 0, j.ms("createdAt") ?: 0,
                existing?.updatedAt ?: stamp)
        }
    }

    /** Dependency order: parents before children for creates. */
    val all: List<Adapter<*>> = listOf(lists, categories, catalog, barcodes, bundles, bundleItems, combinedLists, items)
    val byEntity: Map<String, Adapter<*>> = all.associateBy { it.entity }
}
