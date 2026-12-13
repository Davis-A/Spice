package app.spice.grocery.ui.common

import android.content.Intent
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import app.spice.grocery.data.SortMethod
import app.spice.grocery.ui.common.Row
import app.spice.grocery.ui.main.voiceToText

/** Where a dragged row landed: neighbour keys and, in Category sort, the category it now sits under. */
data class DropTarget(val before: String?, val after: String?, val newCategoryId: String?)

/**
 * Compute the drop target for the row [key] in [rows] after a drag.
 * Only neighbours inside the same section count; dropping under another category's header changes category.
 */
fun <T> dropTarget(rows: List<Row<T>>, key: String, currentCategoryId: String, sort: SortMethod, sortKeyOf: (Row.Entry<T>) -> String): DropTarget {
    val idx = rows.indexOfFirst { it.key == key }
    val prev = rows.getOrNull(idx - 1) as? Row.Entry<T>
    val next = rows.getOrNull(idx + 1) as? Row.Entry<T>
    val before = prev?.let(sortKeyOf)
    val after = next?.let(sortKeyOf)
    val header = rows.take(idx.coerceAtLeast(0)).lastOrNull { it is Row.Header } as? Row.Header
    val newCat = header?.categoryId?.takeIf { sort == SortMethod.CATEGORY && it != currentCategoryId }
    // Keys must be strictly ordered for FractionalIndex.between; drop a neighbour that breaks that.
    val b = before?.takeIf { after == null || it < after }
    val a = after?.takeIf { b == null || it > b }
    return DropTarget(b, a, newCat)
}

/** System speech recogniser, preferring on-device. Returns null when unavailable. */
@Composable
fun rememberVoiceInput(onText: (String) -> Unit): (() -> Unit)? {
    val context = LocalContext.current
    val available = remember { SpeechRecognizer.isRecognitionAvailable(context) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        res.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()?.let { onText(voiceToText(it)) }
    }
    if (!available) return null
    return {
        launcher.launch(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        })
    }
}
