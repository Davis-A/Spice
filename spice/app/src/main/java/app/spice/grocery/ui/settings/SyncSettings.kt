package app.spice.grocery.ui.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.spice.grocery.SpiceApp
import app.spice.grocery.sync.Invite
import app.spice.grocery.sync.JoinResult
import app.spice.grocery.ui.common.ConfirmDialog
import app.spice.grocery.ui.common.relativeTime
import app.spice.grocery.ui.theme.Brand
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Settings → Sync (SYNC.md): sign in with an invite, see status, sync now, disconnect. */
@Composable
fun SyncSection(app: SpiceApp, onScanInvite: () -> Unit) {
    val status by app.sync.status.collectAsState()
    val config by app.settings.syncConfig.collectAsState(initial = null)
    val pending by app.sync.pendingInvite.collectAsState()
    val scope = rememberCoroutineScope()
    var signInDialog by remember { mutableStateOf(false) }
    var detailsDialog by remember { mutableStateOf(false) }
    var disconnectDialog by remember { mutableStateOf(false) }
    var addDeviceDialog by remember { mutableStateOf(false) }
    // (people, signOutOthers) for the QR code being shown.
    var qr by remember { mutableStateOf<Pair<Boolean, Boolean>?>(null) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(15_000); now = System.currentTimeMillis() } }

    Group("Sync")
    val c = config
    if (c == null) {
        Pref("Sign in to sync", "Off. Your lists stay on this phone.", divider = false) { signInDialog = true }
    } else {
        Pref("Server", listOfNotNull(c.url, status.username?.let { "Signed in as $it" }).joinToString("\n"), onClick = null)
        val summary = when {
            status.running -> "Syncing…"
            status.error != null -> "Couldn't sync: ${status.error}"
            status.lastSyncAt != null && now - status.lastSyncAt!! < 60_000 -> "Synced just now"
            status.lastSyncAt != null -> "Synced ${relativeTime(status.lastSyncAt!!, now)} ago. Tap to sync now."
            else -> "Tap to sync now"
        }
        Pref("Sync now", summary) { app.sync.request(0) }
        if (status.sharedBy.isNotEmpty()) {
            Pref("Shared with you", "Lists from ${status.sharedBy.joinToString(", ")}", onClick = null)
        }
        if (status.canInviteDevices) {
            Pref("Add a device", "Sign in a tablet or another phone as you, or move to a new phone, with a QR code.") {
                addDeviceDialog = true
            }
        }
        // Only admins (`spice-server admin`) see this; the server refuses everyone else anyway.
        if (status.canInvitePeople) {
            Pref("Invite people", "A QR code or link that lets people you know join this server.") { qr = true to false }
        }
        Pref("Disconnect", "Stop syncing. Your own lists stay on this phone.", divider = false) { disconnectDialog = true }
    }

    if (signInDialog) {
        AlertDialog(
            onDismissRequest = { signInDialog = false },
            title = { Text("Sign in to sync") },
            text = {
                Text(
                    "Spice syncs with a server run by someone you know. Ask them for an invite, then scan its QR code " +
                        "or type in the server address and code. Tapping an invite link also works.",
                )
            },
            confirmButton = {
                Row {
                    TextButton(onClick = { signInDialog = false; detailsDialog = true }) { Text("Enter details") }
                    TextButton(onClick = { signInDialog = false; onScanInvite() }) { Text("Scan QR code") }
                }
            },
            dismissButton = { TextButton(onClick = { signInDialog = false }) { Text("Cancel") } },
        )
    }
    if (detailsDialog) {
        DetailsDialog(
            onDismiss = { detailsDialog = false },
            useToken = { url, token -> app.sync.connect(url, token) },
            onInvite = { detailsDialog = false; app.sync.pendingInvite.value = it },
            onConnected = { detailsDialog = false },
        )
    }
    pending?.let { inv ->
        JoinDialog(
            invite = inv, replacing = c?.url,
            onDismiss = { app.sync.pendingInvite.value = null },
            join = { name -> app.sync.join(inv, name) },
        )
    }
    if (addDeviceDialog) {
        AddDeviceDialog(onDismiss = { addDeviceDialog = false }) { signOut -> addDeviceDialog = false; qr = false to signOut }
    }
    qr?.let { (people, signOut) -> InviteQrDialog(app, people, signOut) { qr = null } }
    if (disconnectDialog) {
        ConfirmDialog(
            title = "Disconnect from server?",
            text = "Your own lists and catalogue stay on this phone. Lists other people share with you are removed from it.",
            confirmLabel = "Disconnect", destructive = true,
            onDismiss = { disconnectDialog = false },
        ) {
            disconnectDialog = false
            scope.launch { app.sync.disconnect() }
        }
    }
}

