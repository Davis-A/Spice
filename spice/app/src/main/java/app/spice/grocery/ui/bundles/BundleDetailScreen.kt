package app.spice.grocery.ui.bundles

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import app.spice.grocery.ui.common.hideKeyboardAfterClear
import app.spice.grocery.ui.common.dropTarget
import app.spice.grocery.ui.common.rememberVoiceInput
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import app.spice.grocery.SpiceApp
import app.spice.grocery.data.BundleItemView
import app.spice.grocery.data.ItemState
import app.spice.grocery.data.Settings
import app.spice.grocery.data.ShoppingList
import app.spice.grocery.data.SortMethod
import app.spice.grocery.data.Units
import app.spice.grocery.ui.Routes
import app.spice.grocery.ui.common.ColoredTopBar
import app.spice.grocery.ui.common.ConfirmDialog
import app.spice.grocery.ui.common.EmptyState
import app.spice.grocery.ui.common.ItemRowContent
import app.spice.grocery.ui.common.Row as SRow
import app.spice.grocery.ui.common.SectionHeader
import app.spice.grocery.ui.common.SingleChoiceDialog
import app.spice.grocery.ui.common.SortDialog
import app.spice.grocery.ui.common.Sortable
import app.spice.grocery.ui.common.SpiceSnackbar
import app.spice.grocery.ui.common.SwipeAction
import app.spice.grocery.ui.common.SwipeDir
import app.spice.grocery.ui.common.SwipeRow
import app.spice.grocery.ui.common.itemSubtitle
import app.spice.grocery.ui.common.rememberSwipeRowState
import app.spice.grocery.ui.common.sectioned
import app.spice.grocery.ui.main.AddBox
import app.spice.grocery.ui.main.FabMode
import app.spice.grocery.ui.main.MorphFab
import app.spice.grocery.ui.main.Suggestion
import app.spice.grocery.ui.common.catalogSuggestions
import app.spice.grocery.ui.common.showSpiceSnackbar
import app.spice.grocery.ui.theme.Brand
import app.spice.grocery.ui.theme.Spice
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Bundle contents. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun BundleDetailRoute(nav: NavController, app: SpiceApp, bundleId: String) {
    val repo = app.repo
    val settings by app.settings.flow.collectAsState(initial = Settings())
    val bundle by repo.observeBundle(bundleId).collectAsState(initial = null)
    val items by repo.observeBundleItems(bundleId).collectAsState(initial = null)
    val lists by repo.observeLists().collectAsState(initial = emptyList())
    val catalog by repo.observeCatalog().collectAsState(initial = emptyList())
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    var snackJob by remember { mutableStateOf<Job?>(null) }
    val keyboard = LocalSoftwareKeyboardController.current
    val focus = LocalFocusManager.current

    var menu by remember { mutableStateOf(false) }
    var showSort by remember { mutableStateOf(false) }
    // Bumped when a swipe is cancelled from a dialog, so the collapsed row resets.
    var swipeEpoch by remember { mutableStateOf(0) }
    var pickList by remember { mutableStateOf<BundleItemView?>(null) }
    var addOpen by remember { mutableStateOf(false) }
    var addText by remember { mutableStateOf(TextFieldValue("")) }
    var removeCatalog by remember { mutableStateOf<Suggestion.Catalog?>(null) }
    var selection by remember { mutableStateOf(emptySet<String>()) }
    var confirmDelete by remember { mutableStateOf(false) }
    val haptics = LocalHapticFeedback.current
    val voice = rememberVoiceInput { t -> addText = TextFieldValue(t, TextRange(t.length)) }

    fun toast(msg: String, onUndo: (() -> Unit)? = null) {
        snackJob?.cancel()
        snackJob = scope.launch { showSpiceSnackbar(snackbar, msg, onUndo) }
    }

    fun addToList(v: BundleItemView, list: ShoppingList) = scope.launch {
        val i = v.item
        val (_, undo) = repo.addItem(list.id, ItemState.BUY, i.name, settings.mergeExisting, bundle?.name, i.amount, i.unit, i.notes)
        toast("${i.name} added to ${list.name}") { scope.launch { repo.undo(undo) } }
    }

    fun closeAdd() {
        addOpen = false; addText = TextFieldValue("")
        scope.hideKeyboardAfterClear { keyboard?.hide(); focus.clearFocus() }
    }

    fun addName(name: String) {
        if (name.isBlank()) return
        scope.launch { repo.addBundleItem(bundleId, name, settings.mergeExisting) }
    }

    BackHandler(addOpen) { closeAdd() }
    BackHandler(selection.isNotEmpty() && !addOpen) { selection = emptySet() }

    val sort = if (settings.bundleSort == SortMethod.ALPHA) SortMethod.ALPHA else SortMethod.CATEGORY

    Box(Modifier.fillMaxSize().background(Spice.colors.listBg)) {
        Column(Modifier.fillMaxSize()) {
            val n = items?.size ?: 0
            if (selection.isNotEmpty()) ColoredTopBar(
                "${selection.size}", Brand.Selection, onBack = null,
                navIcon = { IconButton(onClick = { selection = emptySet() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Done", tint = Color.White) } },
            ) {
                IconButton(onClick = { confirmDelete = true }) { Icon(Icons.Default.Delete, "Delete", tint = Color.White) }
            } else ColoredTopBar("$n Item${if (n == 1) "" else "s"}", Brand.Bundles, onBack = { nav.popBackStack() }) {
                Box {
                    IconButton(onClick = { menu = true }) { Icon(Icons.Default.MoreVert, "More", tint = Color.White) }
                    DropdownMenu(menu, { menu = false }) {
                        DropdownMenuItem(text = { Text("Sort by") }, onClick = { menu = false; showSort = true })
                    }
                }
            }
            val list = items
            if (list != null && list.isEmpty()) {
                EmptyState(
                    Brand.BundleEmpty, Icons.Default.Inventory2, "No items yet",
                    "Add items to this bundle. Adding the bundle to a list adds all of them at once.",
                )
            } else if (list != null) {
                val rows = remember(list, sort) {
                    sectioned(list.map { Sortable(it, it.item.id, it.item.name, it.category, it.item.sortKey, it.item.addedAt) }, sort)
                }
                val right = SwipeAction(Brand.Teal, Icons.AutoMirrored.Filled.Undo)
                val left = SwipeAction(Brand.Delete, Icons.Default.Delete)
                var local by remember(rows) { mutableStateOf(rows) }
                val listState = rememberLazyListState()
                val reorder = rememberReorderableLazyListState(listState) { from, to ->
                    val f = local.indexOfFirst { it.key == from.key }
                    val t = local.indexOfFirst { it.key == to.key }
                    if (f >= 0 && t >= 0) local = local.toMutableList().apply { add(t, removeAt(f)) }
                }
                val canReorder = sort == SortMethod.CATEGORY && selection.isEmpty()
                LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(bottom = 96.dp)) {
                    local.forEach { r ->
                        when (r) {
                            is SRow.Header -> stickyHeader(key = r.key) {
                                ReorderableItem(reorder, key = r.key, enabled = false) { SectionHeader(r.title) }
                            }
                            is SRow.Entry -> item(key = r.key) { ReorderableItem(reorder, key = r.key, enabled = canReorder) { dragging ->
                                val v = r.value
                                val i = v.item
                                val state = rememberSwipeRowState(i.id to swipeEpoch)
                                SwipeRow(
                                    state, left = left, right = right, enabled = selection.isEmpty(),
                                    modifier = if (dragging) Modifier.shadow(8.dp) else Modifier,
                                    onSwiped = { dir ->
                                        if (dir == SwipeDir.LEFT) scope.launch {
                                            // Must persist: soft-delete via the repository.
                                            val old = repo.deleteBundleItem(i.id)
                                            toast("${i.name} removed") { old?.let { o -> scope.launch { repo.restoreBundleItem(o) } } }
                                        } else when {
                                            lists.size == 1 -> addToList(v, lists.first())
                                            lists.isNotEmpty() -> pickList = v
                                        }
                                    },
                                ) {
                                    ItemRowContent(
                                        originKey = i.id,
                                        title = i.name,
                                        extra = null,
                                        subtitle = itemSubtitle(Units.describe(i.amount, i.unit), i.notes),
                                        color = Brand.category(v.category.colorIndex),
                                        selected = i.id in selection,
                                        onClick = {
                                            if (selection.isNotEmpty()) selection = if (i.id in selection) selection - i.id else selection + i.id
                                            else nav.navigate(Routes.editBundleItem(i.id))
                                        },
                                        onLongClick = {
                                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                            selection = if (i.id in selection) selection - i.id else selection + i.id
                                        },
                                        circleModifier = if (canReorder) Modifier.draggableHandle(onDragStopped = {
                                            val d = dropTarget(local, r.key, v.category.id, sort) { (it.value as BundleItemView).item.sortKey }
                                            scope.launch {
                                                repo.reorderBundleItem(i.id, d.before, d.after)
                                                if (d.newCategoryId != null) repo.setCategoryForName(i.name, d.newCategoryId)
                                            }
                                        }) else Modifier,
                                    )
                                }
                            } }
                        }
                    }
                }
            }
        }

        AddBox(
            visible = addOpen,
            text = addText,
            onText = { addText = it },
            suggestions = if (addOpen) remember(addText.text, catalog) { catalogSuggestions(addText.text, catalog) } else emptyList(),
            pendingBarcode = null,
            onClearBarcode = {},
            showLastBought = settings.showLastBought,
            onClose = { closeAdd() },
            onSubmit = {
                val t = addText.text.trim()
                addName(t)
                if (t.isEmpty() || !settings.keepDropdownOpen) closeAdd() else addText = TextFieldValue("")
            },
            onPick = { s, keep ->
                addName(s.title)
                if (keep || settings.keepDropdownOpen) addText = TextFieldValue("") else closeAdd()
            },
            onLongPress = { removeCatalog = it },
            onScan = null,
            onVoice = voice,
        )

        val mode = when {
            selection.isNotEmpty() && !addOpen -> FabMode.SELECT_ALL
            !addOpen -> FabMode.ADD
            addText.text.isBlank() -> FabMode.CLEAR
            else -> FabMode.CONFIRM
        }
        MorphFab(
            mode = mode,
            onClick = {
                when (mode) {
                    FabMode.SELECT_ALL -> selection = items.orEmpty().map { it.item.id }.toSet()
                    FabMode.ADD -> addOpen = true
                    FabMode.CLEAR -> closeAdd()
                    else -> {
                        addName(addText.text.trim())
                        if (settings.keepDropdownOpen) addText = TextFieldValue("") else closeAdd()
                    }
                }
            },
            onLongClick = null,
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .windowInsetsPadding(WindowInsets.navigationBars)
                .then(if (addOpen) Modifier.imePadding() else Modifier)
                .padding(end = 16.dp, bottom = 16.dp),
        )

        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).windowInsetsPadding(WindowInsets.navigationBars)) { SpiceSnackbar(it) }
    }

    if (confirmDelete) {
        ConfirmDialog("Delete?", confirmLabel = "Confirm", destructive = true, onDismiss = { confirmDelete = false }) {
            val ids = selection
            confirmDelete = false; selection = emptySet()
            scope.launch { ids.forEach { repo.deleteBundleItem(it) } }
        }
    }
    if (showSort) {
        SortDialog(sort, options = listOf(SortMethod.CATEGORY, SortMethod.ALPHA), onDismiss = { showSort = false }) {
            showSort = false; scope.launch { app.settings.setBundleSort(it) }
        }
    }
    pickList?.let { v ->
        SingleChoiceDialog("Add to which list?", lists, null, { it.name }, onDismiss = { pickList = null; swipeEpoch++ }) { l ->
            pickList = null; addToList(v, l)
        }
    }
    removeCatalog?.let { s ->
        ConfirmDialog("Remove ${s.title} from your catalogue?", confirmLabel = "Remove", destructive = true, onDismiss = { removeCatalog = null }) {
            removeCatalog = null; scope.launch { repo.removeFromCatalog(s.view.catalog.id) }
        }
    }
}
