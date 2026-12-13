package app.spice.grocery.ui

import androidx.navigation.NavController
import androidx.navigation.NavBackStackEntry
import androidx.compose.runtime.Composable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import app.spice.grocery.ui.theme.Spice
import androidx.navigation.NavGraphBuilder
import androidx.navigation.compose.composable
import androidx.navigation.compose.dialog
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import app.spice.grocery.SpiceApp
import app.spice.grocery.ui.bundles.BundleDetailRoute
import app.spice.grocery.ui.bundles.BundlesRoute
import app.spice.grocery.ui.categories.CategoriesRoute
import app.spice.grocery.ui.edit.ItemEditRoute
import app.spice.grocery.ui.lists.ListsRoute
import app.spice.grocery.ui.scanner.ScannerRoute
import app.spice.grocery.ui.settings.SettingsRoute

object Routes {
    const val MAIN = "main"
    const val BUNDLES = "bundles"
    const val BUNDLE = "bundle/{id}"
    const val LISTS = "lists"
    const val SETTINGS = "settings"
    const val CATEGORIES = "categories"
    /** Categories opened from Item Edit: a dialog destination so Back returns to the (dialog) Item Edit. */
    const val CATEGORIES_OVER = "categories/over"
    /** Scanner; mode "add" returns the code to the main screen, mode "link/{kind}/{id}" links it to an item. */
    const val SCANNER = "scanner"
    const val SCANNER_LINK = "scanner/link/{catalogName}"
    /** Scanner for a sync invite QR code (SYNC.md, "Signing in"). */
    const val SCANNER_INVITE = "scanner/invite"
    const val EDIT_ITEM = "edit/{kind}/{id}"
    fun editItem(id: String) = "edit/item/$id"
    fun editBundleItem(id: String) = "edit/bundle/$id"
    fun bundle(id: String) = "bundle/$id"
    fun scannerLink(catalogName: String) = "scanner/link/${android.net.Uri.encode(catalogName)}"
}

/** Secondary screens. Each *Route composable lives in its own package and owns its own ViewModel/state. */
fun NavGraphBuilder.secondaryRoutes(nav: NavController, app: SpiceApp, onScanned: (String, String) -> Unit) {
    composable(Routes.BUNDLES) { BundlesRoute(nav, app) }
    composable(Routes.BUNDLE) { e -> BundleDetailRoute(nav, app, e.arguments?.getString("id")!!) }
    composable(Routes.LISTS) { ListsRoute(nav, app) }
    composable(Routes.SETTINGS) { SettingsRoute(nav, app) }
    composable(Routes.CATEGORIES) { CategoriesRoute(nav, app) }
    composable(Routes.SCANNER) { ScannerRoute(nav, app, linkToName = null, onScanned = onScanned) }
    composable(Routes.SCANNER_INVITE) { ScannerRoute(nav, app, linkToName = null, onScanned = onScanned, inviteMode = true) }
    // Opened from Item Edit (a dialog destination): these must be dialogs too, otherwise navigating to them
    // pops Item Edit and Back lands on the list instead of returning to the item.
    fullScreenDialog(Routes.SCANNER_LINK) { e -> ScannerRoute(nav, app, linkToName = e.arguments?.getString("catalogName"), onScanned = onScanned) }
    fullScreenDialog(Routes.CATEGORIES_OVER) {
        Box(Modifier.fillMaxSize().background(Spice.colors.listBg)) { CategoriesRoute(nav, app) }
    }
    // Item Edit opens *over* the list, so it is a full-screen,
    // undimmed, edge-to-edge dialog destination that draws its own dim + circular reveal.
    fullScreenDialog(Routes.EDIT_ITEM) { e ->
        ItemEditRoute(nav, app, isBundleItem = e.arguments?.getString("kind") == "bundle", id = e.arguments?.getString("id")!!)
    }
}

/** Full-screen, undimmed, edge-to-edge dialog destination with light status-bar icons. */
private fun NavGraphBuilder.fullScreenDialog(route: String, content: @Composable (NavBackStackEntry) -> Unit) {
    dialog(
        route,
        dialogProperties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) { e ->
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        SideEffect {
            window?.setDimAmount(0f)
            window?.setWindowAnimations(0)
            window?.let { WindowCompat.getInsetsController(it, it.decorView).isAppearanceLightStatusBars = false }
        }
        content(e)
    }
}
