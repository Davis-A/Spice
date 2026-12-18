package app.spice.grocery.ui.edit

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Backspace
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.navigation.NavController
import app.spice.grocery.SpiceApp
import app.spice.grocery.data.Barcode
import app.spice.grocery.data.Category
import app.spice.grocery.data.Seed
import app.spice.grocery.data.Units
import app.spice.grocery.ui.Routes
import app.spice.grocery.ui.common.LetterCircle
import app.spice.grocery.ui.common.Links
import app.spice.grocery.ui.common.SingleChoiceDialog
import app.spice.grocery.ui.common.TextInputDialog
import app.spice.grocery.ui.common.TileShape
import app.spice.grocery.ui.theme.Brand
import app.spice.grocery.ui.theme.Spice
import app.spice.grocery.ui.theme.roboto
import kotlin.math.hypot
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/** The editable fields shared by list items and bundle items. */
/**
 * Where the tapped row's letter circle is on screen, so Item Edit can fly its icon from there.
 * Callers set [rectInWindow] just before navigating; Item Edit reads and clears it once. Null → no fly-in.
 */
object EditOrigin {
    /** The tapped row's circle, where the icon flies in from. */
    var rectInWindow: androidx.compose.ui.geometry.Rect? = null
    fun take(): androidx.compose.ui.geometry.Rect? = rectInWindow.also { rectInWindow = null }

    /**
     * Where each on-screen row's circle is right now, by item id. The list stays laid out under Item Edit, so when
     * an edit moves the row (e.g. a new category sorts it elsewhere) the close animation can fly to where it is now
     * rather than where it was.
     */
    val live = androidx.compose.runtime.mutableStateMapOf<String, androidx.compose.ui.geometry.Rect>()
}

private data class EditFields(val name: String, val notes: String, val amount: Double?, val unit: String)

/**
 * Item Edit: coloured header with the name and category, a 62dp letter icon straddling header/body,
 * and AMOUNT AND UNIT / NOTES / BARCODES sections. Every edit saves immediately.
 */
