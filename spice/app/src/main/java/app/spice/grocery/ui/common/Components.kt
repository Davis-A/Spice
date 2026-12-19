package app.spice.grocery.ui.common

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.spice.grocery.ui.theme.Brand
import app.spice.grocery.ui.theme.Spice
import app.spice.grocery.ui.theme.roboto
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** The rounded-square tile used for item and category icons. */
val TileShape = androidx.compose.foundation.shape.RoundedCornerShape(percent = 30)

/** Coloured tile with the item's first letter. Selected → grey tile with ✓. */
@Composable
fun LetterCircle(
    name: String,
    color: Color,
    modifier: Modifier = Modifier,
    size: Dp = 40.dp,
    selected: Boolean = false,
    fontSize: Float = 26f,
) {
    Box(
        modifier.size(size).clip(TileShape).background(if (selected) Color(0xFF4F4F4F) else color),
        contentAlignment = Alignment.Center,
    ) {
        if (selected) {
            Icon(Icons.Default.Check, null, tint = Color.White, modifier = Modifier.size(size * 0.55f))
        } else {
            Text(
                name.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "?",
                style = roboto((fontSize * 0.78f).sp, FontWeight.Medium, Color.White),
            )
        }
    }
}

@Composable
fun SectionHeader(title: String, modifier: Modifier = Modifier) {
    val c = Spice.colors
    Box(
        modifier.fillMaxWidth().background(c.listBg).height(36.dp).padding(start = 16.dp, top = 8.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(title, style = roboto(Spice.sp(13f), FontWeight.SemiBold, c.text2))
    }
}

/** One side of a swipe: what is revealed and what happens. */
data class SwipeAction(val color: Color, val icon: ImageVector, val flipIcon: Boolean = false)

enum class SwipeDir { LEFT, RIGHT }

@Stable
class SwipeRowState(internal val scope: CoroutineScope) {
    internal val offset = Animatable(0f)
    internal var width by mutableIntStateOf(0)
    internal var collapse by mutableFloatStateOf(1f)
    internal var committing by mutableStateOf(false)
    internal var onCommit: (SwipeDir) -> Unit = {}

    /** Run the full commit animation programmatically (tap on the ✓ badge). */
    fun commit(dir: SwipeDir) {
        if (committing) return
        scope.launch { animateCommit(dir) }
    }

    internal suspend fun animateCommit(dir: SwipeDir) {
        committing = true
        val target = if (dir == SwipeDir.RIGHT) width.toFloat() else -width.toFloat()
        offset.animateTo(target, tween(200, easing = LinearOutSlowInEasing))
        val c = Animatable(1f)
        c.animateTo(0f, tween(200, easing = FastOutLinearInEasing)) { collapse = value }
        kotlinx.coroutines.delay(25)
        onCommit(dir)
    }
}

@Composable
fun rememberSwipeRowState(key: Any): SwipeRowState {
    val scope = rememberCoroutineScope()
    return remember(key) { SwipeRowState(scope) }
}

/**
 * Swipeable row: commit at ¼ width or a fling; card slides off (200ms), then the row collapses (200ms),
 * then [onSwiped] fires. Cancelled drags snap back in 100ms.
 */
@Composable
fun SwipeRow(
    state: SwipeRowState,
    left: SwipeAction?,
    right: SwipeAction?,
    onSwiped: (SwipeDir) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    content: @Composable () -> Unit,
) {
    state.onCommit = onSwiped
    val density = LocalDensity.current
    val haptics = LocalHapticFeedback.current
    val minFling = with(density) { 400.dp.toPx() }
    Box(
        modifier
            .layout { measurable, constraints ->
                val p = measurable.measure(constraints)
                val h = (p.height * state.collapse).roundToInt()
                layout(p.width, h) { p.place(0, 0) }
            }
            .clipToBounds()
            .onSizeChanged { state.width = it.width }
            .pointerInput(enabled, left, right) {
                if (!enabled) return@pointerInput
                val tracker = VelocityTracker()
                var crossed = false
                detectHorizontalDragGestures(
                    onDragStart = { tracker.resetTracking(); crossed = false },
                    onDragEnd = {
                        val v = tracker.calculateVelocity().x
                        val x = state.offset.value
                        val dir = if (x > 0) SwipeDir.RIGHT else SwipeDir.LEFT
                        val fling = abs(v) > minFling && (v > 0) == (x > 0)
                        val commit = abs(x) >= state.width / 4f || fling
                        state.scope.launch {
                            if (commit && x != 0f) state.animateCommit(dir)
                            else state.offset.animateTo(0f, tween(100))
                        }
                    },
                    onDragCancel = { state.scope.launch { state.offset.animateTo(0f, tween(100)) } },
                ) { change, dx ->
                    if (state.committing) return@detectHorizontalDragGestures
                    tracker.addPosition(change.uptimeMillis, change.position)
                    var nx = state.offset.value + dx
                    if (nx > 0 && right == null) nx = 0f
                    if (nx < 0 && left == null) nx = 0f
                    val nowCrossed = abs(nx) >= state.width / 4f
                    if (nowCrossed && !crossed) haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                    crossed = nowCrossed
                    state.scope.launch { state.offset.snapTo(nx) }
                    change.consume()
                }
            },
    ) {
        val x = state.offset.value
        val action = if (x > 0) right else if (x < 0) left else null
        if (action != null) {
            Box(Modifier.matchParentSize().background(action.color)) {
                Icon(
                    action.icon, null, tint = Color.White,
                    modifier = Modifier
                        .align(if (x > 0) Alignment.CenterStart else Alignment.CenterEnd)
                        .padding(horizontal = 20.dp)
                        .size(24.dp)
                        .graphicsLayer { scaleX = if (action.flipIcon) -1f else 1f },
                )
            }
        }
        Box(Modifier.graphicsLayer { translationX = state.offset.value }) { content() }
    }
}

/** 66dp item row. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ItemRowContent(
    title: String,
    extra: String?,
    subtitle: String,
    color: Color,
    selected: Boolean,
    onClick: () -> Unit,
    onLongClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    circleModifier: Modifier = Modifier,
    /**
     * Optional replacement for the click handling: given the row's tap action and press interactions, returns a
     * gesture modifier that handles taps itself (e.g. a hold-to-drag handle, see [HoldToDrag]).
     */
    rowGesture: ((onTap: () -> Unit, interactions: MutableInteractionSource) -> Modifier)? = null,
    trailing: (@Composable () -> Unit)? = null,
    /** The item's id, so Item Edit can fly its icon back to this row even after the row has moved. */
    originKey: String? = null,
) {
    val c = Spice.colors
    // Where the circle is on screen, so Item Edit can fly its icon out of it.
    var circleRect by remember { mutableStateOf<androidx.compose.ui.geometry.Rect?>(null) }
    if (originKey != null) {
        androidx.compose.runtime.DisposableEffect(originKey) {
            onDispose {
                val live = app.spice.grocery.ui.edit.EditOrigin.live
                if (live[originKey] == circleRect) live.remove(originKey)
            }
        }
    }
    val interactions = remember { MutableInteractionSource() }
    Column(modifier.fillMaxWidth().background(c.row)) {
        Row(
            Modifier
                .fillMaxWidth()
                .height(66.dp)
                .then(
                    if (rowGesture != null) {
                        Modifier
                            .indication(interactions, ripple())
                            .then(rowGesture({ app.spice.grocery.ui.edit.EditOrigin.rectInWindow = circleRect; onClick() }, interactions))
                    } else {
                        Modifier.combinedClickable(
                            interactionSource = interactions,
                            indication = ripple(),
                            onClick = { app.spice.grocery.ui.edit.EditOrigin.rectInWindow = circleRect; onClick() },
                            onLongClick = onLongClick,
                        )
                    },
                ),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Spacer(Modifier.width(16.dp))
            LetterCircle(
                title, color,
                circleModifier.onGloballyPositioned {
                    val r = it.boundsInWindow()
                    circleRect = r
                    if (originKey != null) {
                        val live = app.spice.grocery.ui.edit.EditOrigin.live
                        if (live[originKey] != r) live[originKey] = r
                    }
                },
                selected = selected,
            )
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.Bottom) {
                    Text(
                        title, style = roboto(Spice.sp(15f), FontWeight.Normal, c.text0),
                        maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false),
                    )
                    if (!extra.isNullOrEmpty()) {
                        Text(" ($extra)", style = roboto(Spice.sp(12f), FontWeight.Normal, c.text3), maxLines = 1)
                    }
                }
                if (subtitle.isNotEmpty()) {
                    Text(
                        subtitle, style = roboto(Spice.sp(12f), FontWeight.Normal, c.text2),
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (trailing != null) trailing() else Spacer(Modifier.width(16.dp))
        }
        HorizontalDivider(thickness = 1.dp, color = c.divider.copy(alpha = 0.6f))
    }
}

