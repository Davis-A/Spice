package app.spice.grocery.ui.main

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.spice.grocery.ui.common.SwipeAction
import app.spice.grocery.ui.common.SwipeRow
import app.spice.grocery.ui.common.relativeTime
import app.spice.grocery.ui.common.rememberSwipeRowState
import app.spice.grocery.ui.theme.Brand
import app.spice.grocery.ui.theme.Spice
import app.spice.grocery.ui.theme.roboto

data class PendingBarcode(val code: String, val format: String)

/**
 * The add box and its dropdown: a white 44dp card over the toolbar, a dimming overlay and the
 * suggestion list.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun AddBox(
    visible: Boolean,
    text: TextFieldValue,
    onText: (TextFieldValue) -> Unit,
    suggestions: List<Suggestion>,
    pendingBarcode: PendingBarcode?,
    onClearBarcode: () -> Unit,
    showLastBought: Boolean,
    onClose: () -> Unit,
    onSubmit: () -> Unit,
    onPick: (Suggestion, keepOpen: Boolean) -> Unit,
    onLongPress: (Suggestion.Catalog) -> Unit,
    onScan: (() -> Unit)?,
    onVoice: (() -> Unit)?,
    hint: String = "Add an item",
) {
    val c = Spice.colors
    AnimatedVisibility(visible, enter = fadeIn(tween(500)), exit = fadeOut(tween(300))) {
        Box(
            Modifier
                .fillMaxSize()
                .background(Color(0xBB000000))
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = onClose),
        )
    }
    AnimatedVisibility(
        visible,
        enter = fadeIn(tween(200)) + slideInVertically(tween(250)) { -it / 3 },
        exit = fadeOut(tween(150)),
    ) {
        val focus = remember { FocusRequester() }
        LaunchedEffect(Unit) { focus.requestFocus() }
        Column(
            Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.statusBars)
                .imePadding()
                .padding(horizontal = 6.dp),
        ) {
            Spacer(Modifier.height(6.dp))
            Surface(shape = RoundedCornerShape(4.dp), color = c.row, shadowElevation = 4.dp) {
                Column {
                    if (pendingBarcode != null) {
                        Row(
                            Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, top = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Row(
                                Modifier.clip(RoundedCornerShape(16.dp)).background(Brand.Teal.copy(alpha = 0.15f))
                                    .padding(start = 10.dp, end = 2.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(Icons.Default.QrCodeScanner, null, tint = Brand.Teal, modifier = Modifier.size(16.dp))
                                Text(
                                    " Barcode ${pendingBarcode.code}", style = roboto(13.sp, FontWeight.Normal, Brand.Teal),
                                )
                                IconButton(onClick = onClearBarcode, modifier = Modifier.size(28.dp)) {
                                    Icon(Icons.Default.Close, "Cancel linking", tint = Brand.Teal, modifier = Modifier.size(16.dp))
                                }
                            }
                        }
                    }
                    Row(Modifier.fillMaxWidth().height(44.dp), verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = onClose) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, "Close", tint = if (c.dark) c.text1 else Color(0xFF525A5A))
                        }
                        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                            if (text.text.isEmpty()) {
                                Text(
                                    if (pendingBarcode != null) "What is this?" else hint,
                                    style = roboto(Spice.sp(16f), FontWeight.Normal, c.hint).copy(fontStyle = FontStyle.Italic),
                                )
                            }
                            BasicTextField(
                                value = text,
                                onValueChange = onText,
                                singleLine = true,
                                textStyle = roboto(Spice.sp(16f), FontWeight.Normal, c.text0),
                                cursorBrush = SolidColor(Brand.Teal),
                                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
                                keyboardActions = KeyboardActions(onDone = { onSubmit() }),
                                modifier = Modifier.fillMaxWidth().focusRequester(focus),
                            )
                        }
                        if (onScan != null) {
                            IconButton(onClick = onScan, modifier = Modifier.size(42.dp)) {
                                Icon(Icons.Default.QrCodeScanner, "Scan barcode", tint = c.text2, modifier = Modifier.size(21.dp))
                            }
                        }
                        if (onVoice != null) {
                            IconButton(onClick = onVoice, modifier = Modifier.size(42.dp)) {
                                Icon(Icons.Default.Mic, "Voice input", tint = c.text2, modifier = Modifier.size(21.dp))
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(4.dp))
            if (suggestions.isNotEmpty()) {
                Surface(shape = RoundedCornerShape(2.dp), color = c.row, shadowElevation = 2.dp, modifier = Modifier.weight(1f, fill = false)) {
                    LazyColumn {
                        items(suggestions, key = { it.key() }) { s ->
                            SuggestionRow(s, showLastBought, onPick, onLongPress)
                        }
                    }
                }
            }
        }
    }
}

private fun Suggestion.key(): String = when (this) {
    is Suggestion.AddNew -> "new:$title"
    is Suggestion.Catalog -> "cat:${view.catalog.id}"
    is Suggestion.BundleSuggestion -> "bundle:${bundleId ?: "auto"}"
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SuggestionRow(
    s: Suggestion,
    showLastBought: Boolean,
    onPick: (Suggestion, Boolean) -> Unit,
    onLongPress: (Suggestion.Catalog) -> Unit,
) {
    val c = Spice.colors
    val color = when (s) {
        is Suggestion.Catalog -> Brand.category(s.view.category.colorIndex)
        is Suggestion.BundleSuggestion -> Brand.Bundles
        is Suggestion.AddNew -> Brand.category(0)
    }
    val title = when (s) {
        is Suggestion.AddNew -> "Add \"${s.title}\""
        else -> s.title
    }
    val sub = (s as? Suggestion.Catalog)?.view?.catalog?.lastBoughtAt?.takeIf { showLastBought }?.let { "Bought ${relativeTime(it)} ago" }
    val state = rememberSwipeRowState(s.key())
    val action = SwipeAction(color, Icons.Default.Add)
    SwipeRow(state, left = action, right = action, onSwiped = { onPick(s, true) }) {
        Column(Modifier.background(c.row)) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(45.dp)
                    .combinedClickable(
                        onClick = { onPick(s, false) },
                        onLongClick = (s as? Suggestion.Catalog)?.let { { onLongPress(it) } },
                    ),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Spacer(Modifier.width(16.dp))
                Box(Modifier.size(12.dp).clip(CircleShape).background(color))
                Spacer(Modifier.width(16.dp))
                Column(Modifier.weight(1f)) {
                    Text(title, style = roboto(Spice.sp(15f), FontWeight.Normal, c.text1), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (sub != null) Text(sub, style = roboto(Spice.sp(11f), FontWeight.Normal, c.dropdownSub), maxLines = 1)
                }
                IconButton(onClick = { onPick(s, true) }, modifier = Modifier.size(46.dp)) {
                    Icon(Icons.Default.Add, "Add", tint = c.text3, modifier = Modifier.size(20.dp))
                }
            }
            HorizontalDivider(thickness = 1.dp, color = c.divider.copy(alpha = 0.5f))
        }
    }
}