private fun withScheme(url: String) = url.trim().trimEnd('/').let { if ("://" in it) it else "https://$it" }

/** Server + code by hand. A pasted invite link in either box works too; so does a raw token, for admins. */
@Composable
private fun DetailsDialog(
    onDismiss: () -> Unit,
    useToken: suspend (String, String) -> String?,
    onInvite: (Invite) -> Unit,
    onConnected: () -> Unit,
) {
    var url by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(url, code) {
        // Pasted a whole invite message? Take it straight to the join step.
        (Invite.parse(url) ?: Invite.parse(code))?.let(onInvite)
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Enter invite details") },
        text = {
            Column {
                OutlinedTextField(
                    value = url, onValueChange = { url = it; error = null }, singleLine = true,
                    label = { Text("Server address") }, placeholder = { Text("https://spice.example.net") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = code, onValueChange = { code = it; error = null }, singleLine = true,
                    label = { Text("Invite code") }, placeholder = { Text("XXXX-XXXX-XXXX-XXXX-XXXX") },
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
                    isError = error != null,
                    supportingText = { error?.let { Text(it, color = Brand.Delete) } },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = !busy && url.isNotBlank() && code.isNotBlank(),
                onClick = {
                    if (code.trim().startsWith("spice_")) {
                        busy = true
                        scope.launch {
                            error = useToken(url, code)
                            busy = false
                            if (error == null) onConnected()
                        }
                    } else {
                        onInvite(Invite(withScheme(url), code.trim()))
                    }
                },
            ) { Text(if (busy) "Connecting…" else "Next") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** The one confirmation every route ends at: scanned QR, tapped link or typed details. */
@Composable
private fun JoinDialog(invite: Invite, replacing: String?, onDismiss: () -> Unit, join: suspend (String?) -> JoinResult) {
    var needName by remember(invite) { mutableStateOf(invite.group) }
    var name by remember(invite) { mutableStateOf("") }
    var error by remember(invite) { mutableStateOf<String?>(null) }
    var busy by remember(invite) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text("Join ${invite.host}?") },
        text = {
            Column {
                Text("This phone will sync your lists with the Spice server at ${invite.server}.")
                if (replacing != null && replacing != invite.server) {
                    Text("It replaces your current server, $replacing.", modifier = Modifier.padding(top = 8.dp))
                }
                if (needName) {
                    OutlinedTextField(
                        value = name, onValueChange = { name = it; error = null }, singleLine = true,
                        label = { Text("Your name") }, supportingText = { Text("Shown to people you share lists with") },
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                        modifier = Modifier.fillMaxWidth().padding(top = 12.dp),
                    )
                }
                error?.let { Text(it, color = Brand.Delete, modifier = Modifier.padding(top = 8.dp)) }
            }
        },
        confirmButton = {
            TextButton(
                enabled = !busy && (!needName || name.isNotBlank()),
                onClick = {
                    busy = true
                    scope.launch {
                        when (val r = join(name.takeIf { needName })) {
                            is JoinResult.Joined -> {}
                            JoinResult.NameRequired -> needName = true
                            is JoinResult.Failed -> error = r.message
                        }
                        busy = false
                    }
                },
            ) { Text(if (busy) "Joining…" else "Join") }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !busy) { Text("Cancel") } },
    )
}
