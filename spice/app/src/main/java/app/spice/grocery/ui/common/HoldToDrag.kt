package app.spice.grocery.ui.common

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitLongPressOrCancellation
import androidx.compose.foundation.gestures.drag
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.positionChange
import sh.calvin.reorderable.DragGestureDetector

/**
 * One gesture for a list row (review 3): tap → [onTap]; hold → drag starts (the caller's onDragStopped decides
 * between "moved" and "held and released without moving", which starts multi-selection).
 * Handling the tap here avoids a separate clickable fighting the drag handle for the long press.
 */
class HoldToDrag(
    private val onTap: () -> Unit,
    private val interactions: MutableInteractionSource,
) : DragGestureDetector {
    override suspend fun PointerInputScope.detect(
        onDragStart: (Offset) -> Unit,
        onDragEnd: () -> Unit,
        onDragCancel: () -> Unit,
        onDrag: (change: PointerInputChange, dragAmount: Offset) -> Unit,
    ) = awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        val press = PressInteraction.Press(down.position)
        interactions.tryEmit(press)
        val long = awaitLongPressOrCancellation(down.id)
        if (long == null) {
            interactions.tryEmit(PressInteraction.Release(press))
            val last = currentEvent.changes.firstOrNull { it.id == down.id }
            val moved = last != null && (last.position - down.position).getDistance() > viewConfiguration.touchSlop
            if (last != null && !last.pressed && !last.isConsumed && !moved) {
                last.consume()
                onTap()
            }
            return@awaitEachGesture
        }
        interactions.tryEmit(PressInteraction.Release(press))
        onDragStart(long.position)
        val completed = drag(long.id) { change ->
            onDrag(change, change.positionChange())
            change.consume()
        }
        if (completed) onDragEnd() else onDragCancel()
    }
}
