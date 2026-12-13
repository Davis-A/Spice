package app.spice.grocery.data

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

// All synced tables carry createdAt / updatedAt (HLC) / deleted.

@Entity(tableName = "lists", indices = [Index("nameKey")])
data class ShoppingList(
    @PrimaryKey val id: String,
    val name: String,
    val nameKey: String,
    val sortKey: String,
    /** Last move into/out of Cart or Next Time: the per-list trip timer. */
    val sideActivityAt: Long? = null,
    val createdAt: Long,
    val updatedAt: String,
    val deleted: Boolean = false,
    /** Sync (SYNC.md): the JMAP account a list shared with you lives in; null for your own lists. */
    val accountId: String? = null,
    /** The list's id in that account (local ids of shared lists are mapped so they can't collide). */
    val remoteId: String? = null,
    /** Display name of the person who shared it. */
    val ownerName: String? = null,
    @ColumnInfo(defaultValue = "1") val canWrite: Boolean = true,
) {
    val isShared: Boolean get() = accountId != null

    /** "Family (Alice)" for a list someone shared with you. */
    val displayName: String get() = if (ownerName != null) "$name ($ownerName)" else name
}

@Entity(tableName = "categories", indices = [Index("nameKey")])
data class Category(
    @PrimaryKey val id: String,
    val name: String,
    val nameKey: String,
    val colorIndex: Int,
    val sortKey: String,
    val createdAt: Long,
    val updatedAt: String,
    val deleted: Boolean = false,
)

@Entity(tableName = "catalog", indices = [Index("nameKey"), Index("categoryId")])
data class CatalogItem(
    @PrimaryKey val id: String,
    val name: String,
    val nameKey: String,
    val categoryId: String,
    val lastBoughtAt: Long? = null,
    val timesUsed: Int = 0,
    val createdAt: Long,
    val updatedAt: String,
    val deleted: Boolean = false,
)

@Entity(tableName = "barcodes", indices = [Index("code"), Index("catalogItemId")])
data class Barcode(
    @PrimaryKey val id: String,
    val code: String,
    val format: String,
    val catalogItemId: String,
    val createdAt: Long,
    val updatedAt: String,
    val deleted: Boolean = false,
)

/** Where an item is on its list. Buying one removes it (the end-of-trip sweep) and stamps the catalogue's lastBoughtAt. */
enum class ItemState { NEXT, BUY, CART }

@Entity(tableName = "items", indices = [Index("listId"), Index("state"), Index("nameKey")])
data class Item(
    @PrimaryKey val id: String,
    val listId: String,
    val state: ItemState,
    val name: String,
    val nameKey: String,
    val bundleName: String? = null,
    val notes: String = "",
    /** null = unspecified (shown as nothing; counts as 1 when merging). */
    val amount: Double? = null,
    val unit: String = Units.UNIT,
    val sortKey: String,
    val addedAt: Long,
    val stateChangedAt: Long,
    val createdAt: Long,
    val updatedAt: String,
    val deleted: Boolean = false,
)

/**
 * One list in a combined list, by where the server keeps it: [accountId] is the owner's account, or [SELF] for
 * your own (the same on every device of yours, signed in or not), and [listId] the list's id there.
 */
data class ListRef(val accountId: String, val listId: String) {
    companion object {
        const val SELF = "self"

        /** The reference for a list on this phone. */
        fun of(l: ShoppingList) = if (l.accountId != null) ListRef(l.accountId, l.remoteId ?: l.id) else ListRef(SELF, l.id)

        fun encode(refs: List<ListRef>): String =
            kotlinx.serialization.json.buildJsonArray {
                refs.forEach { r ->
                    add(kotlinx.serialization.json.buildJsonObject {
                        put("accountId", kotlinx.serialization.json.JsonPrimitive(r.accountId))
                        put("listId", kotlinx.serialization.json.JsonPrimitive(r.listId))
                    })
                }
            }.toString()

        fun decode(s: String): List<ListRef> = runCatching {
            kotlinx.serialization.json.Json.parseToJsonElement(s).let { it as kotlinx.serialization.json.JsonArray }.mapNotNull { e ->
                val o = e as? kotlinx.serialization.json.JsonObject ?: return@mapNotNull null
                val a = (o["accountId"] as? kotlinx.serialization.json.JsonPrimitive)?.content ?: return@mapNotNull null
                val l = (o["listId"] as? kotlinx.serialization.json.JsonPrimitive)?.content ?: return@mapNotNull null
                ListRef(a, l)
            }
        }.getOrDefault(emptyList())
    }
}

/**
 * A combined list: your own named view of several lists, yours and shared with you. It only refers to the lists
 * ([lists] is [ListRef.encode]d); it doesn't share them or hold items. Synced, and private to you, like bundles.
 */
