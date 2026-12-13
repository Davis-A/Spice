package app.spice.grocery.ui.lists

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import app.spice.grocery.data.ListRef
import app.spice.grocery.data.ShoppingList
import app.spice.grocery.ui.theme.Brand
import app.spice.grocery.ui.theme.Spice

/** New or edit combined list: a name, and which lists (yours and shared with you) it shows. */
@Composable
fun CombinedListDialog(
    title: String,
    lists: List<ShoppingList>,
    initialName: String = "",
    initial: Set<ListRef> = emptySet(),
    confirmLabel: String,
    nameTaken: suspend (String) -> Boolean,
    onDismiss: () -> Unit,
    onConfirm: (String, List<ListRef>) -> Unit,
) {
    var name by remember { mutableStateOf(initialName) }
    var chosen by remember { mutableStateOf(initial.filter { r -> lists.any { ListRef.of(it) == r } }.toSet()) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(name) {
        error = if (name.isBlank()) "Give it a name" else if (nameTaken(name)) "That name is already used" else null
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column {
                OutlinedTextField(
                    value = name, onValueChange = { name = it },
                    placeholder = { Text("Name") }, singleLine = true,
                    isError = error != null && name.isNotEmpty(),
                    supportingText = { error?.takeIf { name.isNotEmpty() }?.let { Text(it, color = Brand.Delete) } },
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                    modifier = Modifier.fillMaxWidth(),
                )
                Column(Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState())) {
                    lists.forEach { l ->
                        val r = ListRef.of(l)
                        fun toggle() { chosen = if (r in chosen) chosen - r else chosen + r }
                        Row(
                            Modifier.fillMaxWidth().clickable { toggle() }.padding(vertical = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Checkbox(checked = r in chosen, onCheckedChange = { toggle() })
                            Spacer(Modifier.width(8.dp))
                            Column {
                                Text(l.name)
                                l.ownerName?.let { Text("$it's", color = Spice.colors.text3) }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                // Kept in the order of the Lists screen.
                onClick = { onConfirm(name, lists.map { ListRef.of(it) }.filter { it in chosen }) },
                enabled = error == null && chosen.isNotEmpty(),
            ) { Text(confirmLabel) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
