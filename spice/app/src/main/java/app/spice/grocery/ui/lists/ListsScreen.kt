package app.spice.grocery.ui.lists

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Sort
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import app.spice.grocery.SpiceApp
import app.spice.grocery.data.CombinedList
import app.spice.grocery.data.ListRef
import app.spice.grocery.data.Settings
import app.spice.grocery.ui.common.SectionHeader
import app.spice.grocery.ui.theme.roboto
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.ui.text.font.FontWeight
import app.spice.grocery.data.ShoppingList
import app.spice.grocery.ui.common.ColoredTopBar
import app.spice.grocery.ui.common.ConfirmDialog
import app.spice.grocery.ui.common.SingleChoiceDialog
import app.spice.grocery.ui.common.SpiceSnackbar
import app.spice.grocery.ui.common.TextInputDialog
import app.spice.grocery.ui.theme.Brand
import app.spice.grocery.ui.theme.Spice
import kotlinx.coroutines.launch
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

/** "Lists": purple rows, ⋮ Rename / Reorder / Delete, drag the icon to reorder. */
@Composable
fun ListsRoute(nav: NavController, app: SpiceApp) {
    val repo = app.repo
    val scope = rememberCoroutineScope()
    val lists by repo.observeLists().collectAsState(initial = emptyList())
    val counts by repo.observeBuyCounts().collectAsState(initial = emptyList())
    val combinedLists by repo.observeCombinedLists().collectAsState(initial = emptyList())
    var creatingCombined by remember { mutableStateOf(false) }
    var editingCombined by remember { mutableStateOf<CombinedList?>(null) }
    var deletingCombined by remember { mutableStateOf<CombinedList?>(null) }
    val settings by app.settings.flow.collectAsState(initial = Settings())
    val snackbar = remember { SnackbarHostState() }

    var local by remember { mutableStateOf<List<ShoppingList>>(emptyList()) }
    LaunchedEffect(lists) { local = lists }

    var creating by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf<ShoppingList?>(null) }
    var deleting by remember { mutableStateOf<ShoppingList?>(null) }
    var movingFrom by remember { mutableStateOf<ShoppingList?>(null) }
    var sharingList by remember { mutableStateOf<ShoppingList?>(null) }
    val syncConfig by app.settings.syncConfig.collectAsState(initial = null)

    fun toast(msg: String) = scope.launch {
        snackbar.currentSnackbarData?.dismiss()
        snackbar.showSnackbar(msg, duration = SnackbarDuration.Short)
    }

    suspend fun afterDelete(deleted: ShoppingList, fallback: String?) {
        val current = settings.currentListId ?: lists.firstOrNull()?.id
        if (current == deleted.id) {
            val other = fallback ?: lists.firstOrNull { it.id != deleted.id }?.id
            if (other != null) app.settings.setCurrentList(other)
        }
    }

    val listState = rememberLazyListState()
    val reorder = rememberReorderableLazyListState(listState) { from, to ->
        local = local.toMutableList().apply { add(to.index, removeAt(from.index)) }
    }

    Box(Modifier.fillMaxSize().background(Spice.colors.listBg)) {
        Column(Modifier.fillMaxSize()) {
            ColoredTopBar("Lists", Brand.Lists, onBack = { nav.popBackStack() }) {
                IconButton(onClick = { creating = true }) { Icon(Icons.Default.Add, "New list", tint = Color.White) }
            }
            LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = 24.dp),
            ) {
                items(local, key = { it.id }) { l ->
                    ReorderableItem(reorder, key = l.id) { dragging ->
                        val n = counts.firstOrNull { it.listId == l.id }?.n ?: 0
                        ConfigRow(
                            name = l.displayName,
                            color = Brand.Lists,
                            subtitle = "$n item${if (n == 1) "" else "s"}" + if (l.isShared) " · shared by ${l.ownerName}" else "",
                            modifier = if (dragging) Modifier.shadow(8.dp) else Modifier,
                            circleModifier = Modifier.draggableHandle(
                                onDragStopped = {
                                    val idx = local.indexOfFirst { it.id == l.id }
                                    val before = local.getOrNull(idx - 1)?.sortKey
                                    val after = local.getOrNull(idx + 1)?.sortKey
                                    if (idx >= 0 && (before == null || after == null || before < after)) {
                                        scope.launch { repo.reorderList(l.id, before, after) }
                                    }
                                },
                            ),
                            // Only the owner can rename or delete a shared list (SYNC.md, "Sharing").
                            menu = listOfNotNull(
                                RowMenuItem("Rename", Icons.Default.Edit) { renaming = l }.takeIf { !l.isShared },
                                // Sharing with other people on your server: only for your own lists, when signed in.
                                RowMenuItem("Share…", Icons.Default.Share) { sharingList = l }
                                    .takeIf { !l.isShared && syncConfig != null },
                                RowMenuItem("Reorder", Icons.AutoMirrored.Filled.Sort) { toast("Hold and drag to rearrange") },
                                RowMenuItem("Delete", Icons.Default.Delete) {
                                    if (lists.size <= 1) toast("You need at least one list") else deleting = l
                                }.takeIf { !l.isShared },
                            ),
                        )
                    }
                }
                // Combined lists: several lists shown together, chosen from the main screen's list menu.
                item(key = "combined-header") { SectionHeader("Combined lists") }
                items(combinedLists, key = { "combined:" + it.id }) { c ->
                    val members = local.filter { ListRef.of(it) in c.refs.toSet() }
                    ConfigRow(
                        name = c.name,
                        color = Brand.ListsDrawer,
                        subtitle = members.joinToString(", ") { it.displayName }.ifEmpty { "No lists" },
                        menu = listOf(
                            RowMenuItem("Edit", Icons.Default.Edit) { editingCombined = c },
                            RowMenuItem("Delete", Icons.Default.Delete) { deletingCombined = c },
                        ),
                    )
                }
                item(key = "combined-new") {
                    Row(
                        Modifier.fillMaxWidth().height(56.dp).background(Spice.colors.row).clickable { creatingCombined = true }
                            .padding(start = 19.dp, end = 16.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("New combined list", style = roboto(Spice.sp(16f), FontWeight.Medium, Spice.colors.text0), modifier = Modifier.weight(1f))
                        Icon(Icons.Default.Add, null, tint = Spice.colors.text2)
                    }
                }
            }
        }
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).windowInsetsPadding(WindowInsets.navigationBars)) { SpiceSnackbar(it) }
    }

    if (creating) {
        TextInputDialog(
            title = "New list", confirmLabel = "Create",
            validate = { n -> if (n.isBlank()) "Give it a name" else if (repo.listNameTaken(n)) "That name is already used" else null },
            onDismiss = { creating = false },
        ) { name -> creating = false; scope.launch { repo.createList(name) } }
    }
    renaming?.let { l ->
        TextInputDialog(
            title = "Rename list", initial = l.name, confirmLabel = "Rename",
            validate = { n -> if (n.isBlank()) "Give it a name" else if (repo.listNameTaken(n, l.id)) "That name is already used" else null },
            onDismiss = { renaming = null },
        ) { name -> renaming = null; scope.launch { repo.renameList(l.id, name) } }
    }
    sharingList?.let { l -> ShareDialog(app, l) { sharingList = null } }
    if (creatingCombined) {
        CombinedListDialog(
            "New combined list", lists, confirmLabel = "Create", nameTaken = { repo.combinedNameTaken(it) },
            onDismiss = { creatingCombined = false },
        ) { name, refs -> creatingCombined = false; scope.launch { repo.createCombinedList(name, refs) } }
    }
    editingCombined?.let { c ->
        CombinedListDialog(
            "Edit combined list", lists, c.name, c.refs.toSet(), confirmLabel = "Save",
            nameTaken = { repo.combinedNameTaken(it, c.id) }, onDismiss = { editingCombined = null },
        ) { name, refs -> editingCombined = null; scope.launch { repo.updateCombinedList(c.id, name, refs) } }
    }
    deletingCombined?.let { c ->
        ConfirmDialog(
            title = "Delete combined list?",
            text = "Delete ${c.name}? Its lists and their items stay as they are.",
            confirmLabel = "Delete", destructive = true,
            onDismiss = { deletingCombined = null },
        ) { deletingCombined = null; scope.launch { repo.deleteCombinedList(c.id) } }
    }
    deleting?.let { l ->
        ConfirmDialog(
            title = "Delete list?",
            text = "Delete ${l.name}? You can move its items to another list first.",
            confirmLabel = "Delete", destructive = true,
            neutralLabel = "Move items",
            onNeutral = { deleting = null; movingFrom = l },
            onDismiss = { deleting = null },
        ) {
            deleting = null
            scope.launch { repo.deleteList(l.id, null); afterDelete(l, null) }
        }
    }
    movingFrom?.let { l ->
        SingleChoiceDialog(
            title = "Move items to", options = lists.filter { it.id != l.id }, selected = null, label = { it.displayName },
            onDismiss = { movingFrom = null },
        ) { target ->
            movingFrom = null
            scope.launch { repo.deleteList(l.id, target.id); afterDelete(l, target.id) }
        }
    }
}