@Composable
fun ItemEditRoute(nav: NavController, app: SpiceApp, isBundleItem: Boolean, id: String) {
    val repo = app.repo
    val scope = rememberCoroutineScope()
    val fieldsFlow = remember(id, isBundleItem) {
        if (isBundleItem) repo.observeBundleItem(id).map { b -> b?.takeIf { !it.deleted }?.let { EditFields(it.name, it.notes, it.amount, it.unit) } }
        else repo.observeItem(id).map { i -> i?.takeIf { !it.deleted }?.let { EditFields(it.name, it.notes, it.amount, it.unit) } }
    }
    val liveFields by fieldsFlow.collectAsState(initial = null)
    // Sticky: after "Delete item" the row disappears, but the exit animation still needs its name/colour.
    var lastFields by remember { mutableStateOf<EditFields?>(null) }
    if (liveFields != null && liveFields != lastFields) lastFields = liveFields
    val fields = lastFields
    val categories by repo.observeCategories().collectAsState(initial = emptyList())
    // An item on a list shared with you read-only: its name, quantity and notes are the owner's and stay as they
    // are. Its category and barcodes come from your own catalogue, so those can still change.
    val lists by remember { repo.observeLists() }.collectAsState(initial = emptyList())
    val itemListId by remember(id, isBundleItem) {
        if (isBundleItem) flowOf(null) else repo.observeItem(id).map { it?.listId }
    }.collectAsState(initial = null)
    val readOnly = !isBundleItem && lists.firstOrNull { it.id == itemListId }?.canWrite == false
    var categoryTick by remember { mutableIntStateOf(0) }

    fun update(transform: (EditFields) -> EditFields) {
        scope.launch {
            if (isBundleItem) repo.updateBundleItem(id) { b ->
                val n = transform(EditFields(b.name, b.notes, b.amount, b.unit))
                b.copy(name = n.name, notes = n.notes, amount = n.amount, unit = n.unit)
            } else repo.updateItem(id) { i ->
                val n = transform(EditFields(i.name, i.notes, i.amount, i.unit))
                i.copy(name = n.name, notes = n.notes, amount = n.amount, unit = n.unit)
            }
        }
    }

    // Enter transition: the icon flies from the row's circle to its slot (250ms accelerate) while the
    // list darkens to 50%, then the cards reveal circularly from the icon (175ms). Close reverses it.
    val origin = remember { EditOrigin.take() }
    val fly = remember { Animatable(if (origin != null) 0f else 1f) }
    val reveal = remember { Animatable(0f) }
    var closing by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var ready by remember { mutableStateOf(false) }
    var laidOut by remember { mutableStateOf(false) }
    LaunchedEffect(ready, laidOut) {
        if (ready && laidOut && !closing) {
            if (origin != null) fly.animateTo(1f, tween(250, easing = FastOutLinearInEasing))
            reveal.animateTo(1f, tween(if (origin != null) 175 else 320, easing = FastOutSlowInEasing))
        }
    }
    fun close() {
        if (closing) return
        closing = true
        scope.launch {
            reveal.animateTo(0f, tween(175, easing = FastOutSlowInEasing))
            // Flies back to the row's current circle, or fades out if the row is now off screen.
            if (origin != null) fly.animateTo(0f, tween(250, easing = LinearOutSlowInEasing))
            nav.popBackStack()
        }
    }
    BackHandler { close() }

    val f = fields ?: run {
        Box(Modifier.fillMaxSize())
        return
    }

    // Keep the last known category while re-resolving, so the header never flashes grey.
    var stickyCategory by remember { mutableStateOf<Category?>(null) }
    LaunchedEffect(f.name, categories, categoryTick) { stickyCategory = repo.categoryFor(f.name) }
    val category = stickyCategory
    if (category == null) { Box(Modifier.fillMaxSize()); return }
    SideEffect { ready = true }
    val catalogId by produceState<String?>(null, f.name, categoryTick) { value = repo.catalogFor(f.name)?.id }
    val barcodes by remember(catalogId) { catalogId?.let { repo.observeBarcodes(it) } ?: flowOf(emptyList()) }
        .collectAsState(initial = emptyList())

    val catColor = Brand.category(category?.colorIndex ?: 0)
    val header = Brand.scaleValue(catColor, 0.86f)
    val label = Brand.scaleValue(catColor, 0.86f)
    val c = Spice.colors

    var showNumpad by remember { mutableStateOf(false) }
    var showUnits by remember { mutableStateOf(false) }
    var showNotes by remember { mutableStateOf(false) }
    val uriHandler = LocalUriHandler.current
    var showCategory by remember { mutableStateOf(false) }

    var headerHeightPx by remember { mutableIntStateOf(0) }
    val density = LocalDensity.current

    var rootInWindow by remember { mutableStateOf(Offset.Zero) }
    BoxWithConstraints(Modifier.fillMaxSize().onGloballyPositioned { rootInWindow = it.positionInWindow() }) {
        val wPx = constraints.maxWidth.toFloat()
        val hPx = constraints.maxHeight.toFloat()
        val iconCenter = with(density) { Offset(wPx - (26.dp + 31.dp).toPx(), headerHeightPx.toFloat()) }
        val maxR = hypot(maxOf(iconCenter.x, wPx - iconCenter.x), maxOf(iconCenter.y, hPx - iconCenter.y)) * 1.05f
        val iconR = with(density) { 31.dp.toPx() }

        Box(
            Modifier
                .fillMaxSize()
                .drawWithContent {
                    val r = iconR + (maxR - iconR) * reveal.value
                    val p = Path().apply { addOval(androidx.compose.ui.geometry.Rect(iconCenter, r)) }
                    // Dim the list behind (50% black): follows the fly-in, or the reveal when there's no origin.
                    val dim = if (origin != null) fly.value else reveal.value
                    drawRect(Color.Black.copy(alpha = 0.5f * dim))
                    // Fully closed, the cards would still show through an icon-sized circle that the flying icon
                    // has left, so draw nothing then.
                    if (reveal.value > 0f) clipPath(p) { this@drawWithContent.drawContent() }
                },
        ) {
            Column(Modifier.fillMaxSize().background(c.listBg)) {
                // ---------------------------------------------------------------- header
                Column(
                    Modifier
                        .fillMaxWidth()
                        .background(Brand.toolbar(header, c))
                        .onSizeChanged { headerHeightPx = it.height; if (it.height > 0) laidOut = true },
                ) {
                    Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
                    Row(Modifier.fillMaxWidth().height(56.dp), verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { close() }) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back", tint = Color.White)
                        }
                        Spacer(Modifier.weight(1f))
                        var menu by remember { mutableStateOf(false) }
                        if (!readOnly) Box {
                            IconButton(onClick = { menu = true }) { Icon(Icons.Default.MoreVert, "More", tint = Color.White) }
                            DropdownMenu(menu, { menu = false }) {
                                DropdownMenuItem(text = { Text("Delete item") }, onClick = {
                                    menu = false
                                    // No confirmation.
                                    // The icon turns into a red trash disc, then the exit animation runs.
                                    deleting = true
                                    scope.launch {
                                        if (isBundleItem) repo.deleteBundleItem(id) else repo.deleteItem(id)
                                        delay(200)
                                        close()
                                    }
                                })
                            }
                        }
                    }
                    Column(Modifier.padding(start = 30.dp, end = 110.dp, bottom = 34.dp)) {
                        Text("Name", style = roboto(Spice.sp(14f), FontWeight.Bold, Color.White))
                        Spacer(Modifier.height(6.dp))
                        NameField(f.name, enabled = !readOnly) { newName -> if (newName.isNotBlank()) update { it.copy(name = newName.trim()) } }
                        Spacer(Modifier.height(14.dp))
                        Text(
                            category?.name ?: "",
                            style = roboto(Spice.sp(17f), FontWeight.Normal, Color.White),
                            modifier = Modifier.clip(RoundedCornerShape(4.dp)).clickable { showCategory = true }.padding(vertical = 4.dp),
                        )
                    }
                }
                // ---------------------------------------------------------------- body
                Column(
                    Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .verticalScroll(rememberScrollState())
                        .padding(start = 30.dp, end = 16.dp, top = 22.dp),
                ) {
                    SectionLabel("Quantity", label)
                    Row(verticalAlignment = Alignment.Bottom) {
                        Text(
                            Units.formatAmount(f.amount ?: 1.0),
                            style = roboto(Spice.sp(19f), FontWeight.Normal, c.text1),
                            modifier = Modifier.clip(RoundedCornerShape(4.dp)).clickable(enabled = !readOnly) { showNumpad = true }.padding(vertical = 8.dp, horizontal = 2.dp),
                        )
                        Spacer(Modifier.width(10.dp))
                        Text(
                            Units.word(f.unit),
                            style = roboto(Spice.sp(19f), FontWeight.Normal, c.text1),
                            modifier = Modifier.clip(RoundedCornerShape(4.dp)).clickable(enabled = !readOnly) { showUnits = true }.padding(vertical = 8.dp, horizontal = 2.dp),
                        )
                    }
                    Spacer(Modifier.height(18.dp))
                    SectionLabel("Notes", label)
                    // Web addresses in the notes open in the browser; a tap anywhere else edits the notes.
                    Text(
                        if (f.notes.isEmpty()) AnnotatedString(if (readOnly) "None" else "Add a note") else linkedNotes(f.notes, label, uriHandler),
                        style = if (f.notes.isEmpty()) roboto(Spice.sp(19f), FontWeight.Normal, c.text3)
                        else roboto(Spice.sp(16f), FontWeight.Normal, c.text1),
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(4.dp)).clickable(enabled = !readOnly) { showNotes = true }.padding(vertical = 8.dp),
                    )
                    Spacer(Modifier.height(18.dp))
                    SectionLabel("Barcodes", label)
                    BarcodeList(barcodes, onUnlink = { b -> scope.launch { repo.unlinkBarcode(b.id) } })
                    TextButton(onClick = { nav.navigate(Routes.scannerLink(f.name)) }) {
                        Icon(Icons.Default.QrCodeScanner, null, tint = label, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text("Scan to add", style = roboto(Spice.sp(15f), FontWeight.Medium, label))
                    }
                    Spacer(Modifier.height(24.dp))
                    Spacer(Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars))
                }
            }
        }
        // ---------------------------------------------------------------- icon straddling header/body
        // Drawn outside the reveal clip so it can fly in from the row.
        if (headerHeightPx > 0) {
            val slotSize = with(density) { 62.dp.toPx() }
            val slotLeft = wPx - with(density) { (26.dp + 62.dp).toPx() }
            val slotTop = headerHeightPx - slotSize / 2
            // Opening: from the tapped circle. Closing: to wherever the row is now (a deleted row: where it was).
            val target = when {
                !closing || deleting -> origin
                else -> EditOrigin.live[id]
            }
            val from = target?.translate(-rootInWindow.x, -rootInWindow.y)
            val fadeOut = closing && origin != null && from == null
            val t = fly.value
            val startScale = from?.let { it.width / slotSize } ?: 1f
            val dx = from?.let { (it.center.x - (slotLeft + slotSize / 2)) * (1 - t) } ?: 0f
            val dy = from?.let { (it.center.y - (slotTop + slotSize / 2)) * (1 - t) } ?: 0f
            val scale = startScale + (1f - startScale) * t
            Box(
                Modifier
                    .offset { androidx.compose.ui.unit.IntOffset(slotLeft.toInt(), slotTop.toInt()) }
                    .graphicsLayer {
                        translationX = dx; translationY = dy; scaleX = scale; scaleY = scale
                        if (fadeOut) alpha = t
                    }
                    .shadow((6 * t).dp, TileShape)
                    .clickable { close() },
            ) {
                if (deleting) {
                    Box(Modifier.size(62.dp).clip(TileShape).background(Brand.ItemEditDelete), contentAlignment = Alignment.Center) {
                        Icon(Icons.Default.Delete, "Deleted", tint = Color.White, modifier = Modifier.size(30.dp))
                    }
                } else {
                    LetterCircle(f.name, catColor, size = 62.dp, fontSize = 40f)
                }
            }
        }
    }

    // ---------------------------------------------------------------- dialogs
    if (showNumpad) {
        NumberPadDialog(
            initial = f.amount, unitLabel = Units.word(f.unit),
            onDismiss = { showNumpad = false },
        ) { v -> showNumpad = false; update { it.copy(amount = v) } }
    }
    if (showUnits) {
        SingleChoiceDialog(
            title = "Unit", options = Units.choices(f.unit), selected = Units.of(f.unit),
            label = { it.pickerLabel }, onDismiss = { showUnits = false },
        ) { u -> showUnits = false; update { it.copy(unit = u.code) } }
    }
    if (showNotes) {
        TextInputDialog(
            title = "Notes", initial = f.notes, hint = "Add a note", confirmLabel = "OK",
            singleLine = false, validate = { null },
            onDismiss = { showNotes = false },
        ) { n -> showNotes = false; update { it.copy(notes = n.trim()) } }
    }
    if (showCategory) {
        SingleChoiceDialog(
            title = "Category",
            // A to Z so a category is easy to find, with Uncategorised pinned to the top.
            options = categories.sortedWith(compareBy<Category>({ it.id != Seed.UNCATEGORIZED_ID }, { it.name.lowercase() })),
            selected = categories.firstOrNull { it.id == category?.id },
            label = { it.name }, onDismiss = { showCategory = false },
            extraButton = {
                TextButton(onClick = { showCategory = false; nav.navigate(Routes.CATEGORIES_OVER) }) {
                    Text("Edit categories", color = Brand.Teal)
                }
            },
        ) { cat ->
            showCategory = false
            scope.launch { repo.setCategoryForName(f.name, cat.id); categoryTick++ }
        }
    }
}