/** "<amt> <unit> - <notes>", with any web address in the notes shown as just its site. */
fun itemSubtitle(amountText: String, notes: String): String {
    val n = Links.shorten(notes)
    return when {
        amountText.isNotEmpty() && n.isNotEmpty() -> "$amountText - $n"
        amountText.isNotEmpty() -> amountText
        else -> n
    }
}

/**
 * On a row whose notes have a web address: a link icon that opens the first address in the browser, instead of
 * opening the item. Sits left of the tick (or padlock): 40dp wide, so the icons are 48dp apart and the boundary
 * between the two tap areas is nearer the link than the tick.
 */
@Composable
fun LinkBadge(url: String) {
    val uriHandler = LocalUriHandler.current
    Box(
        // Not the row's tap: this opens the address. (runCatching: with no browser installed, openUri throws.)
        Modifier.width(40.dp).height(66.dp).combinedClickable { runCatching { uriHandler.openUri(url) } },
        contentAlignment = Alignment.Center,
    ) {
        Icon(Icons.Default.Link, "Open link", tint = Brand.FabAdd, modifier = Modifier.size(22.dp))
    }
}

/** Teal ✓ badge on Buy rows. */
@Composable
fun CheckBadge(onClick: () -> Unit) {
    Box(
        Modifier
            .width(56.dp)
            .height(66.dp)
            .combinedClickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(17.dp).clip(CircleShape).background(app.spice.grocery.ui.theme.Brand.CheckBadge), contentAlignment = Alignment.Center) {
            Icon(Icons.Default.Check, null, tint = Color.White, modifier = Modifier.size(12.dp))
        }
    }
}

