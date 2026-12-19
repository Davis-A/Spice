package app.spice.grocery.ui.main

import android.content.Intent
import android.speech.RecognizerIntent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.DriveFileMove
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.DoneAll
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.spice.grocery.R
import app.spice.grocery.data.ALL_LISTS
import app.spice.grocery.data.BundleRow
import app.spice.grocery.data.COMBINED_PREFIX
import app.spice.grocery.data.ItemState
import app.spice.grocery.data.ItemView
import app.spice.grocery.data.Settings
import app.spice.grocery.data.ShoppingList
import app.spice.grocery.data.SortMethod
import app.spice.grocery.data.Units
import app.spice.grocery.ui.common.CheckBadge
import app.spice.grocery.ui.common.ConfirmDialog
import app.spice.grocery.ui.common.EmptyState
import app.spice.grocery.ui.common.HoldToDrag
import app.spice.grocery.ui.common.ItemRowContent
import app.spice.grocery.ui.common.LinkBadge
import app.spice.grocery.ui.common.Links
import app.spice.grocery.ui.common.MultiChoiceDialog
import app.spice.grocery.ui.common.PadlockBadge
import app.spice.grocery.ui.common.Row as SRow
import app.spice.grocery.ui.common.SectionHeader
import app.spice.grocery.ui.common.SingleChoiceDialog
import app.spice.grocery.ui.common.SortDialog
import app.spice.grocery.ui.common.Sortable
import app.spice.grocery.ui.common.SpiceSnackbar
import app.spice.grocery.ui.common.SwipeAction
import app.spice.grocery.ui.common.SwipeDir
import app.spice.grocery.ui.common.SwipeRow
import app.spice.grocery.ui.common.TextInputDialog
import app.spice.grocery.ui.common.TileShape
import app.spice.grocery.ui.common.hideKeyboardAfterClear
import app.spice.grocery.ui.common.itemSubtitle
import app.spice.grocery.ui.common.rememberSwipeRowState
import app.spice.grocery.ui.common.sectioned
import app.spice.grocery.ui.theme.Brand
import app.spice.grocery.ui.theme.Spice
import app.spice.grocery.ui.theme.roboto
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

/** Tab definitions. */
enum class Tab(val state: ItemState, val label: String, val color: Color, val emptyColor: Color) {
    NEXT(ItemState.NEXT, "Later", Brand.Next, Brand.NextEmpty),
    BUY(ItemState.BUY, "To buy", Brand.Teal, Brand.BuyEmpty),
    CART(ItemState.CART, "Trolley", Brand.Cart, Brand.CartEmpty),
}

sealed interface Nav {
    data class EditItem(val id: String) : Nav
    data object Bundles : Nav
    data object Lists : Nav
    data object Settings : Nav
    data object Categories : Nav
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun MainScreen(
    vm: MainViewModel,
    scanResult: PendingBarcode?,
    onScanConsumed: () -> Unit,
    onNavigate: (Nav) -> Unit,
    onScan: () -> Unit,
) {
    val settings by vm.settings.collectAsState()
    val lists by vm.lists.collectAsState()
    val current by vm.currentList.collectAsState()
    val items by vm.items.collectAsState()
    val catalog by vm.catalog.collectAsState()
    val selection by vm.selection.collectAsState()
    val buyCounts by vm.buyCounts.collectAsState()
    val combinedLists by vm.combinedLists.collectAsState()
    val viewTitle by vm.viewTitle.collectAsState()
    val syncPending by vm.syncPending.collectAsState()
    val syncOn by vm.syncOn.collectAsState()
    val multiView by vm.multiView.collectAsState()
    val listsById by vm.listsById.collectAsState()
    // "Add to which list?" in the All lists view: what to do with the list chosen.
    var chooseList by remember { mutableStateOf<((ShoppingList) -> Unit)?>(null) }
    var refreshing by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current

    val tabs = remember(settings.nextTimeEnabled) {
        if (settings.nextTimeEnabled) listOf(Tab.NEXT, Tab.BUY, Tab.CART) else listOf(Tab.BUY, Tab.CART)
    }
    val pager = rememberPagerState(initialPage = tabs.indexOf(Tab.BUY)) { tabs.size }
    // Re-centre on BUY LIST only when the set of tabs really changes (not on recreation, e.g. rotation).
    var tabsKey by rememberSaveable { mutableStateOf(settings.nextTimeEnabled) }
    LaunchedEffect(tabs) {
        if (tabsKey != settings.nextTimeEnabled) {
            tabsKey = settings.nextTimeEnabled
            pager.scrollToPage(tabs.indexOf(Tab.BUY))
        }
    }
    val tab = tabs.getOrElse(pager.currentPage) { Tab.BUY }

    val drawer = rememberDrawerState(DrawerValue.Closed)
    val snackbar = remember { SnackbarHostState() }

    var addOpen by remember { mutableStateOf(false) }
    var addText by remember { mutableStateOf(TextFieldValue("")) }
    var pendingBarcode by remember { mutableStateOf<PendingBarcode?>(null) }
    var bundleDialog by remember { mutableStateOf<Triple<Suggestion.BundleSuggestion, List<BundleRow>, String?>?>(null) }
    var removeCatalog by remember { mutableStateOf<Suggestion.Catalog?>(null) }
    var showSort by remember { mutableStateOf(false) }
    var showNewList by remember { mutableStateOf(false) }
    var showMove by remember { mutableStateOf(false) }
    var moveToListPick by remember { mutableStateOf(false) }
    var newBundleFromSel by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }

