package app.spice.grocery.ui.settings

import android.content.Intent
import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogWindowProvider
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.spice.grocery.SpiceApp
import app.spice.grocery.sync.MadeInvite
import app.spice.grocery.ui.theme.Brand
import app.spice.grocery.ui.theme.Spice
import app.spice.grocery.ui.theme.roboto
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** Settings → Sync → Add a device: choose whether it replaces this phone, then show the QR code. */
@Composable
fun AddDeviceDialog(onDismiss: () -> Unit, onCreate: (signOutOthers: Boolean) -> Unit) {
    var signOut by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add a device") },
        text = {
            Column {
                Text(
                    "Shows a QR code to scan in Spice on your other device (Settings → Sync → Sign in → Scan QR code). " +
                        "It signs that device in as you. It works once, within the next hour.",
                )
                Row(
                    Modifier.fillMaxWidth().padding(top = 12.dp).clip(RoundedCornerShape(8.dp)).clickable { signOut = !signOut },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(checked = signOut, onCheckedChange = { signOut = it })
                    Column(Modifier.padding(start = 4.dp)) {
                        Text("Sign out my other devices when it's used")
                        Text(
                            "For moving to a new phone. This phone and any others stop syncing once the new one signs in. " +
                                "Leave it off to add a tablet or second phone.",
                            style = roboto(Spice.sp(13f), FontWeight.Normal, Spice.colors.text2),
                        )
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { onCreate(signOut) }) { Text("Show QR code") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/**
 * Makes an invite and shows it as a QR code, with a share button for the link. [people] is the admin's invite
 * for new people; otherwise it's for another of your own devices.
 */
@Composable
fun InviteQrDialog(app: SpiceApp, people: Boolean, signOutOthers: Boolean, onDismiss: () -> Unit) {
    var made by remember { mutableStateOf<Pair<String, MadeInvite>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        try {
            made = app.sync.makeInvite(people, signOutOthers)
        } catch (e: Exception) {
            error = "Couldn't make the invite: ${e.message ?: e.javaClass.simpleName}"
        }
    }
    val context = LocalContext.current
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (people) "Invite people" else "Add a device") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
                val m = made
                when {
                    error != null -> Text(error!!, color = Brand.Delete)
                    m == null -> Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(12.dp))
                        Text("Asking the server…")
                    }
                    else -> {
                        val (link, inv) = m
                        // A device code signs someone in as you, so keep it out of screenshots. People invites are
                        // meant to be passed on (a screenshot sent to a friend is fine).
                        if (!people) NoScreenshots()
                        val qr = remember(link) { qrBitmap(link, 720) }
                        // Always dark on white, with a quiet zone, so it scans in dark themes too.
                        Box(Modifier.background(Color.White, RoundedCornerShape(8.dp)).padding(8.dp)) {
                            Image(qr.asImageBitmap(), "Invite QR code", Modifier.size(240.dp), filterQuality = FilterQuality.None)
                        }
                        Text(
                            inv.code,
                            style = roboto(Spice.sp(15f), FontWeight.Medium, Spice.colors.text0).copy(fontFamily = FontFamily.Monospace),
                            textAlign = TextAlign.Center, modifier = Modifier.padding(top = 12.dp),
                        )
                        Text(
                            explain(people, signOutOthers, inv.expiresAt),
                            style = roboto(Spice.sp(13f), FontWeight.Normal, Spice.colors.text2),
                            modifier = Modifier.padding(top = 12.dp),
                        )
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Done") } },
        // Only people invites get a Share button: a device code signs someone in as you, so it should go
        // straight from this screen to your other device, not through a messaging app.
        dismissButton = {
            made?.takeIf { people }?.let { (link, _) ->
                TextButton(onClick = {
                    val text = "Join me on Spice, a shared shopping list app. Open this on your phone after " +
                        "installing Spice: $link"
                    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
                    context.startActivity(Intent.createChooser(send, null))
                }) { Text("Share link") }
            }
        },
    )
}

private fun explain(people: Boolean, signOutOthers: Boolean, expiresAt: String): String {
    val until = runCatching { Instant.parse(expiresAt).toEpochMilli() }.getOrNull()
    return when {
        people -> {
            val date = until?.let {
                DateTimeFormatter.ofPattern("EEEE d MMMM").format(Instant.ofEpochMilli(it).atZone(ZoneId.systemDefault()))
            }
            "Anyone with this code can join your server and pick their own name, up to 100 people" +
                (date?.let { ", until $it" } ?: "") + ". Only share it with people you know. " +
                "Whoever runs the server can see who used it, and cancel it."
        }
        signOutOthers -> "Scan it on your new phone within " + minutesLeft(until) + ". When it signs in, this phone " +
            "and your other devices are signed out. Making another code cancels this one."
        else -> "Scan it on your other device within " + minutesLeft(until) + ". This phone stays signed in. " +
            "Making another code cancels this one."
    }
}

private fun minutesLeft(until: Long?): String {
    val mins = until?.let { ((it - System.currentTimeMillis()) / 60_000L).coerceAtLeast(1) } ?: return "the hour"
    return if (mins >= 59) "the hour" else "$mins minutes"
}

/**
 * Keeps a live invite code out of screenshots, screen recordings and the recent-apps thumbnail while it's shown.
 * Must be called inside the dialog, so it flags the dialog's own window.
 */
@Composable
private fun NoScreenshots() {
    val window = (LocalView.current.parent as? DialogWindowProvider)?.window
    DisposableEffect(window) {
        window?.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        onDispose { window?.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE) }
    }
}

/** A QR code as a black-on-white bitmap, with a small quiet zone. */
private fun qrBitmap(text: String, size: Int): Bitmap {
    val m = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size, mapOf(EncodeHintType.MARGIN to 1))
    val px = IntArray(m.width * m.height) { i -> if (m.get(i % m.width, i / m.width)) 0xFF000000.toInt() else -1 }
    return Bitmap.createBitmap(px, m.width, m.height, Bitmap.Config.ARGB_8888)
}