/**
 * In place of the tick on an item from a list shared with you read-only: a quiet padlock, not a button. Shown on
 * every tab, whether or not the tick is.
 */
@Composable
fun PadlockBadge() {
    Box(Modifier.width(56.dp).height(66.dp), contentAlignment = Alignment.Center) {
        Icon(
            Icons.Outlined.Lock, "Read only",
            tint = Spice.colors.text3.copy(alpha = 0.55f), modifier = Modifier.size(16.dp),
        )
    }
}

/** Full-bleed coloured empty state. */
@Composable
fun EmptyState(color: Color, icon: ImageVector, title: String, body: String, modifier: Modifier = Modifier) {
    val c = Spice.colors
    Box(modifier.fillMaxSize().background(c.emptyOverride ?: color), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(horizontal = 55.dp)) {
            Box(
                Modifier.size(96.dp).clip(TileShape).background(Color.White.copy(alpha = 0.16f)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(icon, null, tint = Color.White, modifier = Modifier.size(48.dp))
            }
            Spacer(Modifier.height(20.dp))
            Text(title, style = roboto(Spice.sp(20f), FontWeight.SemiBold, Color.White))
            Spacer(Modifier.height(8.dp))
            Text(
                body, style = roboto(Spice.sp(15f), FontWeight.Normal, Color.White.copy(alpha = 0.85f)),
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
        }
    }
}