    fun closeAdd() {
        addOpen = false; addText = TextFieldValue(""); pendingBarcode = null
        scope.hideKeyboardAfterClear { keyboard?.hide(); focusManager.clearFocus() }
    }

    // Snackbars: 2s, newest replaces current.
    LaunchedEffect(Unit) {
        vm.toasts.collectLatest { t ->
            snackbar.currentSnackbarData?.dismiss()
            val r = withTimeoutOrNull(if (t.action != null) 5000 else if (t.long) 4000 else 2000) {
                snackbar.showSnackbar(t.message, actionLabel = if (t.undo != null) "Undo" else t.action, duration = SnackbarDuration.Indefinite)
            }
            if (r == null) snackbar.currentSnackbarData?.dismiss()
            if (r == SnackbarResult.ActionPerformed) {
                t.undo?.let { vm.undo(it) }
                t.onAction?.invoke()
            }
        }
    }

    /**
     * Runs [action] with the list to add to: the one being shown, or when showing several lists the one the person
     * picks (straight away if only one of them can take new items).
     */
    fun inList(action: (String?) -> Unit) {
        if (!multiView) return action(null)
        val writable = vm.addableLists()
        when (writable.size) {
            0 -> Unit
            1 -> action(writable[0].id)
            else -> chooseList = { l -> action(l.id) }
        }
    }

    // Barcode result from the scanner.
    LaunchedEffect(scanResult) {
        val r = scanResult ?: return@LaunchedEffect
        // Consume only after the lookup: clearing the key first would cancel this effect.
        if (multiView) {
            val name = vm.lookup(r.code)
            if (name == null) {
                pendingBarcode = r; addText = TextFieldValue(""); addOpen = true
            } else {
                closeAdd()
                inList { lid -> vm.addName(name, ItemState.BUY, lid) }
            }
        } else {
            val known = vm.scanned(r.code, ItemState.BUY)
            if (known == null) {
                pendingBarcode = r; addText = TextFieldValue(""); addOpen = true
            } else closeAdd()
        }
        onScanConsumed()
    }

