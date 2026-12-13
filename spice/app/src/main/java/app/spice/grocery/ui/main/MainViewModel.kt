package app.spice.grocery.ui.main

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.spice.grocery.SpiceApp
import app.spice.grocery.data.ALL_LISTS
import app.spice.grocery.data.BundleRow
import app.spice.grocery.data.CatalogView
import app.spice.grocery.data.ItemState
import app.spice.grocery.data.ItemView
import app.spice.grocery.data.Settings
import app.spice.grocery.data.ShoppingList
import app.spice.grocery.data.SortMethod
import app.spice.grocery.data.UndoToken
import app.spice.grocery.data.nameKey
import app.spice.grocery.data.Units
import app.spice.grocery.ui.common.Row
import app.spice.grocery.ui.common.Sortable
import app.spice.grocery.ui.common.sectioned
import app.spice.grocery.work.SweepScheduler
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

/** A snackbar request; [undo] non-null shows UNDO. */
data class Toast(val message: String, val undo: UndoToken? = null, val action: String? = null, val onAction: (() -> Unit)? = null)

/** A dropdown suggestion. */
sealed interface Suggestion {
    val title: String
    data class AddNew(override val title: String) : Suggestion
    data class Catalog(val view: CatalogView) : Suggestion { override val title get() = view.catalog.name }
    data class BundleSuggestion(val bundleId: String?, val name: String, val servings: Int) : Suggestion {
        override val title get() = "Bundle: $name"
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
class MainViewModel(private val app: SpiceApp) : ViewModel() {
    private val repo = app.repo
    val settingsStore = app.settings

    val settings: StateFlow<Settings> = settingsStore.flow.stateIn(viewModelScope, SharingStarted.Eagerly, Settings())
    val lists: StateFlow<List<ShoppingList>> = repo.observeLists().stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    /** Showing every list together (All lists) rather than one. */
    val allView: StateFlow<Boolean> = settings.map { it.currentListId == ALL_LISTS }
        .stateIn(viewModelScope, SharingStarted.Eagerly, false)

    /** The list being shown; null in the All lists view. */
    val currentList: StateFlow<ShoppingList?> = combine(lists, settings) { ls, s ->
        if (s.currentListId == ALL_LISTS) null else ls.firstOrNull { it.id == s.currentListId } ?: ls.firstOrNull()
    }.stateIn(viewModelScope, SharingStarted.Eagerly, null)

    val items: StateFlow<List<ItemView>> = combine(allView, currentList.map { it?.id }) { all, id -> if (all) ALL_LISTS else id }
        .distinctUntilChanged().flatMapLatest { key ->
            when (key) {
                null -> flowOf(emptyList())
                ALL_LISTS -> repo.observeAllListItems()
                else -> repo.observeListItems(key)
            }
        }.stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    val listsById: StateFlow<Map<String, ShoppingList>> = lists.map { ls -> ls.associateBy { it.id } }
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyMap())

    /** False for an item on a list someone shared with you read-only. */
    fun canWrite(item: ItemView): Boolean = listsById.value[item.item.listId]?.canWrite ?: true

    /** Lists items can be added to: yours, and those shared with you to edit. */
    fun writableLists(): List<ShoppingList> = lists.value.filter { it.canWrite }

    val buyCounts = repo.observeBuyCounts().map { l -> l.associate { it.listId to it.n } }
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyMap())

    val catalog = repo.observeCatalog().stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    /** Signed in to a sync server: pull-to-refresh is only offered then. */
    val syncOn = app.settings.syncConfig.map { it != null }.stateIn(viewModelScope, SharingStarted.Eagerly, false)

    /** Pull to refresh: sync now, and say so if it didn't work. */
    suspend fun refresh() {
        if (!app.sync.syncNow()) toast(Toast("Couldn't sync: ${app.sync.status.value.error ?: "unknown error"}"))
    }
    val bundles = repo.observeBundles().stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    private val _toasts = MutableSharedFlow<Toast>(extraBufferCapacity = 4)
    val toasts = _toasts.asSharedFlow()

    val selection = MutableStateFlow<Set<String>>(emptySet())

    fun toast(t: Toast) { _toasts.tryEmit(t) }

    private val listId get() = currentList.value?.id

    // ------------------------------------------------------------------ add box

