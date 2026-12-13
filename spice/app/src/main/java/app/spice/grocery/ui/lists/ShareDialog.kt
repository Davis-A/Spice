package app.spice.grocery.ui.lists

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.spice.grocery.SpiceApp
import app.spice.grocery.data.ShoppingList
import app.spice.grocery.sync.ListSharing
import app.spice.grocery.sync.ShareLevel
import app.spice.grocery.sync.Sharing
import app.spice.grocery.ui.theme.Brand
import app.spice.grocery.ui.theme.Spice
import app.spice.grocery.ui.theme.roboto
import kotlinx.coroutines.launch

/** Share one of your lists with other people on your server: Off / View / Edit for each person. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ShareDialog(app: SpiceApp, list: ShoppingList, onDismiss: () -> Unit) {
    val c = Spice.colors
    val scope = rememberCoroutineScope()
    var sharing by remember { mutableStateOf<Sharing?>(null) }
    var state by remember { mutableStateOf<ListSharing?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(list.id) {
        try {
            val s = app.sync.sharing()
            if (s == null) {
                error = "Sign in to sync (Settings → Sync) to share lists with other people."
            } else {
                sharing = s
                state = s.load(list)
            }
        } catch (e: Exception) {
            error = "Couldn't reach the server: ${e.message ?: e.javaClass.simpleName}"
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Share ${list.name}") },
        text = {
            val st = state
            Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                when {
                    st == null && error == null -> Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(12.dp))
                        Text("Checking the server…")
                    }
                    st != null && st.people.isEmpty() -> Text(
                        "No one else is on your server yet. Invite someone first, then share with them here.",
                    )
                    st != null -> {
                        Text(
                            "View: they see the list and its changes. Edit: they can also add, tick off and remove items.",
                            style = roboto(Spice.sp(13f), FontWeight.Normal, c.text2),
                        )
                        st.people.forEach { p ->
                            val level = st.levels[p.id] ?: ShareLevel.NONE
                            Column(Modifier.fillMaxWidth().padding(top = 16.dp)) {
                                Text(p.name, style = roboto(Spice.sp(16f), FontWeight.Medium, c.text0))
                                Spacer(Modifier.size(6.dp))
                                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                                    ShareLevel.entries.forEachIndexed { i, l ->
                                        SegmentedButton(
                                            selected = level == l,
                                            enabled = busy == null,
                                            onClick = {
                                                if (level == l) return@SegmentedButton
                                                busy = p.id
                                                error = null
                                                scope.launch {
                                                    try {
                                                        sharing?.set(list, p, l)
                                                        state = st.copy(levels = st.levels + (p.id to l))
                                                        app.sync.request(0)
                                                    } catch (e: Exception) {
                                                        error = "Couldn't change sharing: ${e.message ?: e.javaClass.simpleName}"
                                                    }
                                                    busy = null
                                                }
                                            },
                                            shape = SegmentedButtonDefaults.itemShape(i, ShareLevel.entries.size),
                                        ) { Text(l.short) }
                                    }
                                }
                            }
                        }
                    }
                }
                error?.let { Text(it, color = Brand.Delete, modifier = Modifier.padding(top = 12.dp)) }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Done") } },
    )
}

private val ShareLevel.short: String
    get() = when (this) {
        ShareLevel.NONE -> "Off"
        ShareLevel.VIEW -> "View"
        ShareLevel.EDIT -> "Edit"
    }
