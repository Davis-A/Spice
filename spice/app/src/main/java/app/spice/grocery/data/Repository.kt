package app.spice.grocery.data

import androidx.room.withTransaction
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine

/** An item with its derived category. */
/**
 * An item as shown: its category, and its name as spelled in this person's own catalogue. Names match ignoring
 * case and spacing, so on a shared list someone else's "baz" shows as your "BaZ". The stored item keeps the
 * spelling it was added with.
 */
data class ItemView(val item: Item, val category: Category, val name: String = item.name)
data class BundleItemView(val item: BundleItem, val category: Category)
data class CatalogView(val catalog: CatalogItem, val category: Category)

/** Everything needed to reverse one user action. */
data class UndoToken(
    val restoreItems: List<Item> = emptyList(),
    val deleteItemIds: List<String> = emptyList(),
    val restoreCatalog: List<CatalogItem> = emptyList(),
)

/**
 * The single write path: every write stamps an HLC and appends to the change log.
 */
class Repository(
    private val db: SpiceDatabase,
    private val hlc: Hlc,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val lists = db.lists()
    private val categories = db.categories()
    private val catalog = db.catalog()
    private val barcodes = db.barcodes()
    private val items = db.items()
    private val bundles = db.bundles()
    private val combined = db.combinedLists()
    private val changeLog = db.changeLog()

    fun now() = clock()

    // ---------------------------------------------------------------- change log

    private suspend fun log(entity: String, id: String, old: Any?, new: Any, h: String) {
        for (f in new.javaClass.declaredFields) {
            if (f.name == "updatedAt" || f.name == "Companion" || java.lang.reflect.Modifier.isStatic(f.modifiers)) continue
            f.isAccessible = true
            val nv = f.get(new)
            val ov = old?.let { f.get(it) }
            if (old == null || nv != ov) {
                changeLog.compact(entity, id, f.name)
                changeLog.insert(ChangeLogEntry(entity = entity, rowId = id, field = f.name, value = nv?.toString(), hlc = h))
            }
        }
    }

    private suspend fun put(i: Item) {
        val h = hlc.now(); val n = i.copy(updatedAt = h)
        log("item", i.id, items.get(i.id), n, h); items.upsert(n)
    }
    private suspend fun put(l: ShoppingList) {
        val h = hlc.now(); val n = l.copy(updatedAt = h)
        log("list", l.id, lists.get(l.id), n, h); lists.upsert(n)
    }
    private suspend fun put(c: Category) {
        val h = hlc.now(); val n = c.copy(updatedAt = h)
        log("category", c.id, categories.get(c.id), n, h); categories.upsert(n)
    }
    private suspend fun put(c: CatalogItem) {
        val h = hlc.now(); val n = c.copy(updatedAt = h)
        log("catalog", c.id, catalog.get(c.id), n, h); catalog.upsert(n)
    }
    private suspend fun put(b: Barcode) {
        val h = hlc.now(); val n = b.copy(updatedAt = h)
        log("barcode", b.id, barcodes.get(b.id), n, h); barcodes.upsert(n)
    }
    private suspend fun put(b: Bundle) {
        val h = hlc.now(); val n = b.copy(updatedAt = h)
        log("bundle", b.id, bundles.get(b.id), n, h); bundles.upsert(n)
    }
    private suspend fun put(c: CombinedList) {
        val h = hlc.now(); val n = c.copy(updatedAt = h)
        log("combined", c.id, combined.get(c.id), n, h); combined.upsert(n)
    }
    private suspend fun put(b: BundleItem) {
        val h = hlc.now(); val n = b.copy(updatedAt = h)
        log("bundleItem", b.id, bundles.getItem(b.id), n, h); bundles.upsertItem(n)
    }

    private suspend fun <T> tx(block: suspend () -> T): T = db.withTransaction { block() }

    // ---------------------------------------------------------------- seed

    /**
     * First run: the starter categories, catalogue and list. Later runs: the starter items added since
     * [catalogVersion], the catalogue version this device last seeded. Returns the version now seeded, to keep.
     */
    suspend fun ensureSeeded(catalogVersion: Int = Seed.CATALOG_VERSION): Int = tx {
        val now = clock()
        val h = hlc.now()
        if (categories.all().isNotEmpty()) addStarterItemsSince(catalogVersion)
        else {
            val keys = FractionalIndex.sequence(Seed.categories.size)
            categories.insertIgnore(Seed.categories.mapIndexed { i, (key, name, color) ->
                Category(Seed.categoryId(key), name, nameKey(name), color, keys[i], now, h)
            })
            catalog.insertIgnore(Seed.catalog.map { (cat, name) ->
                CatalogItem(Ids.seedId("catalog:${nameKey(name)}"), name, nameKey(name), Seed.categoryId(cat), createdAt = now, updatedAt = h)
            })
        }
        if (lists.all().isEmpty()) {
            lists.upsert(ShoppingList(Seed.MAIN_LIST_ID, Seed.MAIN_LIST_NAME, nameKey(Seed.MAIN_LIST_NAME), FractionalIndex.between(null, null), null, now, h))
        }
        Seed.CATALOG_VERSION
    }

    /**
     * New starter items for an existing catalogue. These go through the change log (unlike the first-run seed, which
     * the first sync uploads), so they reach the server. An item is skipped if its id is already here, even deleted
     * (you deleted it, or another device added it first), or if you have your own item with that name.
     */
    private suspend fun addStarterItemsSince(version: Int) {
        for ((v, names) in Seed.added) {
            if (v <= version) continue
            for (name in names) {
                val key = nameKey(name)
                val id = Ids.seedId("catalog:$key")
                if (catalog.get(id) != null || catalog.byKey(key) != null) continue
                val cat = Seed.categoryId(Seed.catalog.first { nameKey(it.second) == key }.first)
                val categoryId = if (categories.get(cat)?.deleted == false) cat else Seed.UNCATEGORIZED_ID
                put(CatalogItem(id, name, key, categoryId, createdAt = clock(), updatedAt = ""))
            }
        }
    }

    // ---------------------------------------------------------------- observation

    fun observeLists(): Flow<List<ShoppingList>> = lists.observe()
    fun observeCategories(): Flow<List<Category>> = categories.observe()
    fun observeBuyCounts() = items.observeBuyCounts()

    private fun categoryResolver(cats: List<Category>, cat: List<CatalogItem>): (String) -> Category {
        val byId = cats.associateBy { it.id }
        val uncategorized = byId[Seed.UNCATEGORIZED_ID] ?: cats.firstOrNull()
            ?: Category(Seed.UNCATEGORIZED_ID, "Uncategorised", "uncategorised", 0, "a0", 0, "")
        val byKey = cat.associate { it.nameKey to (byId[it.categoryId] ?: uncategorized) }
        return { key -> byKey[key] ?: uncategorized }
    }

    fun observeListItems(listId: String): Flow<List<ItemView>> = itemViews(items.observeList(listId))

    /** Items on every list, yours and shared with you, for the All lists view. */
    fun observeAllListItems(): Flow<List<ItemView>> = itemViews(items.observeAllLists())

    private fun itemViews(source: Flow<List<Item>>): Flow<List<ItemView>> =
        combine(source, categories.observe(), catalog.observe()) { its, cats, cat ->
            val resolve = categoryResolver(cats, cat)
            val spelling = cat.associate { it.nameKey to it.name }
            its.map { ItemView(it, resolve(it.nameKey), spelling[it.nameKey] ?: it.name) }
        }

    fun observeCatalog(): Flow<List<CatalogView>> =
        combine(catalog.observe(), categories.observe()) { cat, cats ->
            val resolve = categoryResolver(cats, cat)
            cat.map { CatalogView(it, resolve(it.nameKey)) }
        }

    fun observeRecentlyBought(limit: Int) = catalog.observeRecentlyBought(limit)

    fun observeItem(id: String) = items.observe(id)
    fun observeBundleItem(id: String) = bundles.observeItem(id)

    fun observeBundles() = bundles.observe()
    fun observeBundle(id: String) = bundles.observeOne(id)
    fun observeAllBundleItems() = bundles.observeAllItems()

    fun observeBundleItems(bundleId: String): Flow<List<BundleItemView>> =
        combine(bundles.observeItems(bundleId), categories.observe(), catalog.observe()) { its, cats, cat ->
            val resolve = categoryResolver(cats, cat)
            its.map { BundleItemView(it, resolve(it.nameKey)) }
        }

    suspend fun bundleItems(bundleId: String) = bundles.items(bundleId)

    suspend fun categoryFor(name: String): Category {
        val c = catalog.byKey(nameKey(name))
        return c?.let { categories.get(it.categoryId)?.takeIf { cat -> !cat.deleted } }
            ?: categories.get(Seed.UNCATEGORIZED_ID)!!
    }

    suspend fun catalogFor(name: String): CatalogItem? = catalog.byKey(nameKey(name))
    fun observeBarcodes(catalogItemId: String) = barcodes.observeFor(catalogItemId)

    // ---------------------------------------------------------------- catalogue

    /** Make sure a catalogue entry exists for [name]; bumps usage. Returns the canonical entry. */
    private suspend fun touchCatalog(name: String, bump: Boolean = true, categoryId: String? = null): CatalogItem {
        val key = nameKey(name)
        val existing = catalog.byKey(key)
        val now = clock()
        return if (existing != null) {
            val upd = existing.copy(timesUsed = if (bump) existing.timesUsed + 10 else existing.timesUsed)
            if (upd != existing) put(upd)
            upd
        } else {
            val c = CatalogItem(Ids.newId(now), normalizeName(name), key, categoryId ?: Seed.UNCATEGORIZED_ID,
                timesUsed = if (bump) 10 else 0, createdAt = now, updatedAt = "")
            put(c); c
        }
    }

    suspend fun removeFromCatalog(id: String) = tx {
        catalog.get(id)?.let { put(it.copy(deleted = true)) }
    }

    /** Change the category of every item called [name]. */
    suspend fun setCategoryForName(name: String, categoryId: String) = tx {
        val c = touchCatalog(name, bump = false)
        if (c.categoryId != categoryId) put(c.copy(categoryId = categoryId))
    }

    // ---------------------------------------------------------------- items

    private suspend fun topKey(listId: String, state: ItemState): String {
        val first = items.inState(listId, state).minOfOrNull { it.sortKey }
        return FractionalIndex.between(null, first)
    }

    private suspend fun touchSide(listId: String) {
        lists.get(listId)?.let { put(it.copy(sideActivityAt = clock())) }
    }

    /**
     * Add [name] to a list tab. If [merge] and the same name with the same unit kind
     * is already in that tab, quantities are summed instead.
     */
    suspend fun addItem(
        listId: String,
        state: ItemState,
        name: String,
        merge: Boolean,
        bundleName: String? = null,
        amount: Double? = null,
        unit: String = Units.UNIT,
        notes: String = "",
    ): Pair<String, UndoToken> = tx {
        val canonical = touchCatalog(name)
        val now = clock()
        if (merge) {
            val existing = items.findSame(listId, state, canonical.nameKey).firstOrNull {
                Units.mergeInto(it.amount, it.unit, amount, unit) != null
            }
            if (existing != null) {
                val merged = Units.mergeInto(existing.amount, existing.unit, amount, unit)
                put(existing.copy(amount = merged, notes = existing.notes.ifEmpty { notes }))
                if (state == ItemState.CART || state == ItemState.NEXT) touchSide(listId)
                return@tx existing.id to UndoToken(restoreItems = listOf(existing))
            }
        }
        val item = Item(
            id = Ids.newId(now), listId = listId, state = state, name = canonical.name, nameKey = canonical.nameKey,
            bundleName = bundleName, notes = notes, amount = amount, unit = unit, sortKey = topKey(listId, state),
            addedAt = now, stateChangedAt = now,
            createdAt = now, updatedAt = "",
        )
        put(item)
        if (state == ItemState.CART || state == ItemState.NEXT) touchSide(listId)
        item.id to UndoToken(deleteItemIds = listOf(item.id))
    }

    /** Swipe moves. Returns how to undo it. */
    suspend fun moveItem(id: String, to: ItemState, toListId: String? = null): UndoToken = tx {
        val old = items.get(id) ?: return@tx UndoToken()
        val now = clock()
        val listId = toListId ?: old.listId
        val moved = old.copy(
            state = to, listId = listId, stateChangedAt = now,
            sortKey = if (to != old.state || listId != old.listId) topKey(listId, to) else old.sortKey,
        )
        put(moved)
        if (old.state in SIDE || to in SIDE) touchSide(listId)
        UndoToken(restoreItems = listOf(old))
    }

    private val SIDE = setOf(ItemState.CART, ItemState.NEXT)

    /** Bought: the item leaves the list and its catalogue entry remembers when (for suggestions and auto bundles). */
    suspend fun markBought(id: String): UndoToken = tx {
        val old = items.get(id) ?: return@tx UndoToken()
        bought(old, clock())
    }

    private suspend fun bought(old: Item, boughtAt: Long): UndoToken {
        put(old.copy(deleted = true))
        val entry = catalog.byKey(old.nameKey)
        if (entry != null && (entry.lastBoughtAt ?: 0) < boughtAt) put(entry.copy(lastBoughtAt = boughtAt))
        if (old.state in SIDE) touchSide(old.listId)
        return UndoToken(restoreItems = listOf(old), restoreCatalog = listOfNotNull(entry))
    }

    suspend fun deleteItem(id: String): UndoToken = tx {
        val old = items.get(id) ?: return@tx UndoToken()
        put(old.copy(deleted = true))
        UndoToken(restoreItems = listOf(old))
    }

    suspend fun deleteItems(ids: Collection<String>) = tx { ids.forEach { id -> items.get(id)?.let { put(it.copy(deleted = true)) } } }

    suspend fun undo(token: UndoToken) = tx {
        token.restoreItems.forEach { put(it) }
        token.restoreCatalog.forEach { put(it) }
        token.deleteItemIds.forEach { id -> items.get(id)?.let { put(it.copy(deleted = true)) } }
    }

    suspend fun updateItem(id: String, transform: (Item) -> Item) = tx {
        val old = items.get(id) ?: return@tx
        var n = transform(old)
        if (n.name != old.name) {
            val c = touchCatalog(n.name, bump = false)
            n = n.copy(name = normalizeName(n.name), nameKey = c.nameKey)
        }
        if (n != old) put(n)
    }

    /** Manual reorder: place [id] between two neighbours' keys (either may be null). */
    suspend fun reorderItem(id: String, beforeKey: String?, afterKey: String?) = tx {
        val old = items.get(id) ?: return@tx
        put(old.copy(sortKey = FractionalIndex.between(beforeKey, afterKey)))
    }

    suspend fun moveItemsToList(ids: Collection<String>, listId: String, state: ItemState) = tx {
        ids.forEach { moveItem(it, state, listId) }
    }

    /** Move items to [state], each staying on its own list (selection in the All lists view). */
    suspend fun moveItemsInPlace(ids: Collection<String>, state: ItemState) = tx {
        ids.forEach { moveItem(it, state) }
    }

    // ---------------------------------------------------------------- end-of-trip sweep

    /** Returns the earliest time a sweep could next be due, or null if nothing is pending. */
    suspend fun sweep(inactiveMs: Long, autoClear: Boolean): Long? = tx {
        if (!autoClear) return@tx null
        val now = clock()
        var nextDue: Long? = null
        for (list in lists.all()) {
            // A list shared with you read-only is swept by its owner, not here.
            if (!list.canWrite) continue
            val t = list.sideActivityAt ?: continue
            if (now - t < inactiveMs) {
                nextDue = minOf(nextDue ?: Long.MAX_VALUE, t + inactiveMs)
                continue
            }
            for (it in items.inState(list.id, ItemState.NEXT)) {
                put(it.copy(state = ItemState.BUY, stateChangedAt = now, sortKey = topKey(list.id, ItemState.BUY)))
            }
            for (it in items.inState(list.id, ItemState.CART)) {
                bought(it, minOf(it.stateChangedAt + inactiveMs, now))
            }
            lists.get(list.id)?.let { put(it.copy(sideActivityAt = null)) }
        }
        nextDue
    }

    // ---------------------------------------------------------------- lists

    suspend fun listNameTaken(name: String, exceptId: String? = null) =
        lists.all().any { it.nameKey == nameKey(name) && it.id != exceptId }

    suspend fun createList(name: String): String = tx {
        val now = clock()
        val last = lists.all().maxOfOrNull { it.sortKey }
        val l = ShoppingList(Ids.newId(now), normalizeName(name), nameKey(name), FractionalIndex.between(last, null), null, now, "")
        put(l); l.id
    }

    suspend fun renameList(id: String, name: String) = tx {
        lists.get(id)?.let { put(it.copy(name = normalizeName(name), nameKey = nameKey(name))) }
    }

    suspend fun deleteList(id: String, moveTo: String?) = tx {
        val l = lists.get(id) ?: return@tx
        for (it in items.allInList(id)) {
            put(if (moveTo != null) it.copy(listId = moveTo) else it.copy(deleted = true))
        }
        put(l.copy(deleted = true))
        dropFromCombinedIn(listOf(ListRef.of(l)))
    }

    // ---------------------------------------------------------------- combined lists

    fun observeCombinedLists(): Flow<List<CombinedList>> = combined.observe()

    suspend fun combinedNameTaken(name: String, exceptId: String? = null) =
        combined.all().any { it.nameKey == nameKey(name) && it.id != exceptId }

    /** A new combined list of [refs], last in the order. Returns its id. */
    suspend fun createCombinedList(name: String, refs: List<ListRef>): String = tx {
        val now = clock()
        val last = combined.all().maxOfOrNull { it.sortKey }
        val c = CombinedList(Ids.newId(now), normalizeName(name), nameKey(name), FractionalIndex.between(last, null),
            ListRef.encode(refs), now, "")
        put(c); c.id
    }

    suspend fun updateCombinedList(id: String, name: String, refs: List<ListRef>) = tx {
        combined.get(id)?.let { put(it.copy(name = normalizeName(name), nameKey = nameKey(name), lists = ListRef.encode(refs))) }
    }

    suspend fun deleteCombinedList(id: String) = tx { combined.get(id)?.let { put(it.copy(deleted = true)) } }

    suspend fun reorderCombinedList(id: String, beforeKey: String?, afterKey: String?) = tx {
        combined.get(id)?.let { put(it.copy(sortKey = FractionalIndex.between(beforeKey, afterKey))) }
    }

    /** Lists that have gone (deleted, or no longer shared with you) come out of every combined list. */
    suspend fun dropFromCombined(gone: Collection<ListRef>) = tx { dropFromCombinedIn(gone) }

    private suspend fun dropFromCombinedIn(gone: Collection<ListRef>) {
        if (gone.isEmpty()) return
        for (c in combined.all()) {
            val refs = c.refs
            val kept = refs.filter { it !in gone }
            if (kept.size != refs.size) put(c.copy(lists = ListRef.encode(kept)))
        }
    }

    suspend fun reorderList(id: String, beforeKey: String?, afterKey: String?) = tx {
        lists.get(id)?.let { put(it.copy(sortKey = FractionalIndex.between(beforeKey, afterKey))) }
    }

    // ---------------------------------------------------------------- categories

    suspend fun categoryNameTaken(name: String, exceptId: String? = null) =
        categories.all().any { it.nameKey == nameKey(name) && it.id != exceptId }

    suspend fun addCategory(name: String, colorIndex: Int): String = tx {
        val now = clock()
        val last = categories.all().maxOfOrNull { it.sortKey }
        val c = Category(Ids.newId(now), normalizeName(name), nameKey(name), colorIndex, FractionalIndex.between(last, null), now, "")
        put(c); c.id
    }

    suspend fun renameCategory(id: String, name: String) = tx {
        categories.get(id)?.let { put(it.copy(name = normalizeName(name), nameKey = nameKey(name))) }
    }

    suspend fun recolorCategory(id: String, colorIndex: Int) = tx {
        categories.get(id)?.let { put(it.copy(colorIndex = colorIndex)) }
    }

    suspend fun reorderCategory(id: String, beforeKey: String?, afterKey: String?) = tx {
        categories.get(id)?.let { put(it.copy(sortKey = FractionalIndex.between(beforeKey, afterKey))) }
    }

    suspend fun deleteCategory(id: String, moveTo: String?) = tx {
        if (id == Seed.UNCATEGORIZED_ID) return@tx
        val target = moveTo ?: Seed.UNCATEGORIZED_ID
        catalog.inCategory(id).forEach { put(it.copy(categoryId = target)) }
        categories.get(id)?.let { put(it.copy(deleted = true)) }
    }

    // ---------------------------------------------------------------- barcodes

    suspend fun lookupBarcode(code: String): CatalogItem? =
        barcodes.byCode(code)?.let { catalog.get(it.catalogItemId) }?.takeIf { !it.deleted }

    /** Link [code] to the catalogue item called [name] (creating it if needed). A code belongs to one item. */
    suspend fun linkBarcode(code: String, format: String, name: String) = tx {
        val c = touchCatalog(name, bump = false)
        val existing = barcodes.byCode(code)
        if (existing != null) {
            if (existing.catalogItemId != c.id) put(existing.copy(catalogItemId = c.id))
        } else {
            val now = clock()
            put(Barcode(Ids.newId(now), code, format, c.id, now, ""))
        }
    }

    suspend fun unlinkBarcode(id: String) = tx { barcodes.get(id)?.let { put(it.copy(deleted = true)) } }

    // ---------------------------------------------------------------- bundles

    suspend fun bundleNameTaken(name: String, exceptId: String? = null) =
        bundles.all().any { it.nameKey == nameKey(name) && it.id != exceptId }

    suspend fun createBundle(name: String): String = tx {
        val now = clock()
        val last = bundles.all().maxOfOrNull { it.sortKey }
        val b = Bundle(Ids.newId(now), normalizeName(name), nameKey(name), FractionalIndex.between(last, null), now, "")
        put(b); b.id
    }

    suspend fun renameBundle(id: String, name: String) = tx {
        bundles.get(id)?.let { put(it.copy(name = normalizeName(name), nameKey = nameKey(name))) }
    }

    suspend fun deleteBundle(id: String) = tx {
        bundles.items(id).forEach { put(it.copy(deleted = true)) }
        bundles.get(id)?.let { put(it.copy(deleted = true)) }
    }

    suspend fun reorderBundle(id: String, beforeKey: String?, afterKey: String?) = tx {
        bundles.get(id)?.let { put(it.copy(sortKey = FractionalIndex.between(beforeKey, afterKey))) }
    }

    suspend fun addBundleItem(bundleId: String, name: String, merge: Boolean, amount: Double? = null, unit: String = Units.UNIT, notes: String = ""): String = tx {
        val c = touchCatalog(name)
        val now = clock()
        if (merge) {
            val ex = bundles.findSame(bundleId, c.nameKey).firstOrNull { Units.mergeInto(it.amount, it.unit, amount, unit) != null }
            if (ex != null) {
                put(ex.copy(amount = Units.mergeInto(ex.amount, ex.unit, amount, unit)))
                return@tx ex.id
            }
        }
        val first = bundles.items(bundleId).minOfOrNull { it.sortKey }
        val bi = BundleItem(Ids.newId(now), bundleId, c.name, c.nameKey, notes, amount, unit, FractionalIndex.between(null, first), now, now, "")
        put(bi); bi.id
    }

    /** Deleting one bundle item must persist. */
    suspend fun deleteBundleItem(id: String): BundleItem? = tx {
        val old = bundles.getItem(id) ?: return@tx null
        put(old.copy(deleted = true)); old
    }

    suspend fun restoreBundleItem(old: BundleItem) = tx { put(old) }

    suspend fun updateBundleItem(id: String, transform: (BundleItem) -> BundleItem) = tx {
        val old = bundles.getItem(id) ?: return@tx
        var n = transform(old)
        if (n.name != old.name) {
            val c = touchCatalog(n.name, bump = false)
            n = n.copy(name = normalizeName(n.name), nameKey = c.nameKey)
        }
        if (n != old) put(n)
    }

    suspend fun reorderBundleItem(id: String, beforeKey: String?, afterKey: String?) = tx {
        bundles.getItem(id)?.let { put(it.copy(sortKey = FractionalIndex.between(beforeKey, afterKey))) }
    }

    /** Add chosen bundle rows to a list; [servings] multiplies amounts. */
    suspend fun addBundleToList(listId: String, bundleName: String?, rows: List<BundleRow>, servings: Int, merge: Boolean) = tx {
        rows.forEach { r ->
            val amt = if (servings > 1) (r.amount ?: 1.0) * servings else r.amount
            addItem(listId, ItemState.BUY, r.name, merge, bundleName, amt, r.unit, r.notes)
        }
    }

    suspend fun createListFromBundle(bundleId: String): String = tx {
        val b = bundles.get(bundleId)!!
        var name = b.name
        var n = 1
        while (listNameTaken(name)) name = "${b.name} (${n++})"
        val listId = createList(name)
        bundles.items(bundleId).sortedBy { it.sortKey }.reversed().forEach {
            addItem(listId, ItemState.BUY, it.name, merge = false, bundleName = b.name, amount = it.amount, unit = it.unit, notes = it.notes)
        }
        name
    }

    suspend fun createBundleFromItems(name: String, itemIds: Collection<String>): String = tx {
        val id = createBundle(name)
        itemIds.mapNotNull { items.get(it) }.forEach { addBundleItem(id, it.name, merge = true, amount = it.amount, unit = it.unit, notes = it.notes) }
        id
    }

    suspend fun bundleRowsFor(bundleId: String) = bundles.items(bundleId).sortedBy { it.sortKey }.map {
        BundleRow(it.name, it.amount, it.unit, it.notes)
    }

    /** Whether the to-buy list already has enough of [row], for "Untick items already on the list". */
    suspend fun covered(listId: String, row: BundleRow): Boolean {
        val have = items.findSame(listId, ItemState.BUY, nameKey(row.name))
        val needUnit = Units.of(row.unit)
        val need = (row.amount ?: 1.0) * needUnit.factor
        val total = have.filter { Units.of(it.unit).kind == needUnit.kind }.sumOf { (it.amount ?: 1.0) * Units.of(it.unit).factor }
        return have.isNotEmpty() && total >= need
    }

    suspend fun changeLogSize() = changeLog.count()
}

data class BundleRow(val name: String, val amount: Double?, val unit: String, val notes: String)