    fun suggestions(query: String, catalog: List<CatalogView>, includeBundles: Boolean): List<Suggestion> {
        val s = settings.value
        val q = query.trim()
        val out = ArrayList<Suggestion>()
        val words = q.lowercase().replace(Regex("\\d+"), " ").split(Regex("\\s+")).filter { it.isNotEmpty() }
        val longWords = words.filter { it.length > 2 }
        val useWords = longWords.ifEmpty { words }
        val servings = Regex("(\\d+)\\s*$").find(q)?.groupValues?.get(1)?.toIntOrNull() ?: 1

        val exact = if (q.isEmpty()) null else catalog.firstOrNull { it.catalog.nameKey == nameKey(q) }
        if (q.isNotEmpty() && exact == null) out += Suggestion.AddNew(q)
        if (exact != null) out += Suggestion.Catalog(exact)

        if (includeBundles) {
            if (s.generateBundles && (useWords.isEmpty() || "latest purchases".split(" ").any { w -> useWords.any { w.startsWith(it) } })) {
                out += Suggestion.BundleSuggestion(null, LATEST, servings)
            }
            bundles.value.filter { b -> useWords.isEmpty() || b.nameKey.split(" ").any { w -> useWords.any { w.startsWith(it) } } }
                .forEach { out += Suggestion.BundleSuggestion(it.id, it.name, servings) }
        }

        val matches = catalog.asSequence()
            .filter { it !== exact }
            .filter { cv ->
                if (useWords.isEmpty()) true else {
                    val nameWords = cv.catalog.nameKey.split(" ")
                    nameWords.any { w -> useWords.any { w.startsWith(it) } } ||
                        (q.length >= 3 && cv.category.nameKey.split(" ").any { w -> useWords.any { w.startsWith(it) } })
                }
            }
            .sortedWith(compareByDescending<CatalogView> { it.catalog.timesUsed }.thenBy { it.catalog.nameKey })
            .toList()
        matches.forEach { out += Suggestion.Catalog(it) }
        return out
    }

    /** Enter / ✓: exact catalogue match, else a new item. */
    fun addTyped(text: String, state: ItemState, toListId: String? = null) {
        val t = text.trim()
        if (t.isEmpty()) return
        addName(t, state, toListId)
    }

    /** Adds to [toListId], or to the list being shown. */
    fun addName(name: String, state: ItemState, toListId: String? = null) {
        val id = toListId ?: listId ?: return
        viewModelScope.launch {
            repo.addItem(id, state, name, settings.value.mergeExisting)
            if (state == ItemState.CART || state == ItemState.NEXT) SweepScheduler.reschedule(app)
        }
    }

    fun removeFromCatalog(catalogId: String) = viewModelScope.launch { repo.removeFromCatalog(catalogId) }

    suspend fun bundleRows(s: Suggestion.BundleSuggestion): List<BundleRow> =
        if (s.bundleId == null) {
            val size = settings.value.autoBundleSize
            catalog.value.filter { it.catalog.lastBoughtAt != null }
                .sortedWith(compareByDescending<CatalogView> { it.catalog.lastBoughtAt }.thenBy { it.catalog.nameKey })
                .take(size).map { BundleRow(it.catalog.name, null, "unit", "") }
        } else repo.bundleRowsFor(s.bundleId)

    suspend fun covered(row: BundleRow, toListId: String? = null): Boolean =
        (toListId ?: listId)?.let { repo.covered(it, row) } ?: false

    fun addBundle(s: Suggestion.BundleSuggestion, rows: List<BundleRow>, toListId: String? = null) {
        val id = toListId ?: listId ?: return
        viewModelScope.launch {
            repo.addBundleToList(id, if (s.bundleId == null) null else s.name, rows, s.servings, settings.value.mergeExisting)
            if (s.bundleId == null) {
                settingsStore.setAutoBundleSize(((rows.size * 1.25).toInt()).coerceIn(10, 30))
            }
        }
    }

    // ------------------------------------------------------------------ swipes

    fun swipe(item: ItemView, swipe: Swipe) {
        viewModelScope.launch {
            val name = item.name
            when (swipe) {
                Swipe.Delete -> toast(Toast("$name removed", repo.deleteItem(item.item.id)))
                Swipe.Bought -> toast(Toast("$name bought", repo.markBought(item.item.id)))
                is Swipe.Move -> {
                    val undo = repo.moveItem(item.item.id, swipe.to)
                    when (swipe.to) {
                        ItemState.CART -> toast(Toast("$name is in the trolley", undo))
                        ItemState.NEXT -> toast(Toast("$name saved for later", undo))
                        ItemState.BUY -> toast(Toast("$name is back on the list", undo))
                    }
                }
            }
            SweepScheduler.reschedule(app)
        }
    }