@Composable
private fun SectionLabel(text: String, color: Color) {
    Text(text, style = roboto(Spice.sp(14f), FontWeight.Bold, color))
    Spacer(Modifier.height(2.dp))
}

/** 25sp light white name field with a 1dp underline; saves 600ms after typing stops and on leaving. */
@Composable
private fun NameField(name: String, enabled: Boolean = true, onSave: (String) -> Unit) {
    var text by remember { mutableStateOf(name) }
    LaunchedEffect(name) { if (name != text.trim()) text = name }
    LaunchedEffect(text) {
        if (text.trim() == name || text.isBlank()) return@LaunchedEffect
        delay(600)
        onSave(text)
    }
    Column {
        BasicTextField(
            value = text,
            onValueChange = { text = it },
            singleLine = true,
            enabled = enabled,
            textStyle = roboto(Spice.sp(25f), FontWeight.Normal, Color.White),
            cursorBrush = SolidColor(Color.White),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
            modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(4.dp))
        Box(Modifier.fillMaxWidth().height(1.dp).background(Color.White))
    }
}

@Composable
private fun BarcodeList(barcodes: List<Barcode>, onUnlink: (Barcode) -> Unit) {
    val c = Spice.colors
    if (barcodes.isEmpty()) {
        Text("None", style = roboto(Spice.sp(19f), FontWeight.Normal, c.text3), modifier = Modifier.padding(vertical = 8.dp))
        return
    }
    barcodes.forEach { b ->
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            Text(b.code, style = roboto(Spice.sp(19f), FontWeight.Normal, c.text1), modifier = Modifier.weight(1f))
            IconButton(onClick = { onUnlink(b) }) {
                Icon(Icons.Default.Close, "Unlink barcode", tint = c.text3, modifier = Modifier.size(20.dp))
            }
        }
    }
}