@Entity(tableName = "combined_lists")
data class CombinedList(
    @PrimaryKey val id: String,
    val name: String,
    val nameKey: String,
    val sortKey: String,
    val lists: String = "[]",
    val createdAt: Long,
    val updatedAt: String,
    val deleted: Boolean = false,
) {
    val refs: List<ListRef> get() = ListRef.decode(lists)
}

@Entity(tableName = "bundles", indices = [Index("nameKey")])
data class Bundle(
    @PrimaryKey val id: String,
    val name: String,
    val nameKey: String,
    val sortKey: String,
    val createdAt: Long,
    val updatedAt: String,
    val deleted: Boolean = false,
)

@Entity(tableName = "bundle_items", indices = [Index("bundleId"), Index("nameKey")])
data class BundleItem(
    @PrimaryKey val id: String,
    val bundleId: String,
    val name: String,
    val nameKey: String,
    val notes: String = "",
    val amount: Double? = null,
    val unit: String = Units.UNIT,
    val sortKey: String,
    val addedAt: Long,
    val createdAt: Long,
    val updatedAt: String,
    val deleted: Boolean = false,
)

/** A row the sync server has (SYNC.md): which account it's in and, for items, the last state the server confirmed. */
@Entity(tableName = "sync_rows", primaryKeys = ["entity", "id"])
data class SyncRow(val entity: String, val id: String, val accountId: String, val baseState: String? = null)

/** The JMAP state string last synced for each account and type. */
@Entity(tableName = "sync_state", primaryKeys = ["accountId", "type"])
data class SyncState(val accountId: String, val type: String, val state: String)

/** Field-level outbox for a future sync. Compacted to the latest entry per field. */
@Entity(tableName = "change_log", indices = [Index(value = ["entity", "rowId", "field"])])
data class ChangeLogEntry(
    @PrimaryKey(autoGenerate = true) val seq: Long = 0,
    val entity: String,
    val rowId: String,
    val field: String,
    val value: String?,
    val hlc: String,
)

object Units {
    const val UNIT = "unit"
    enum class Kind { COUNT, WEIGHT, VOLUME }
    data class Unit(val code: String, val label: String, val pickerLabel: String, val kind: Kind, val factor: Double)

    val all = listOf(
        Unit(UNIT, "×", "Each", Kind.COUNT, 1.0),
        Unit("g", "g", "Grams (g)", Kind.WEIGHT, 1.0),
        Unit("kg", "kg", "Kilograms (kg)", Kind.WEIGHT, 1000.0),
        Unit("ml", "mL", "Millilitres (mL)", Kind.VOLUME, 0.001),
        Unit("l", "L", "Litres (L)", Kind.VOLUME, 1.0),
        // Imperial units: never offered, but kept so items that already use them (or arrive by sync) still read.
        Unit("oz", "oz", "Ounces (oz)", Kind.WEIGHT, 28.3495),
        Unit("lb", "lb", "Pounds (lb)", Kind.WEIGHT, 453.592),
        Unit("floz", "fl oz", "Fluid ounces (fl oz)", Kind.VOLUME, 0.0295735),
        Unit("gal", "gal", "Gallons (gal)", Kind.VOLUME, 3.78541),
    )
    private val imperial = setOf("oz", "lb", "floz", "gal")

    /** What the unit picker offers: metric, plus the item's current unit if it's an old imperial one. */
    fun choices(current: String): List<Unit> = all.filter { it.code !in imperial || it.code == current }
    private val byCode = all.associateBy { it.code }

    /** The unit as a word beside an amount on the edit screen: "2 each", "500 g". */
    fun word(code: String): String = if (code == UNIT) "each" else of(code).label
    fun of(code: String): Unit = byCode[code] ?: all[0]

    /** Merge b's quantity into a's unit. Returns null if kinds differ. */
    fun mergeInto(aAmount: Double?, aUnit: String, bAmount: Double?, bUnit: String): Double? {
        val ua = of(aUnit); val ub = of(bUnit)
        if (ua.kind != ub.kind) return null
        val a = aAmount ?: 1.0
        val b = bAmount ?: 1.0
        return a + b * ub.factor / ua.factor
    }

    fun formatAmount(v: Double): String {
        val r = Math.round(v * 100) / 100.0
        return if (r == r.toLong().toDouble()) r.toLong().toString() else r.toString().trimEnd('0').trimEnd('.')
    }

    /** "<amt> <unit>" or "" when unspecified. */
    fun describe(amount: Double?, unit: String): String {
        if (amount == null && unit == UNIT) return ""
        val a = formatAmount(amount ?: 1.0)
        return if (unit == UNIT) "×$a" else "$a ${of(unit).label}"
    }
}
