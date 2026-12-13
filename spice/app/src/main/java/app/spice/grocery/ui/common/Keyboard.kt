package app.spice.grocery.ui.common

import androidx.compose.runtime.withFrameNanos
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * Hides the keyboard a couple of frames after an add box has been cleared.
 *
 * The keyboard holds the word being typed as "composing" text. If the box is cleared and loses focus in the same
 * frame (e.g. tapping a suggestion while "Chocolate" is still underlined), the keyboard never hears about the
 * clear: it keeps the word and puts it back on the next keystroke ("Chocolatem"). Waiting lets the text field
 * send the empty value first, which resets the keyboard.
 */
fun CoroutineScope.hideKeyboardAfterClear(hide: () -> Unit) {
    launch {
        repeat(2) { withFrameNanos { } }
        hide()
    }
}
