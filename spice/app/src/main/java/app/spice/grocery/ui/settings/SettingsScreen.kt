package app.spice.grocery.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavController
import app.spice.grocery.SpiceApp
import app.spice.grocery.data.Settings
import app.spice.grocery.data.ThemeMode
import app.spice.grocery.ui.Routes
import app.spice.grocery.ui.common.SingleChoiceDialog
import app.spice.grocery.ui.theme.Brand
import app.spice.grocery.ui.theme.Spice
import app.spice.grocery.ui.theme.roboto
import kotlinx.coroutines.launch

/** Settings: white bar, teal group headers, M3 switches. */
@Composable
fun SettingsRoute(nav: NavController, app: SpiceApp) {
    val st = app.settings
    val s by st.flow.collectAsState(initial = Settings())
    val scope = rememberCoroutineScope()
    val c = Spice.colors
    val context = LocalContext.current
    var themeDialog by remember { mutableStateOf(false) }
    val version = remember {
        runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull() ?: "?"
    }
    fun set(block: suspend () -> Unit) { scope.launch { block() } }

    Column(Modifier.fillMaxSize().background(c.row)) {
        // White top bar (dark: row colour), 6dp shadow.
        Column(Modifier.fillMaxWidth().shadow(6.dp).background(c.row)) {
            Box(Modifier.fillMaxWidth().windowInsetsTopHeight(WindowInsets.statusBars).background(if (c.oled) Color.Black else if (c.dark) Color(0xFF24313A) else Color(0xFF727B7B)))
            Row(Modifier.fillMaxWidth().height(56.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { nav.popBackStack() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back", tint = c.text0) }
                Text("Settings", style = roboto(20.sp, FontWeight.Medium, c.text0), modifier = Modifier.padding(start = 8.dp))
            }
        }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            Group("Organise")
            Pref("Categories", "Add, rename, rearrange and colour your categories", divider = false) {
                nav.navigate(Routes.CATEGORIES)
            }

            Group("Bundles")
            SwitchPref(
                "Show bundle names",
                "Show which bundle an item came from, after its name",
                s.showBundleName,
            ) { v -> set { st.setShowBundleName(v) } }
            SwitchPref(
                "Suggest bundles",
                "Suggest a bundle of your recent purchases when adding items",
                s.generateBundles, divider = false,
            ) { v -> set { st.setGenerateBundles(v) } }

            Group("Shopping")
            SwitchPref(
                "Keep suggestions open",
                "Keep the suggestions open after adding an item, to add several in a row. The + on a suggestion (or a swipe) always keeps them open.",
                s.keepDropdownOpen,
            ) { v -> set { st.setKeepDropdownOpen(v) } }
            SwitchPref(
                "Show when you last bought things",
                "In the suggestions, show how long ago you last bought each item.",
                s.showLastBought,
            ) { v -> set { st.setShowLastBought(v) } }
            SwitchPref(
                "Later tab",
                "While shopping, swipe an item left to save it for later. It returns to the list on your next shop.",
                s.nextTimeEnabled,
            ) { v -> set { st.setNextTimeEnabled(v) } }
            SwitchPref(
                "Keep the trolley full",
                "Leave items in the trolley when you stop shopping, instead of taking them off the list. Swipe one right to mark it bought.",
                s.dontAutoClearCart,
            ) { v -> set { st.setDontAutoClearCart(v) } }
            SwitchPref(
                "Combine duplicates",
                "Adding an item that is already on the list increases its amount instead of adding it twice.",
                s.mergeExisting,
            ) { v -> set { st.setMergeExisting(v) } }
            SwitchPref(
                "Hide the tick button",
                "Swipe right to move items to the trolley instead.",
                s.hideCheckButton, divider = false,
            ) { v -> set { st.setHideCheckButton(v) } }

            SyncSection(app, onScanInvite = { nav.navigate(Routes.SCANNER_INVITE) })

            Group("Appearance")
            Pref("Theme", s.theme.label) { themeDialog = true }
            SwitchPref("Larger text", null, s.largerText, divider = false) { v -> set { st.setLargerText(v) } }

            Group("About")
            Pref("Version", version, divider = false, onClick = null)
            Spacer(Modifier.height(16.dp))
            Spacer(Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars))
        }
    }

    if (themeDialog) {
        SingleChoiceDialog(
            title = "Theme", options = ThemeMode.entries, selected = s.theme, label = { it.label },
            onDismiss = { themeDialog = false },
        ) { m -> themeDialog = false; set { st.setTheme(m) } }
    }
}

@Composable
internal fun Group(title: String) {
    val tint = if (Spice.colors.dark) Color(0xFF56B8AD) else Brand.Teal
    Text(
        title, style = roboto(Spice.sp(14f), FontWeight.Medium, tint),
        modifier = Modifier.padding(start = 16.dp, top = 24.dp, bottom = 8.dp),
    )
}

@Composable
internal fun Pref(title: String, summary: String?, divider: Boolean = true, onClick: (() -> Unit)?) {
    val c = Spice.colors
    Column(Modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp)) {
            Text(title, style = roboto(Spice.sp(16f), FontWeight.Normal, c.text0))
            if (summary != null) Text(summary, style = roboto(Spice.sp(14f), FontWeight.Normal, c.text2))
        }
        if (divider) HorizontalDivider(color = c.divider.copy(alpha = 0.7f))
    }
}

@Composable
private fun SwitchPref(title: String, summary: String?, checked: Boolean, divider: Boolean = true, onChange: (Boolean) -> Unit) {
    val c = Spice.colors
    Column(Modifier.fillMaxWidth().clickable { onChange(!checked) }) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(title, style = roboto(Spice.sp(16f), FontWeight.Normal, c.text0))
                if (summary != null) Text(summary, style = roboto(Spice.sp(14f), FontWeight.Normal, c.text2))
            }
            Spacer(Modifier.width(16.dp))
            Switch(
                checked = checked, onCheckedChange = onChange,
                colors = SwitchDefaults.colors(checkedTrackColor = Brand.Teal, checkedThumbColor = Color.White),
            )
        }
        if (divider) HorizontalDivider(color = c.divider.copy(alpha = 0.7f))
    }
}
