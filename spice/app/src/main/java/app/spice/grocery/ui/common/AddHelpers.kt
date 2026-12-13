package app.spice.grocery.ui.common

import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import app.spice.grocery.data.CatalogView
import app.spice.grocery.data.nameKey
import app.spice.grocery.ui.main.Suggestion
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Catalogue-only suggestions for add boxes outside the main screen (bundle contents).
 * Same matching rule as the main add box, without bundle rows.
 */
fun catalogSuggestions(query: String, catalog: List<CatalogView>): List<Suggestion> {
    val q = query.trim()
    val out = ArrayList<Suggestion>()
    val words = q.lowercase().replace(Regex("\\d+"), " ").split(Regex("\\s+")).filter { it.isNotEmpty() }
    val useWords = words.filter { it.length > 2 }.ifEmpty { words }
    val exact = if (q.isEmpty()) null else catalog.firstOrNull { it.catalog.nameKey == nameKey(q) }
    if (q.isNotEmpty() && exact == null) out += Suggestion.AddNew(q)
    if (exact != null) out += Suggestion.Catalog(exact)
    catalog.asSequence()
        .filter { it !== exact }
        .filter { cv ->
            useWords.isEmpty() ||
                cv.catalog.nameKey.split(" ").any { w -> useWords.any { w.startsWith(it) } } ||
                (q.length >= 3 && cv.category.nameKey.split(" ").any { w -> useWords.any { w.startsWith(it) } })
        }
        .sortedWith(compareByDescending<CatalogView> { it.catalog.timesUsed }.thenBy { it.catalog.nameKey })
        .forEach { out += Suggestion.Catalog(it) }
    return out
}

/** 2s snackbar; [onUndo] non-null shows UNDO. */
suspend fun showSpiceSnackbar(host: SnackbarHostState, message: String, onUndo: (() -> Unit)? = null) {
    host.currentSnackbarData?.dismiss()
    val r = withTimeoutOrNull(2000) {
        host.showSnackbar(message, actionLabel = if (onUndo != null) "Undo" else null, duration = SnackbarDuration.Indefinite)
    }
    if (r == null) host.currentSnackbarData?.dismiss()
    if (r == SnackbarResult.ActionPerformed) onUndo?.invoke()
}
