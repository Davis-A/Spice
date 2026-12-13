package app.spice.grocery.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.sp
import app.spice.grocery.data.Seed
import app.spice.grocery.data.ThemeMode

/** Brand colours. Fixed: no dynamic colour, because the tab colours carry meaning. */
object Brand {
    val Teal = Color(0xFF117C73)
    val TealDark = Color(0xFF0B5C55)
    val Cart = Color(0xFF1F9D62)
    val Next = Color(0xFFEF9B3A)
    /** Swiping an item out of the trolley as bought. */
    val Bought = Color(0xFF7B5A4D)
    val Bundles = Color(0xFF5A72C4)
    val Lists = Color(0xFF7A5BC4)
    val ListsDrawer = Color(0xFF8A6DD0)
    val Delete = Color(0xFFE5534F)
    val FabAdd = Color(0xFF5B7CF5)
    val FabClear = Color(0xFFE25C5C)
    val FabConfirm = Color(0xFF45A84A)
    val FabSelectAll = Color(0xFF4F4F4F)
    val Selection = Color(0xFF3A3A3A)
    val Indicator = Color(0xFFFFCF3F)
    val Snackbar = Color(0xFF2F2F2F)
    val CheckBadge = Color(0xFF13907F)
    val ItemEditDelete = Color(0xFFE5534F)

    val BuyEmpty = Color(0xFF13998B)
    val CartEmpty = Color(0xFF22BD70)
    val NextEmpty = Color(0xFFF7AE45)
    val BundleEmpty = Color(0xFF6C8BE0)

    private val DarkToolbarBase = Color(0xFF1E282D)

    /**
     * Toolbar for a tab colour. Dark: 55% tab colour over #202a30. OLED: a faint 22% tint
     * over black, so the tabs stay recognisable with the pixels nearly off.
     */
    fun toolbar(c: Color, colors: SpiceColors): Color = when {
        colors.oled -> lerp(Color.Black, c, 0.22f)
        colors.dark -> lerp(DarkToolbarBase, c, 0.55f)
        else -> c
    }

    /** Selection-mode toolbar. */
    fun selection(colors: SpiceColors): Color = if (colors.oled) Color(0xFF1A1A1A) else Selection

    /** Status bar = colour × HSV value 0.75; black in OLED mode. */
    fun statusBar(c: Color, colors: SpiceColors? = null): Color = if (colors?.oled == true) Color.Black else scaleValue(c, 0.75f)

    fun scaleValue(c: Color, f: Float): Color {
        val hsv = FloatArray(3)
        android.graphics.Color.colorToHSV(c.toArgb(), hsv)
        hsv[2] *= f
        return Color(android.graphics.Color.HSVToColor(hsv))
    }

    fun category(index: Int): Color = Color(Seed.palette.getOrElse(index) { Seed.palette[0] })
}

@Immutable
data class SpiceColors(
    val dark: Boolean,
    val listBg: Color,
    val row: Color,
    val header: Color,
    val divider: Color,
    val drawer: Color,
    val popup: Color,
    val text0: Color,
    val text1: Color,
    val text2: Color,
    val text3: Color,
    val hint: Color,
    val emptyOverride: Color?,
    val dropdownSub: Color,
    val oled: Boolean = false,
)

val LightSpice = SpiceColors(
    dark = false, listBg = Color(0xFFF4F6F6), row = Color.White, header = Color(0xFFEEF1F1),
    divider = Color(0xFFDCE1E1), drawer = Color(0xFFFAFBFB), popup = Color(0xFFEEF0F0),
    text0 = Color(0xFF1E2324), text1 = Color(0xFF465052), text2 = Color(0xFF5F6A6C), text3 = Color(0xFF85908F),
    hint = Color(0xFF85908F), emptyOverride = null, dropdownSub = Color(0xFFB7C0C0),
)

val DarkSpice = SpiceColors(
    dark = true, listBg = Color(0xFF3F535C), row = Color(0xFF34434A), header = Color(0xFF29363C),
    divider = Color(0xFF1A2327), drawer = Color(0xFF29363C), popup = Color(0xFF29363C),
    text0 = Color(0xFFEEF0F0), text1 = Color(0xFFDDDDDD), text2 = Color(0xFFB7C0C0), text3 = Color(0xFF999999),
    hint = Color(0xFFAAAAAA), emptyOverride = Color(0xFF34434A), dropdownSub = Color(0xFF999999),
)

/** OLED dark: dark-mode text on pure black, with just enough grey to separate headers and rows. */
val OledSpice = DarkSpice.copy(
    listBg = Color.Black, row = Color.Black, header = Color(0xFF101010), divider = Color(0xFF262626),
    drawer = Color.Black, popup = Color(0xFF121212), emptyOverride = Color.Black, oled = true,
)

val LocalSpiceColors = staticCompositionLocalOf { LightSpice }
/** +2sp on every text size when "Larger text" is on. */
val LocalTextBump = staticCompositionLocalOf { 0f }

object Spice {
    val colors: SpiceColors @Composable get() = LocalSpiceColors.current
    @Composable fun sp(v: Float): TextUnit = (v + LocalTextBump.current).sp
}

val Roboto = FontFamily.SansSerif

fun roboto(size: TextUnit, weight: FontWeight = FontWeight.Normal, color: Color = Color.Unspecified) =
    TextStyle(fontFamily = Roboto, fontWeight = weight, fontSize = size, color = color)

@Composable
fun isDark(mode: ThemeMode): Boolean = when (mode) {
    ThemeMode.SYSTEM -> isSystemInDarkTheme()
    ThemeMode.LIGHT -> false
    ThemeMode.DARK, ThemeMode.OLED -> true
}

@Composable
fun SpiceTheme(mode: ThemeMode, largerText: Boolean, content: @Composable () -> Unit) {
    val dark = isDark(mode)
    val sc = when {
        mode == ThemeMode.OLED -> OledSpice
        dark -> DarkSpice
        else -> LightSpice
    }
    val scheme = if (dark) darkColorScheme(
        primary = Color(0xFF56B8AD), onPrimary = Color.Black, secondary = Brand.Teal,
        surface = sc.row, onSurface = sc.text0, background = sc.listBg, onBackground = sc.text0,
        surfaceContainerHigh = if (sc.oled) sc.popup else sc.row, surfaceContainer = sc.popup, surfaceContainerLow = sc.row,
        surfaceContainerHighest = sc.header, onSurfaceVariant = sc.text2, outline = sc.divider, outlineVariant = sc.divider,
        surfaceContainerLowest = sc.listBg,
    ) else lightColorScheme(
        primary = Brand.Teal, onPrimary = Color.White, secondary = Brand.Teal, primaryContainer = Color(0xFFB5E0DA),
        surface = Color.White, onSurface = sc.text0, background = sc.listBg, onBackground = sc.text0,
        surfaceContainerHigh = Color.White, surfaceContainer = sc.popup, surfaceContainerLow = Color.White,
        surfaceContainerHighest = sc.header, onSurfaceVariant = sc.text2, outline = sc.divider, outlineVariant = sc.divider,
    )
    CompositionLocalProvider(LocalSpiceColors provides sc, LocalTextBump provides if (largerText) 2f else 0f) {
        MaterialTheme(colorScheme = scheme, typography = Typography(), content = content)
    }
}