/** Number pad: readout + unit label, 1–9 . 0 ⌫, CANCEL / OK, up to 4 decimals. */
@Composable
private fun NumberPadDialog(initial: Double?, unitLabel: String, onDismiss: () -> Unit, onOk: (Double?) -> Unit) {
    var entry by remember { mutableStateOf("") }
    val c = Spice.colors
    fun press(k: String) {
        entry = when (k) {
            "⌫" -> entry.dropLast(1)
            "." -> if ('.' in entry) entry else if (entry.isEmpty()) "0." else "$entry."
            else -> {
                val dot = entry.indexOf('.')
                if (dot >= 0 && entry.length - dot > 4) entry
                else if (entry == "0") k else if (entry.length >= 9) entry else entry + k
            }
        }
    }
    Dialog(onDismissRequest = onDismiss) {
        Surface(shape = RoundedCornerShape(16.dp), color = c.row) {
            Column(Modifier.width(320.dp)) {
                Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 12.dp, top = 18.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(unitLabel.uppercase(), style = roboto(14.sp, FontWeight.Bold, c.text1))
                        Text(
                            entry.ifEmpty { initial?.let { Units.formatAmount(it) } ?: "—" },
                            style = roboto(30.sp, FontWeight.Normal, if (entry.isEmpty()) c.text3 else c.text0),
                        )
                    }
                    IconButton(onClick = { press("⌫") }) {
                        Icon(Icons.AutoMirrored.Filled.Backspace, "Delete", tint = c.text2)
                    }
                }
                HorizontalDivider(color = c.divider)
                val keys = listOf(listOf("1", "2", "3"), listOf("4", "5", "6"), listOf("7", "8", "9"), listOf(".", "0", "⌫"))
                keys.forEach { row ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                        row.forEach { k ->
                            Box(
                                Modifier.weight(1f).height(64.dp).clickable { press(k) },
                                contentAlignment = Alignment.Center,
                            ) {
                                if (k == "⌫") Icon(Icons.AutoMirrored.Filled.Backspace, null, tint = c.text2)
                                else Text(k, style = roboto(34.sp, FontWeight.Normal, c.text0))
                            }
                        }
                    }
                }
                HorizontalDivider(color = c.divider)
                Row(Modifier.fillMaxWidth().padding(8.dp), horizontalArrangement = Arrangement.End) {
                    TextButton(onClick = onDismiss) { Text("Cancel") }
                    TextButton(onClick = {
                        val v = entry.trimEnd('.').toDoubleOrNull()
                        if (entry.isEmpty()) onDismiss() else onOk(v?.takeIf { it > 0 })
                    }) { Text("OK") }
                }
            }
        }
    }
}

/** [notes] with its web addresses as underlined links that open in the browser. */
private fun linkedNotes(notes: String, color: Color, uriHandler: UriHandler): AnnotatedString = buildAnnotatedString {
    append(notes)
    val style = TextLinkStyles(SpanStyle(color = color, textDecoration = TextDecoration.Underline))
    for (l in Links.find(notes)) {
        // Not the default handler: with no browser installed it throws, and that shouldn't crash the app.
        val link = LinkAnnotation.Url(l.url, style) { runCatching { uriHandler.openUri(l.url) } }
        addLink(link, l.range.first, l.range.last + 1)
    }
}