    val voiceLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        val text = res.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull() ?: return@rememberLauncherForActivityResult
        val t = voiceToText(text)
        addText = TextFieldValue(t, TextRange(t.length))
    }
    val voiceAvailable = remember { android.speech.SpeechRecognizer.isRecognitionAvailable(context) }

    fun pick(s: Suggestion, keepOpen: Boolean) {
        when (s) {
            is Suggestion.AddNew, is Suggestion.Catalog -> inList { lid ->
                val pb = pendingBarcode
                if (pb != null) vm.linkAndAdd(pb.code, pb.format, s.title, ItemState.BUY, lid)
                else vm.addName(s.title, ItemState.BUY, lid)
                if (keepOpen || settings.keepDropdownOpen) {
                    addText = TextFieldValue(""); pendingBarcode = null
                } else closeAdd()
            }
            is Suggestion.BundleSuggestion -> inList { lid ->
                scope.launch { bundleDialog = Triple(s, vm.bundleRows(s), lid) }
            }
        }
    }

    fun submit() {
        val t = addText.text.trim()
        if (t.isEmpty()) { closeAdd(); return }
        val pb = pendingBarcode
        inList { lid ->
            if (pb != null) vm.linkAndAdd(pb.code, pb.format, t, ItemState.BUY, lid) else vm.addTyped(t, ItemState.BUY, lid)
            if (settings.keepDropdownOpen) { addText = TextFieldValue(""); pendingBarcode = null } else closeAdd()
        }
    }

    BackHandler(addOpen) { closeAdd() }
    BackHandler(selection.isNotEmpty() && !addOpen) { vm.clearSelection() }
    // The drawer's own back handling is tied to its gestures, which are off while closed (edge swipes belong to rows).
    BackHandler(drawer.isOpen) { scope.launch { drawer.close() } }

    ModalNavigationDrawer(
        drawerState = drawer,
        gesturesEnabled = drawer.isOpen,
        drawerContent = {
            AppDrawer { dest -> scope.launch { drawer.close() }; onNavigate(dest) }
        },
    ) {
        Box(Modifier.fillMaxSize().background(Spice.colors.listBg)) {
            Column(Modifier.fillMaxSize()) {
                MainTopBar(
                    syncPending = syncPending,
                    tab = tab, tabs = tabs, pagerPage = pager.currentPage,
                    counts = tabs.associateWith { t -> items.count { it.item.state == t.state } },
                    listName = viewTitle ?: current?.displayName ?: "",
                    // The list menu: All lists, your combined lists, then each list.
                    lists = buildList {
                        fun count(ids: Collection<String>) = ids.sumOf { buyCounts[it] ?: 0 }
                        add(Triple(ALL_LISTS, "All lists", count(lists.map { it.id })))
                        combinedLists.forEach { c -> add(Triple(COMBINED_PREFIX + c.id, c.name, count(vm.membersOf(c, lists)))) }
                        lists.forEach { l -> add(Triple(l.id, l.displayName, buyCounts[l.id] ?: 0)) }
                    },
                    currentListId = if (multiView) settings.currentListId else current?.id,
                    selectionCount = selection.size,
                    allSelected = selection.isNotEmpty() && items.filter { it.item.state == tab.state }.all { it.item.id in selection },
                    onMenu = { scope.launch { drawer.open() } },
                    onTab = { i -> scope.launch { pager.animateScrollToPage(i) } },
                    onSwitchList = { vm.switchList(it); scope.launch { pager.scrollToPage(tabs.indexOf(Tab.BUY)) } },
                    onNewList = { showNewList = true },
                    onSend = {
                        val send = Intent(Intent.ACTION_SEND).apply {
                            type = "text/plain"
                            putExtra(Intent.EXTRA_SUBJECT, "Shopping list: ${current?.name ?: viewTitle ?: "All lists"}")
                            putExtra(Intent.EXTRA_TEXT, vm.shareText())
                        }
                        context.startActivity(Intent.createChooser(send, "Share with…"))
                    },
                    onSort = { showSort = true },
                    onClearSelection = { vm.clearSelection() },
                    onMoveSelection = { showMove = true },
                    onDeleteSelection = { confirmDelete = true },
                )
                val pages: @Composable () -> Unit = { HorizontalPager(pager, Modifier.fillMaxSize(), key = { tabs[it] }) { page ->
                    val t = tabs[page]
                    TabPage(
                        tab = t,
                        items = items.filter { it.item.state == t.state },
                        settings = settings,
                        selection = selection,
                        multiView = multiView,
                        // Manual order is per list, so there's no dragging in All lists, nor in a list you can't edit.
                        reorderable = !multiView && current?.canWrite != false,
                        canWrite = { iv -> listsById[iv.item.listId]?.canWrite ?: true },
                        // "Family, Bob's" for a shared list (it already sits in brackets after the name).
                        listName = { iv -> listsById[iv.item.listId]?.let { l -> l.ownerName?.let { "${l.name}, $it's" } ?: l.name } },
                        onSwipe = { iv, dir -> vm.swipe(iv, swipeOutcome(t, dir, settings)) },
                        onOpen = { iv -> if (selection.isNotEmpty()) vm.toggleSelect(iv.item.id) else onNavigate(Nav.EditItem(iv.item.id)) },
                        onLongPress = { iv -> vm.toggleSelect(iv.item.id) },
                        onReorder = { id, before, after, newCat, name -> vm.reorder(id, before, after, newCat, name) },
                    )
                } }
                // Pull down to sync now, when signed in to a server.
                if (syncOn) {
                    PullToRefreshBox(
                        isRefreshing = refreshing,
                        onRefresh = {
                            refreshing = true
                            scope.launch { vm.refresh(); refreshing = false }
                        },
                        modifier = Modifier.fillMaxSize(),
                    ) { pages() }
                } else {
                    pages()
                }
            }

            AddBox(
                visible = addOpen,
                text = addText,
                onText = { addText = it },
                suggestions = if (addOpen) remember(addText.text, catalog, pendingBarcode) {
                    vm.suggestions(addText.text, catalog, includeBundles = pendingBarcode == null)
                } else emptyList(),
                pendingBarcode = pendingBarcode,
                onClearBarcode = { pendingBarcode = null },
                showLastBought = settings.showLastBought,
                onClose = { closeAdd() },
                onSubmit = { submit() },
                onPick = { s, keep -> pick(s, keep) },
                onLongPress = { removeCatalog = it },
                onScan = { onScan() },
                onVoice = if (voiceAvailable) ({
                    voiceLauncher.launch(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                        putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                    })
                }) else null,
            )

            // FAB: only on BUY LIST, or select-all in selection mode.
            // No adding to a list shared with you read-only (in All lists, as long as some list takes new items).
            val canAdd = if (multiView) vm.addableLists().isNotEmpty() else current?.canWrite != false
            val fabVisible = addOpen || selection.isNotEmpty() || (tab == Tab.BUY && canAdd)
            val snackShowing = snackbar.currentSnackbarData != null
            val fabLift by animateDpAsState(if (snackShowing && !addOpen) 48.dp else 0.dp, tween(200), label = "lift")
            if (fabVisible) {
                MorphFab(
                    mode = when {
                        selection.isNotEmpty() && !addOpen -> FabMode.SELECT_ALL
                        !addOpen -> FabMode.ADD
                        addText.text.isBlank() -> FabMode.CLEAR
                        else -> FabMode.CONFIRM
                    },
                    onClick = {
                        when {
                            selection.isNotEmpty() && !addOpen -> {
                                items.filter { it.item.state == tab.state }.forEach { if (it.item.id !in selection) vm.toggleSelect(it.item.id) }
                            }
                            !addOpen -> addOpen = true
                            addText.text.isBlank() -> closeAdd()
                            else -> submit()
                        }
                    },
                    onLongClick = { onScan() },
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .windowInsetsPadding(WindowInsets.navigationBars)
                        .padding(end = 16.dp, bottom = 16.dp + fabLift)
                        .imeAware(addOpen),
                )
            }

            SnackbarHost(
                snackbar,
                modifier = Modifier.align(Alignment.BottomCenter).windowInsetsPadding(WindowInsets.navigationBars),
            ) { SpiceSnackbar(it) }
        }
    }

    // ------------------------------------------------------------------ dialogs

    bundleDialog?.let { (s, rows, lid) ->
        val checked = remember(s) { mutableStateListOf(*Array(rows.size) { s.bundleId != null }) }
        MultiChoiceDialog(
            title = s.name, options = rows.map { r -> r.name + Units.describe(r.amount, r.unit).let { if (it.isEmpty()) "" else " ($it)" } },
            checked = checked, onToggle = { checked[it] = !checked[it] }, onDismiss = { bundleDialog = null },
        ) {
            TextButton(onClick = {
                vm.addBundle(s, rows.filterIndexed { i, _ -> checked[i] }, lid); bundleDialog = null; closeAdd()
            }) { Text("Add selected") }
            TextButton(onClick = { scope.launch { rows.forEachIndexed { i, r -> if (vm.covered(r, lid)) checked[i] = false } } }) {
                Text("Untick items already on the list")
            }
        }
    }
    removeCatalog?.let { s ->
        ConfirmDialog(
            title = "Remove ${s.title} from your catalogue?", confirmLabel = "Remove", destructive = true,
            onDismiss = { removeCatalog = null },
        ) { vm.removeFromCatalog(s.view.catalog.id); removeCatalog = null }
    }
    if (showSort) {
        SortDialog(settings.sort, onDismiss = { showSort = false }) { vm.setSort(it); showSort = false }
    }
    if (showNewList) {
        TextInputDialog(
            title = "New list", confirmLabel = "Create",
            validate = { n -> if (n.isBlank()) "Give it a name" else if (vm.listNameTaken(n)) "That name is already used" else null },
            onDismiss = { showNewList = false },
        ) { vm.createList(it); showNewList = false }
    }
    if (showMove) {
        val opts = buildList {
            if (vm.writableLists().any { it.id != current?.id }) add("Another list")
            if (settings.nextTimeEnabled) add("Later")
            add("To buy"); add("Trolley"); add("New bundle")
        }
        SingleChoiceDialog("Move items", opts, null, { it }, onDismiss = { showMove = false }) { o ->
            showMove = false
            when (o) {
                "Another list" -> moveToListPick = true
                "Later" -> vm.moveSelected(ItemState.NEXT)
                "To buy" -> vm.moveSelected(ItemState.BUY)
                "Trolley" -> vm.moveSelected(ItemState.CART)
                "New bundle" -> newBundleFromSel = true
            }
        }
    }
    if (moveToListPick) {
        SingleChoiceDialog("Choose a list", vm.writableLists().filter { it.id != current?.id }, null, { it.displayName }, onDismiss = { moveToListPick = false }) { l ->
            moveToListPick = false; vm.moveSelected(ItemState.BUY, l.id)
        }
    }
    if (newBundleFromSel) {
        TextInputDialog(
            title = "New bundle", confirmLabel = "Create", filter = { it.filterNot(Char::isDigit) },
            validate = { n -> if (n.isBlank()) "Give it a name" else if (vm.bundleNameTaken(n)) "That name is already used" else null },
            onDismiss = { newBundleFromSel = false },
        ) { vm.bundleFromSelected(it); newBundleFromSel = false }
    }
    chooseList?.let { then ->
        SingleChoiceDialog("Add to which list?", vm.addableLists(), null, { it.displayName }, onDismiss = { chooseList = null }) { l ->
            chooseList = null
            then(l)
        }
    }
    if (confirmDelete) {
        ConfirmDialog("Delete?", confirmLabel = "Confirm", destructive = true, onDismiss = { confirmDelete = false }) {
            vm.deleteSelected(); confirmDelete = false
        }
    }
}