    fun undo(token: UndoToken) = viewModelScope.launch { repo.undo(token); SweepScheduler.reschedule(app) }

    fun reorder(id: String, before: String?, after: String?, newCategoryId: String?, name: String) = viewModelScope.launch {
        repo.reorderItem(id, before, after)
        if (newCategoryId != null) repo.setCategoryForName(name, newCategoryId)
    }

    // ------------------------------------------------------------------ lists & menus

    fun switchList(id: String) = viewModelScope.launch { settingsStore.setCurrentList(id); selection.value = emptySet() }

    fun createList(name: String) = viewModelScope.launch {
        val id = repo.createList(name)
        settingsStore.setCurrentList(id)
    }

    suspend fun listNameTaken(name: String) = repo.listNameTaken(name)

    fun setSort(m: SortMethod) = viewModelScope.launch {
        settingsStore.setSort(m)
        if (m == SortMethod.MANUAL) toast(Toast("Hold and drag to rearrange", action = "Got it"))
    }

    fun shareText(): String {
        val l = currentList.value ?: if (allView.value) null else return ""
        val s = settings.value
        val buy = items.value.filter { it.item.state == ItemState.BUY }
        val rows = sectioned(
            buy.map { Sortable(it, it.item.id, it.item.name, it.category, it.item.sortKey, it.item.addedAt) },
            s.sort,
        )
        val sb = StringBuilder("${l?.name ?: "All lists"}\n\n")
        rows.forEach { r ->
            when (r) {
                is Row.Header -> if (s.sort == SortMethod.CATEGORY) sb.append("\n${r.title}\n")
                is Row.Entry<*> -> {
                    val i = (r.value as ItemView).item
                    val amt = Units.describe(i.amount, i.unit)
                    sb.append("-${i.name}${if (amt.isNotEmpty()) " ($amt)" else ""}\n")
                }
            }
        }
        return sb.toString()
    }

    // ------------------------------------------------------------------ selection

    fun toggleSelect(id: String) {
        // Items on read-only lists can't be moved or deleted, so they can't be selected either.
        val iv = items.value.firstOrNull { it.item.id == id }
        if (iv != null && !canWrite(iv)) return
        selection.value = selection.value.let { if (id in it) it - id else it + id }
    }
    fun clearSelection() { selection.value = emptySet() }

    fun deleteSelected() = viewModelScope.launch {
        repo.deleteItems(selection.value); selection.value = emptySet()
    }

    fun moveSelected(state: ItemState, toListId: String? = null) = viewModelScope.launch {
        // In All lists, a state change leaves each item on its own list.
        if (toListId == null && allView.value) repo.moveItemsInPlace(selection.value, state)
        else repo.moveItemsToList(selection.value, toListId ?: listId ?: return@launch, state)
        selection.value = emptySet()
        SweepScheduler.reschedule(app)
    }

    fun bundleFromSelected(name: String) = viewModelScope.launch {
        repo.createBundleFromItems(name, selection.value)
        selection.value = emptySet()
        toast(Toast("Bundle \"$name\" made"))
    }

    suspend fun bundleNameTaken(name: String) = repo.bundleNameTaken(name)

    // ------------------------------------------------------------------ barcode

    /** The catalogue name a barcode is linked to, if any (the All lists view adds it once a list is chosen). */
    suspend fun lookup(code: String): String? = repo.lookupBarcode(code)?.name

    /** Returns the catalogue name if [code] is known (then it's added), else null. */
    suspend fun scanned(code: String, state: ItemState): String? {
        val c = repo.lookupBarcode(code) ?: return null
        // On a cold start the scan can arrive before the current list has loaded.
        val id = currentList.filterNotNull().first().id
        val (_, undo) = repo.addItem(id, state, c.name, settings.value.mergeExisting)
        toast(Toast("Added ${c.name}", undo))
        return c.name
    }

    fun linkAndAdd(code: String, format: String, name: String, state: ItemState, toListId: String? = null) {
        val id = toListId ?: listId ?: return
        viewModelScope.launch {
            repo.linkBarcode(code, format, name)
            repo.addItem(id, state, name, settings.value.mergeExisting)
        }
    }

    fun sweepNow() = viewModelScope.launch {
        val s = settings.value
        repo.sweep(s.inactiveMinutes * 60_000L, !s.dontAutoClearCart)
        SweepScheduler.reschedule(app)
    }

    companion object {
        const val LATEST = "Recent purchases (automatic)"
    }
}
