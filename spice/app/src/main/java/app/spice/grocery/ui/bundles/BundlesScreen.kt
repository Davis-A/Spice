package app.spice.grocery.ui.bundles

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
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
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import app.spice.grocery.SpiceApp
import app.spice.grocery.data.Bundle
import app.spice.grocery.ui.Routes
import app.spice.grocery.ui.common.ColoredTopBar
import app.spice.grocery.ui.common.ConfirmDialog
import app.spice.grocery.ui.common.EmptyState
import app.spice.grocery.ui.common.LetterCircle
import app.spice.grocery.ui.common.SpiceSnackbar
import app.spice.grocery.ui.common.TextInputDialog
import app.spice.grocery.ui.common.showSpiceSnackbar
import app.spice.grocery.ui.theme.Brand
import app.spice.grocery.ui.theme.Spice
import app.spice.grocery.ui.theme.roboto
import kotlinx.coroutines.launch
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

/** Bundle list. */
@Composable
fun BundlesRoute(nav: NavController, app: SpiceApp) {
    val repo = app.repo
    val bundles by repo.observeBundles().collectAsState(initial = null)
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val haptics = LocalHapticFeedback.current

    var create by remember { mutableStateOf(false) }
    var rename by remember { mutableStateOf<Bundle?>(null) }
    var delete by remember { mutableStateOf<Bundle?>(null) }

    var local by remember { mutableStateOf(emptyList<Bundle>()) }
    LaunchedEffect(bundles) { bundles?.let { local = it } }
    val listState = rememberLazyListState()
    val reorder = rememberReorderableLazyListState(listState) { from, to ->
        local = local.toMutableList().apply { add(to.index, removeAt(from.index)) }
    }

    Box(Modifier.fillMaxSize().background(Spice.colors.listBg)) {
        Column(Modifier.fillMaxSize()) {
            ColoredTopBar("Bundles", Brand.Bundles, onBack = { nav.popBackStack() }) {
                IconButton(onClick = { create = true }) { Icon(Icons.Default.Add, "New bundle", tint = Color.White) }
            }
            if (bundles?.isEmpty() == true) {
                EmptyState(
                    Brand.BundleEmpty, Icons.Default.Inventory2, "No bundles yet",
                    "A bundle is a set of items you buy together, such as a recipe or weekly basics. Add them all to a list at once.",
                )
            } else {
                LazyColumn(state = listState, modifier = Modifier.fillMaxSize()) {
                    items(local, key = { it.id }) { b ->
                        ReorderableItem(reorder, key = b.id) { dragging ->
                            BundleRow(
                                b,
                                modifier = if (dragging) Modifier.shadow(8.dp) else Modifier,
                                handle = Modifier.draggableHandle(
                                    onDragStarted = { haptics.performHapticFeedback(HapticFeedbackType.LongPress) },
                                    onDragStopped = {
                                        val idx = local.indexOfFirst { it.id == b.id }
                                        val before = local.getOrNull(idx - 1)?.sortKey
                                        val after = local.getOrNull(idx + 1)?.sortKey
                                        if (before == null || after == null || before < after) {
                                            scope.launch { repo.reorderBundle(b.id, before, after) }
                                        }
                                    },
                                ),
                                onClick = { nav.navigate(Routes.bundle(b.id)) },
                                onCreateList = {
                                    scope.launch {
                                        val name = repo.createListFromBundle(b.id)
                                        showSpiceSnackbar(snackbar, "List \"$name\" created")
                                    }
                                },
                                onRename = { rename = b },
                                onDelete = { delete = b },
                            )
                        }
                    }
                }
            }
        }
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).windowInsetsPadding(WindowInsets.navigationBars)) { SpiceSnackbar(it) }
    }

    if (create) {
        TextInputDialog(
            title = "New bundle", confirmLabel = "Create",
            filter = { it.filterNot(Char::isDigit) },
            validate = { n -> if (n.isBlank()) "Give it a name" else if (repo.bundleNameTaken(n)) "That name is already used" else null },
            onDismiss = { create = false },
        ) { name -> create = false; scope.launch { repo.createBundle(name) } }
    }
    rename?.let { b ->
        TextInputDialog(
            title = "Rename bundle", initial = b.name, confirmLabel = "Rename",
            filter = { it.filterNot(Char::isDigit) },
            validate = { n -> if (n.isBlank()) "Give it a name" else if (repo.bundleNameTaken(n, b.id)) "That name is already used" else null },
            onDismiss = { rename = null },
        ) { name -> rename = null; scope.launch { repo.renameBundle(b.id, name) } }
    }
    delete?.let { b ->
        ConfirmDialog("Delete this bundle?", text = b.name, confirmLabel = "Delete", destructive = true, onDismiss = { delete = null }) {
            delete = null; scope.launch { repo.deleteBundle(b.id) }
        }
    }
}

@Composable
private fun BundleRow(
    b: Bundle,
    modifier: Modifier,
    handle: Modifier,
    onClick: () -> Unit,
    onCreateList: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit,
) {
    val c = Spice.colors
    var menu by remember { mutableStateOf(false) }
    Column(modifier.fillMaxWidth().background(c.row)) {
        Row(
            Modifier.fillMaxWidth().height(80.dp).clickable(onClick = onClick),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Spacer(Modifier.width(16.dp))
            LetterCircle(b.name, Brand.Bundles, handle)
            Spacer(Modifier.width(16.dp))
            Text(
                b.name, style = roboto(Spice.sp(16f), FontWeight.Normal, c.text0),
                maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
            )
            Box {
                IconButton(onClick = { menu = true }) { Icon(Icons.Default.MoreVert, "More", tint = c.text1) }
                DropdownMenu(menu, { menu = false }) {
                    DropdownMenuItem(text = { Text("Make a list from it") }, onClick = { menu = false; onCreateList() })
                    DropdownMenuItem(text = { Text("Rename") }, onClick = { menu = false; onRename() })
                    DropdownMenuItem(text = { Text("Delete") }, onClick = { menu = false; onDelete() })
                }
            }
            Spacer(Modifier.width(4.dp))
        }
        HorizontalDivider(thickness = 1.dp, color = c.divider, modifier = Modifier.padding(start = 70.dp))
    }
}
