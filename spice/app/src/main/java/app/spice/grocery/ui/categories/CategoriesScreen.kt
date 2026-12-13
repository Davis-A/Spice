package app.spice.grocery.ui.categories

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Sort
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Palette
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import app.spice.grocery.SpiceApp
import app.spice.grocery.data.Category
import app.spice.grocery.data.Seed
import app.spice.grocery.ui.common.ColoredTopBar
import app.spice.grocery.ui.common.ConfirmDialog
import app.spice.grocery.ui.common.SingleChoiceDialog
import app.spice.grocery.ui.common.SpiceSnackbar
import app.spice.grocery.ui.common.TextInputDialog
import app.spice.grocery.ui.lists.ConfigRow
import app.spice.grocery.ui.lists.RowMenuItem
import app.spice.grocery.ui.theme.Brand
import app.spice.grocery.ui.theme.Spice
import kotlinx.coroutines.launch
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

/** "Categories". Uncategorized has no ⋮ and can't be changed. */
@Composable
fun CategoriesRoute(nav: NavController, app: SpiceApp) {
    val repo = app.repo
    val scope = rememberCoroutineScope()
    val categories by repo.observeCategories().collectAsState(initial = emptyList())
    val snackbar = remember { SnackbarHostState() }

    var local by remember { mutableStateOf<List<Category>>(emptyList()) }
    LaunchedEffect(categories) { local = categories }

    var addName by remember { mutableStateOf<String?>(null) }   // step 1 open when "" ; step 2 when non-empty
    var addingStep1 by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf<Category?>(null) }
    var recolor by remember { mutableStateOf<Category?>(null) }
    var deleting by remember { mutableStateOf<Category?>(null) }
    var movingFrom by remember { mutableStateOf<Category?>(null) }

    fun toast(msg: String) = scope.launch {
        snackbar.currentSnackbarData?.dismiss()
        snackbar.showSnackbar(msg, duration = SnackbarDuration.Short)
    }

    val listState = rememberLazyListState()
    val reorder = rememberReorderableLazyListState(listState) { from, to ->
        local = local.toMutableList().apply { add(to.index, removeAt(from.index)) }
    }

    Box(Modifier.fillMaxSize().background(Spice.colors.listBg)) {
        Column(Modifier.fillMaxSize()) {
            ColoredTopBar("Categories", Brand.Teal, onBack = { nav.popBackStack() }) {
                IconButton(onClick = { addingStep1 = true }) { Icon(Icons.Default.Add, "Add category", tint = Color.White) }
            }
            LazyColumn(state = listState, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
                items(local, key = { it.id }) { cat ->
                    ReorderableItem(reorder, key = cat.id) { dragging ->
                        val locked = cat.id == Seed.UNCATEGORIZED_ID
                        ConfigRow(
                            name = cat.name,
                            color = Brand.category(cat.colorIndex),
                            modifier = if (dragging) Modifier.shadow(8.dp) else Modifier,
                            circleModifier = Modifier.draggableHandle(
                                onDragStopped = {
                                    val idx = local.indexOfFirst { it.id == cat.id }
                                    val before = local.getOrNull(idx - 1)?.sortKey
                                    val after = local.getOrNull(idx + 1)?.sortKey
                                    if (idx >= 0 && (before == null || after == null || before < after)) {
                                        scope.launch { repo.reorderCategory(cat.id, before, after) }
                                    }
                                },
                            ),
                            menu = if (locked) emptyList() else listOf(
                                RowMenuItem("Rename", Icons.Default.Edit) { renaming = cat },
                                RowMenuItem("Colour", Icons.Default.Palette) { recolor = cat },
                                RowMenuItem("Reorder", Icons.AutoMirrored.Filled.Sort) { toast("Hold and drag to rearrange") },
                                RowMenuItem("Delete", Icons.Default.Delete) { deleting = cat },
                            ),
                        )
                    }
                }
            }
        }
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).windowInsetsPadding(WindowInsets.navigationBars)) { SpiceSnackbar(it) }
    }

    if (addingStep1) {
        TextInputDialog(
            title = "New category", confirmLabel = "Next",
            validate = { n -> if (n.isBlank()) "Give it a name" else if (repo.categoryNameTaken(n)) "That name is already used" else null },
            onDismiss = { addingStep1 = false },
        ) { name -> addingStep1 = false; addName = name }
    }
    addName?.let { name ->
        ColorPickerDialog(initial = 0, confirmLabel = "Create", onDismiss = { addName = null }) { idx ->
            addName = null
            scope.launch { repo.addCategory(name, idx) }
        }
    }
    renaming?.let { cat ->
        TextInputDialog(
            title = "Rename category", initial = cat.name, confirmLabel = "Rename",
            validate = { n -> if (n.isBlank()) "Give it a name" else if (repo.categoryNameTaken(n, cat.id)) "That name is already used" else null },
            onDismiss = { renaming = null },
        ) { name -> renaming = null; scope.launch { repo.renameCategory(cat.id, name) } }
    }
    recolor?.let { cat ->
        ColorPickerDialog(initial = cat.colorIndex, confirmLabel = "OK", onDismiss = { recolor = null }) { idx ->
            recolor = null
            scope.launch { repo.recolorCategory(cat.id, idx) }
        }
    }
    deleting?.let { cat ->
        ConfirmDialog(
            title = "Delete category?",
            text = "Delete ${cat.name}? You can move its items to another category first, or leave them uncategorised.",
            confirmLabel = "Delete", destructive = true,
            neutralLabel = "Move items",
            onNeutral = { deleting = null; movingFrom = cat },
            onDismiss = { deleting = null },
        ) {
            deleting = null
            scope.launch { repo.deleteCategory(cat.id, null) }
        }
    }
    movingFrom?.let { cat ->
        SingleChoiceDialog(
            title = "Move items to", options = categories.filter { it.id != cat.id }
                .sortedWith(compareBy({ it.id != Seed.UNCATEGORIZED_ID }, { it.name.lowercase() })),
            selected = null, label = { it.name },
            onDismiss = { movingFrom = null },
        ) { target ->
            movingFrom = null
            scope.launch { repo.deleteCategory(cat.id, target.id) }
        }
    }
}

/** "Pick a colour": 4×5 grid of 45dp circles, white ✓ on the selected one. */
@Composable
fun ColorPickerDialog(initial: Int, confirmLabel: String, onDismiss: () -> Unit, onConfirm: (Int) -> Unit) {
    var selected by remember { mutableIntStateOf(initial) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Pick a colour") },
        text = {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Seed.palette.indices.chunked(4).forEach { row ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                        row.forEach { i ->
                            Box(
                                Modifier.size(45.dp).clip(CircleShape).background(Brand.category(i)).clickable { selected = i },
                                contentAlignment = Alignment.Center,
                            ) {
                                if (i == selected) Icon(Icons.Default.Check, null, tint = Color.White, modifier = Modifier.padding(8.dp))
                            }
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { onConfirm(selected) }) { Text(confirmLabel) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
