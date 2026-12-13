package app.spice.grocery

import app.spice.grocery.sync.Invite
import android.graphics.Color as AColor
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import app.spice.grocery.data.Settings
import app.spice.grocery.ui.Routes
import app.spice.grocery.ui.main.MainScreen
import app.spice.grocery.ui.main.MainViewModel
import app.spice.grocery.ui.main.Nav
import app.spice.grocery.ui.main.PendingBarcode
import app.spice.grocery.ui.secondaryRoutes
import app.spice.grocery.ui.theme.SpiceTheme
import app.spice.grocery.work.SweepScheduler
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val app get() = application as SpiceApp

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(AColor.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(AColor.TRANSPARENT, AColor.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) takeInvite(intent)
        setContent {
            val settings by app.settings.flow.collectAsState(initial = Settings())
            SpiceTheme(settings.theme, settings.largerText) {
                val nav = rememberNavController()
                val vm: MainViewModel = viewModel { MainViewModel(app) }
                var scan by remember { mutableStateOf<PendingBarcode?>(debugBarcode(intent)) }
                debugScan = { scan = it }
                // A sync invite (tapped link or scanned QR code) is confirmed in Settings → Sync.
                val invite by app.sync.pendingInvite.collectAsState()
                LaunchedEffect(invite) {
                    if (invite != null && nav.currentDestination?.route != Routes.SETTINGS) nav.navigate(Routes.SETTINGS)
                }
                NavHost(nav, startDestination = Routes.MAIN) {
                    composable(Routes.MAIN) {
                        MainScreen(
                            vm = vm,
                            scanResult = scan,
                            onScanConsumed = { scan = null },
                            onNavigate = { dest ->
                                when (dest) {
                                    is Nav.EditItem -> nav.navigate(Routes.editItem(dest.id))
                                    Nav.Bundles -> nav.navigate(Routes.BUNDLES)
                                    Nav.Lists -> nav.navigate(Routes.LISTS)
                                    Nav.Settings -> nav.navigate(Routes.SETTINGS)
                                    Nav.Categories -> nav.navigate(Routes.CATEGORIES)
                                }
                            },
                            onScan = { nav.navigate(Routes.SCANNER) },
                        )
                    }
                    secondaryRoutes(nav, app, onScanned = { code, format -> scan = PendingBarcode(code, format) })
                }
            }
        }
    }

    private fun takeInvite(i: android.content.Intent?) {
        // When Android restarts the app from its existing task (from recents or the launcher, after the process was
        // stopped), it hands back the intent that first started it: an invite link already dealt with. Take each
        // link once.
        if (i == null || i.flags and android.content.Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val invite = Invite.fromUri(i.data) ?: return
        val seen = getSharedPreferences("intents", MODE_PRIVATE)
        if (seen.getString("lastInvite", null) == i.dataString) return
        seen.edit().putString("lastInvite", i.dataString).apply()
        app.sync.pendingInvite.value = invite
    }

    private var debugScan: ((PendingBarcode) -> Unit)? = null

    /** Debug builds only: `adb shell am start -n app.spice.grocery/.MainActivity --es debug_barcode 123` simulates a scan. */
    private fun debugBarcode(i: android.content.Intent?): PendingBarcode? {
        val debuggable = (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
        val code = i?.getStringExtra("debug_barcode") ?: return null
        return if (debuggable) PendingBarcode(code, "EAN_13") else null
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        takeInvite(intent)
        debugBarcode(intent)?.let { debugScan?.invoke(it) }
    }

    override fun onResume() {
        super.onResume()
        // End-of-trip check on resume.
        lifecycleScope.launch { SweepScheduler.sweepAndSchedule(app) }
        app.sync.onForeground()
    }

    override fun onPause() {
        super.onPause()
        app.sync.onBackground()
    }
}