private fun Modifier.imeAware(enabled: Boolean): Modifier =
    if (enabled) this.then(Modifier.imePadding()) else this

/** What a swipe does to an item. */
sealed interface Swipe {
    data class Move(val to: ItemState) : Swipe
    /** Off the list now, as if the trip had ended. */
    data object Bought : Swipe
    data object Delete : Swipe
}

/** Swipe outcomes per tab. */
fun swipeOutcome(tab: Tab, dir: SwipeDir, s: Settings): Swipe = when (tab) {
    Tab.BUY -> if (dir == SwipeDir.RIGHT) Swipe.Move(ItemState.CART) else if (s.nextTimeEnabled) Swipe.Move(ItemState.NEXT) else Swipe.Delete
    Tab.CART -> if (dir == SwipeDir.RIGHT) Swipe.Bought else Swipe.Move(ItemState.BUY)
    Tab.NEXT -> if (dir == SwipeDir.RIGHT) Swipe.Move(ItemState.BUY) else Swipe.Delete
}

private val deleteAction = SwipeAction(Brand.Delete, Icons.Default.Delete)

fun swipeActions(tab: Tab, s: Settings): Pair<SwipeAction, SwipeAction> = when (tab) {
    Tab.BUY -> SwipeAction(Brand.Cart, Icons.Default.ShoppingCart) to
        (if (s.nextTimeEnabled) SwipeAction(Brand.Next, Icons.Default.Schedule) else deleteAction)
    Tab.CART -> SwipeAction(Brand.Bought, Icons.Default.DoneAll) to SwipeAction(Brand.Teal, Icons.AutoMirrored.Filled.Undo)
    Tab.NEXT -> SwipeAction(Brand.Teal, Icons.AutoMirrored.Filled.Undo, flipIcon = true) to deleteAction
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TabPage(
    tab: Tab,
    items: List<ItemView>,
    settings: Settings,
    selection: Set<String>,
    multiView: Boolean,
    reorderable: Boolean,
    canWrite: (ItemView) -> Boolean,
    listName: (ItemView) -> String?,
    onSwipe: (ItemView, SwipeDir) -> Unit,
    onOpen: (ItemView) -> Unit,
    onLongPress: (ItemView) -> Unit,
    onReorder: (id: String, before: String?, after: String?, newCategoryId: String?, name: String) -> Unit,
) {
    // Empty view fades in/out.
    val empty = items.isEmpty()
    androidx.compose.animation.AnimatedVisibility(empty, enter = fadeIn(tween(300, delayMillis = 150)), exit = fadeOut(tween(200))) {
        // Scrollable (at full height) so pull-to-refresh works on an empty tab too.
        androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxSize()) {
            val full = Modifier.height(maxHeight)
            Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                when (tab) {
                    Tab.BUY -> EmptyState(tab.emptyColor, Icons.Default.Check, "Nothing to buy", "Everything on your list is done. Tap + to add more.", full)
                    Tab.CART -> EmptyState(tab.emptyColor, Icons.Default.ShoppingCart, "Trolley is empty", "Tick items off as you shop. When you finish, they come off the list.", full)
                    Tab.NEXT -> EmptyState(tab.emptyColor, Icons.Default.Schedule, "Nothing saved for later", "Swipe an item left to save it for your next shop.", full)
                }
            }
        }
    }
    if (empty) return
    val rows = remember(items, settings.sort, tab) {
        sectioned(
            items.map { Sortable(it, it.item.id, it.item.name, it.category, it.item.sortKey, it.item.addedAt) },
            settings.sort,
            headers = tab == Tab.BUY,
        )
    }
    var local by remember(rows) { mutableStateOf(rows) }
    val canReorder = reorderable && tab == Tab.BUY && (settings.sort == SortMethod.CATEGORY || settings.sort == SortMethod.MANUAL)
    val listState = rememberLazyListState()
    // Scroll to a newly added item, showing its section header too.
    var knownIds by remember(tab) { mutableStateOf<Set<String>?>(null) }
    LaunchedEffect(rows) {
        val ids = items.map { it.item.id }.toSet()
        val prev = knownIds
        knownIds = ids
        if (prev == null) return@LaunchedEffect
        val added = items.filter { it.item.id !in prev }.maxByOrNull { it.item.addedAt } ?: return@LaunchedEffect
        val idx = rows.indexOfFirst { it.key == added.item.id }
        if (idx >= 0) {
            val target = if (idx > 0 && rows[idx - 1] is SRow.Header) idx - 1 else idx
            val visible = listState.layoutInfo.visibleItemsInfo.any { it.index == idx }
            if (!visible) listState.animateScrollToItem(target)
        }
    }
    // Set when a held row actually moves; a hold released without moving starts/extends selection instead.
    var dragMoved by remember { mutableStateOf(false) }
    val reorder = rememberReorderableLazyListState(listState) { from, to ->
        val f = local.indexOfFirst { it.key == from.key }
        val t = local.indexOfFirst { it.key == to.key }
        if (f >= 0 && t >= 0 && f != t) {
            local = local.toMutableList().apply { add(t, removeAt(f)) }
            dragMoved = true
        }
    }
    val (rightAction, leftAction) = swipeActions(tab, settings)
    val haptics = LocalHapticFeedback.current
    LazyColumn(state = listState, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
        local.forEach { r ->
            when (r) {
                is SRow.Header -> stickyHeader(key = r.key) {
                    ReorderableItem(reorder, key = r.key, enabled = false) { SectionHeader(r.title) }
                }
                is SRow.Entry -> item(key = r.key) {
                    ReorderableItem(reorder, key = r.key, enabled = canReorder) { dragging ->
                        val iv = r.value
                        val writable = canWrite(iv)
                        val state = rememberSwipeRowState(iv.item.id)
                        SwipeRow(
                            state, left = leftAction, right = rightAction,
                            enabled = selection.isEmpty() && writable,
                            onSwiped = { dir -> onSwipe(iv, dir) },
                            modifier = Modifier.then(if (dragging) Modifier.shadow(8.dp) else Modifier),
                        ) {
                            val i = iv.item
                            ItemRowContent(
                                originKey = i.id,
                                title = iv.name,
                                // In All lists, which list it's on; then its bundle.
                                extra = listOfNotNull(listName(iv).takeIf { multiView }, i.bundleName?.takeIf { settings.showBundleName })
                                    .joinToString(" · ").ifEmpty { null },
                                subtitle = itemSubtitle(Units.describe(i.amount, i.unit), i.notes),
                                color = Brand.category(iv.category.colorIndex),
                                selected = i.id in selection,
                                onClick = { onOpen(iv) },
                                // Hold + drag moves the item (into another category in Category sort);
                                // hold + release without moving toggles multi-selection (review 3).
                                // One detector handles tap, hold and drag so they can't fight (HoldToDrag).
                                onLongClick = if (canReorder || !writable) null else ({ onLongPress(iv) }),
                                rowGesture = if (canReorder) { tap, interactions -> Modifier.draggableHandle(
                                    interactionSource = interactions,
                                    dragGestureDetector = HoldToDrag(tap, interactions),
                                    onDragStarted = {
                                        dragMoved = false
                                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                    },
                                    onDragStopped = {
                                        if (!dragMoved) {
                                            onLongPress(iv)
                                        } else {
                                            val idx = local.indexOfFirst { it.key == r.key }
                                            val prev = local.getOrNull(idx - 1) as? SRow.Entry<ItemView>
                                            val next = local.getOrNull(idx + 1) as? SRow.Entry<ItemView>
                                            // Dropping under another category's header changes the category.
                                            val headerAbove = local.take(idx).lastOrNull { it is SRow.Header } as? SRow.Header
                                            val newCat = headerAbove?.categoryId?.takeIf { settings.sort == SortMethod.CATEGORY && it != iv.category.id }
                                            val before = prev?.value?.item?.sortKey
                                            val after = next?.value?.item?.sortKey
                                            val b = before?.takeIf { after == null || it < after }
                                            onReorder(i.id, b, after?.takeIf { b == null || it > b }, newCat, i.name)
                                        }
                                        dragMoved = false
                                    },
                                ) } else null,
                                trailing = run {
                                    val end: (@Composable () -> Unit)? = if (!writable) {
                                        // Read-only: a quiet padlock where the tick would be, whatever the tick setting.
                                        { PadlockBadge() }
                                    } else if (tab == Tab.BUY && !settings.hideCheckButton && selection.isEmpty()) {
                                        { CheckBadge { state.commit(SwipeDir.RIGHT) } }
                                    } else null
                                    // A web address in the notes: a link button left of that, opening the first one.
                                    val link = Links.find(i.notes).firstOrNull()?.url?.takeIf { selection.isEmpty() }
                                    if (link == null) end
                                    else ({ Row { LinkBadge(link); if (end != null) end() else Spacer(Modifier.width(16.dp)) } })
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MainTopBar(
    syncPending: SyncPending?,
    tab: Tab,
    tabs: List<Tab>,
    pagerPage: Int,
    counts: Map<Tab, Int>,
    listName: String,
    lists: List<Triple<String, String, Int>>,
    currentListId: String?,
    selectionCount: Int,
    allSelected: Boolean,
    onMenu: () -> Unit,
    onTab: (Int) -> Unit,
    onSwitchList: (String) -> Unit,
    onNewList: () -> Unit,
    onSend: () -> Unit,
    onSort: () -> Unit,
    onClearSelection: () -> Unit,
    onMoveSelection: () -> Unit,
    onDeleteSelection: () -> Unit,
) {
    val colors = Spice.colors
    val selecting = selectionCount > 0
    val target = if (selecting) Brand.selection(colors) else Brand.toolbar(tab.color, colors)
    val bar by animateColorAsState(target, tween(300), label = "toolbar")
    Column(Modifier.fillMaxWidth().shadow(4.dp).background(bar)) {
        Box(Modifier.fillMaxWidth().windowInsetsTopHeight(WindowInsets.statusBars).background(Brand.statusBar(bar, colors)))
        Row(Modifier.fillMaxWidth().height(56.dp), verticalAlignment = Alignment.CenterVertically) {
            if (selecting) {
                IconButton(onClick = onClearSelection) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Done", tint = Color.White) }
                Text(if (allSelected) "$selectionCount  (ALL)" else "$selectionCount", style = roboto(20.sp, FontWeight.Medium, Color.White), modifier = Modifier.weight(1f).padding(start = 8.dp))
                IconButton(onClick = onMoveSelection) { Icon(Icons.AutoMirrored.Filled.DriveFileMove, "Move to list", tint = Color.White) }
                IconButton(onClick = onDeleteSelection) { Icon(Icons.Default.Delete, "Delete", tint = Color.White) }
            } else {
                IconButton(onClick = onMenu) { Icon(Icons.Default.Menu, "Menu", tint = Color.White) }
                var listMenu by remember { mutableStateOf(false) }
                Box(Modifier.weight(1f)) {
                    Row(
                        Modifier.clip(RoundedCornerShape(4.dp)).clickable { listMenu = true }.padding(start = 8.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(listName, style = roboto(20.sp, FontWeight.Medium, Color.White), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                        Icon(Icons.Default.ArrowDropDown, null, tint = Color.White)
                    }
                    ListDropdown(listMenu, { listMenu = false }, lists, currentListId, onSwitchList, onNewList)
                }
                var overflow by remember { mutableStateOf(false) }
                syncPending?.let { SyncPendingSpinner(failed = it == SyncPending.FAILED) }
                Box {
                    IconButton(onClick = { overflow = true }) { Icon(Icons.Default.MoreVert, "More", tint = Color.White) }
                    DropdownMenu(overflow, { overflow = false }) {
                        DropdownMenuItem(text = { Text("Share list") }, onClick = { overflow = false; onSend() })
                        DropdownMenuItem(text = { Text("Sort by") }, onClick = { overflow = false; onSort() })
                    }
                }
            }
        }
        TabStrip(tabs, pagerPage, counts, bar, onTab)
    }
}

/**
 * A small spinner beside ⋮ while changes are waiting to reach the server: orange while waiting or syncing, red when
 * the last attempt failed (it turns orange again when the retry starts).
 */
@Composable
private fun SyncPendingSpinner(failed: Boolean) {
    val c = if (failed) Brand.Delete else Brand.Next
    val label = if (failed) "Changes not synced yet: couldn't reach the server" else "Changes waiting to sync"
    CircularProgressIndicator(
        color = c, trackColor = c.copy(alpha = 0.3f), strokeWidth = 2.dp,
        modifier = Modifier.padding(end = 2.dp).size(14.dp).semantics { contentDescription = label },
    )
}

@Composable
private fun ListDropdown(
    open: Boolean,
    onDismiss: () -> Unit,
    lists: List<Triple<String, String, Int>>,
    currentListId: String?,
    onSwitch: (String) -> Unit,
    onNew: () -> Unit,
) {
    val c = Spice.colors
    DropdownMenu(open, onDismiss, containerColor = c.popup, modifier = Modifier.width(260.dp)) {
        lists.forEach { (id, name, n) ->
            Row(
                Modifier.fillMaxWidth().height(52.dp).clickable { onDismiss(); onSwitch(id) },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.width(3.dp).fillMaxHeight().background(if (id == currentListId) Brand.FabAdd else Color.Transparent))
                Column(Modifier.padding(start = 16.dp)) {
                    Text(name, style = roboto(Spice.sp(16f), FontWeight.Normal, c.text0))
                    Text("$n item${if (n == 1) "" else "s"}", style = roboto(Spice.sp(12f), FontWeight.Normal, c.text3))
                }
            }
        }
        HorizontalDivider(color = c.divider)
        Row(
            Modifier.fillMaxWidth().height(48.dp).clickable { onDismiss(); onNew() }.padding(start = 19.dp, end = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("New list", style = roboto(Spice.sp(16f), FontWeight.Medium, c.text0), modifier = Modifier.weight(1f))
            Icon(Icons.Default.Add, null, tint = c.text2)
        }
    }
}

/** 42dp tab strip with count badges and a yellow indicator. */
@Composable
private fun TabStrip(tabs: List<Tab>, page: Int, counts: Map<Tab, Int>, bar: Color, onTab: (Int) -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth().height(42.dp)) {
        val w = maxWidth / tabs.size
        Row(Modifier.fillMaxSize()) {
            tabs.forEachIndexed { i, t ->
                val sel = i == page
                val alpha by animateFloatAsState(if (sel) 1f else 0.53f, tween(300), label = "tabAlpha")
                Row(
                    Modifier.weight(1f).fillMaxHeight().clickable { onTab(i) },
                    horizontalArrangement = androidx.compose.foundation.layout.Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(t.label, style = roboto(14.sp, FontWeight.SemiBold, Color.White.copy(alpha = if (sel) 1f else 0.6f)))
                    Spacer(Modifier.width(7.dp))
                    Box(
                        Modifier.alpha(alpha).clip(RoundedCornerShape(50)).background(Color.White)
                            .padding(horizontal = 6.dp, vertical = 1.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        // Badge number animates when the count changes.
                        AnimatedContent(
                            counts[t] ?: 0,
                            transitionSpec = {
                                val up = targetState > initialState
                                (slideInVertically { if (up) it else -it } + fadeIn()) togetherWith (slideOutVertically { if (up) -it else it } + fadeOut())
                            },
                            label = "badge",
                        ) { n -> Text("$n", style = roboto(10.sp, FontWeight.Bold, bar)) }
                    }
                }
            }
        }
        val x by animateDpAsState(w * page, tween(300), label = "indicator")
        // A short rounded bar under the selected tab.
        Box(
            Modifier.align(Alignment.BottomStart).offset { androidx.compose.ui.unit.IntOffset((x + 28.dp).roundToPx(), 0) }
                .width(w - 56.dp).height(3.dp).clip(RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp)).background(Brand.Indicator),
        )
    }
}

enum class FabMode { ADD, CLEAR, CONFIRM, SELECT_ALL }

/** Rounded-square add button that morphs + → ← / ✓. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun MorphFab(mode: FabMode, onClick: () -> Unit, onLongClick: (() -> Unit)?, modifier: Modifier = Modifier) {
    val color by animateColorAsState(
        when (mode) {
            FabMode.ADD -> Brand.FabAdd
            FabMode.CLEAR -> Brand.FabClear
            FabMode.CONFIRM -> Brand.FabConfirm
            FabMode.SELECT_ALL -> Brand.FabSelectAll
        }, tween(300), label = "fab",
    )
    val rotation by animateFloatAsState(if (mode == FabMode.ADD) -45f else 0f, tween(300), label = "fabRot")
    val icon: ImageVector = when (mode) {
        FabMode.ADD -> Icons.Default.Close
        FabMode.CLEAR -> Icons.AutoMirrored.Filled.ArrowBack
        FabMode.CONFIRM -> Icons.Default.Check
        FabMode.SELECT_ALL -> Icons.Default.DoneAll
    }
    Box(
        modifier
            .size(56.dp)
            .shadow(6.dp, RoundedCornerShape(18.dp))
            .clip(RoundedCornerShape(18.dp))
            .background(color)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, mode.name, tint = Color.White, modifier = Modifier.size(26.dp).rotate(rotation))
    }
}

@Composable
private fun AppDrawer(onNavigate: (Nav) -> Unit) {
    val c = Spice.colors
    ModalDrawerSheet(drawerContainerColor = c.drawer, drawerShape = RoundedCornerShape(topEnd = 16.dp, bottomEnd = 16.dp)) {
        // Header: grocery-bag motif on a teal band.
        Box(
            Modifier.fillMaxWidth().height(180.dp)
                .background(Brush.verticalGradient(listOf(Color(0xFF13998B), Brand.Teal)).let { b -> when {
                    c.oled -> Brush.verticalGradient(listOf(Color(0xFF0B2421), Color.Black))
                    c.dark -> Brush.verticalGradient(listOf(Color(0xFF1E5C57), Color(0xFF15403C)))
                    else -> b
                } }),
        ) {
            Icon(
                painterResource(R.drawable.ic_launcher_foreground), null, tint = Color.Unspecified,
                modifier = Modifier.size(170.dp).align(Alignment.BottomEnd).offset(x = 24.dp, y = 30.dp),
            )
            Column(Modifier.align(Alignment.BottomStart).padding(start = 20.dp, bottom = 18.dp)) {
                Text("Spice", style = roboto(30.sp, FontWeight.Normal, Color.White))
                Text("Shopping list", style = roboto(14.sp, FontWeight.Normal, Color.White.copy(alpha = 0.85f)))
            }
        }
        Spacer(Modifier.height(8.dp))
        DrawerRow("Bundles", Icons.Default.Inventory2, Brand.Bundles) { onNavigate(Nav.Bundles) }
        DrawerRow("Lists", Icons.AutoMirrored.Filled.List, Brand.ListsDrawer) { onNavigate(Nav.Lists) }
        Spacer(Modifier.height(8.dp))
        HorizontalDivider(color = c.divider)
        DrawerRow("Settings", Icons.Default.Settings, Color(0xFF868F8F)) { onNavigate(Nav.Settings) }
        Spacer(Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars))
    }
}

@Composable
private fun DrawerRow(label: String, icon: ImageVector, color: Color, onClick: () -> Unit) {
    val c = Spice.colors
    Row(
        Modifier.fillMaxWidth().height(60.dp).clickable(onClick = onClick).padding(start = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(32.dp).clip(TileShape).background(color), contentAlignment = Alignment.Center) {
            Icon(icon, null, tint = Color.White, modifier = Modifier.size(18.dp))
        }
        Spacer(Modifier.width(26.dp))
        Text(label, style = roboto(Spice.sp(14f), FontWeight.Medium, c.text1))
    }
}

/** Voice text → title case with "zero".."nine" → digits. */
fun voiceToText(s: String): String {
    val nums = listOf("zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine")
    return s.split(" ").joinToString(" ") { w ->
        val i = nums.indexOf(w.lowercase())
        if (i >= 0) i.toString() else w.replaceFirstChar { it.uppercaseChar() }
    }
}
