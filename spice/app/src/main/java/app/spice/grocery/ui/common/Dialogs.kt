package app.spice.grocery.ui.common

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import app.spice.grocery.ui.theme.Brand

@Composable
fun TextInputDialog(
    title: String,
    initial: String = "",
    hint: String = "Name",
    confirmLabel: String = "OK",
    singleLine: Boolean = true,
    filter: (String) -> String = { it },
    validate: suspend (String) -> String? = { if (it.isBlank()) "Give it a name" else null },
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var value by remember { mutableStateOf(TextFieldValue(initial, TextRange(initial.length))) }
    var error by remember { mutableStateOf<String?>(null) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(value.text) { error = validate(value.text) }
    LaunchedEffect(Unit) { focus.requestFocus() }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            OutlinedTextField(
                value = value,
                onValueChange = { value = it.copy(text = filter(it.text)) },
                placeholder = { Text(hint) },
                singleLine = singleLine,
                minLines = if (singleLine) 1 else 3,
                isError = error != null && value.text.isNotEmpty(),
                supportingText = { error?.let { Text(it, color = Brand.Delete) } },
                keyboardOptions = KeyboardOptions(capitalization = if (singleLine) KeyboardCapitalization.Words else KeyboardCapitalization.Sentences),
                modifier = Modifier.fillMaxWidth().focusRequester(focus),
            )
        },
        confirmButton = {
            TextButton(onClick = { onConfirm(value.text) }, enabled = error == null) { Text(confirmLabel) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
fun <T> SingleChoiceDialog(
    title: String,
    options: List<T>,
    selected: T?,
    label: (T) -> String,
    onDismiss: () -> Unit,
    extraButton: (@Composable () -> Unit)? = null,
    onSelect: (T) -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                options.forEach { o ->
                    Row(
                        Modifier.fillMaxWidth().clickable { onSelect(o) }.padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(selected = o == selected, onClick = { onSelect(o) })
                        Spacer(Modifier.width(8.dp))
                        Text(label(o))
                    }
                }
            }
        },
        confirmButton = { extraButton?.invoke() },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
fun ConfirmDialog(
    title: String,
    text: String? = null,
    confirmLabel: String,
    destructive: Boolean = false,
    neutralLabel: String? = null,
    onNeutral: () -> Unit = {},
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = text?.let { { Text(it) } },
        confirmButton = {
            Row {
                if (neutralLabel != null) TextButton(onClick = onNeutral) { Text(neutralLabel) }
                TextButton(onClick = onConfirm) {
                    Text(confirmLabel, color = if (destructive) Brand.Delete else Color.Unspecified)
                }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** Multi-choice dialog used for bundles. */
@Composable
fun MultiChoiceDialog(
    title: String,
    options: List<String>,
    checked: List<Boolean>,
    onToggle: (Int) -> Unit,
    onDismiss: () -> Unit,
    buttons: @Composable () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(Modifier.heightIn(max = 380.dp).verticalScroll(rememberScrollState())) {
                options.forEachIndexed { i, o ->
                    Row(
                        Modifier.fillMaxWidth().clickable { onToggle(i) }.padding(vertical = 2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(checked = checked[i], onCheckedChange = { onToggle(i) })
                        Spacer(Modifier.width(8.dp))
                        Text(o)
                    }
                }
                Spacer(Modifier.height(4.dp))
            }
        },
        confirmButton = { Column(horizontalAlignment = Alignment.End) { buttons() } },
    )
}

/** "Sort by". */
@Composable
fun SortDialog(
    current: app.spice.grocery.data.SortMethod,
    options: List<app.spice.grocery.data.SortMethod> = app.spice.grocery.data.SortMethod.entries,
    onDismiss: () -> Unit,
    onSelect: (app.spice.grocery.data.SortMethod) -> Unit,
) = SingleChoiceDialog("Sort by", options, current, { it.label }, onDismiss, onSelect = onSelect)
