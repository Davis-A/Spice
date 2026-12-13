package app.spice.grocery.ui.common

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.SnackbarData
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.spice.grocery.ui.theme.Brand
import app.spice.grocery.ui.theme.Spice
import app.spice.grocery.ui.theme.roboto

/** Coloured top bar drawn behind the status bar (edge-to-edge). */
@Composable
fun ColoredTopBar(
    title: String,
    color: Color,
    onBack: (() -> Unit)?,
    modifier: Modifier = Modifier,
    navIcon: @Composable (() -> Unit)? = null,
    elevation: Boolean = true,
    actions: @Composable RowScope.() -> Unit = {},
) {
    val colors = Spice.colors
    val bar by animateColorAsState(Brand.toolbar(color, colors), tween(300), label = "bar")
    Column(modifier.fillMaxWidth().then(if (elevation) Modifier.shadow(4.dp) else Modifier).background(bar)) {
        Box(Modifier.fillMaxWidth().windowInsetsTopHeight(WindowInsets.statusBars).background(Brand.statusBar(bar, colors)))
        Row(Modifier.fillMaxWidth().height(56.dp), verticalAlignment = Alignment.CenterVertically) {
            when {
                navIcon != null -> navIcon()
                onBack != null -> IconButton(onClick = onBack) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back", tint = Color.White)
                }
                else -> Spacer(Modifier.width(16.dp))
            }
            Text(
                title, style = roboto(20.sp, FontWeight.Medium, Color.White),
                maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).padding(start = 8.dp),
            )
            actions()
        }
    }
}

/** #323232 snackbar with a bold teal action. */
@Composable
fun SpiceSnackbar(data: SnackbarData) {
    Row(
        Modifier.fillMaxWidth().background(Brand.Snackbar).padding(start = 24.dp, end = 8.dp).height(48.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            data.visuals.message, style = roboto(14.sp, FontWeight.Normal, Color.White),
            modifier = Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis,
        )
        data.visuals.actionLabel?.let { label ->
            TextButton(onClick = { data.performAction() }) {
                Text(label, style = roboto(14.sp, FontWeight.Bold, Color(0xFF2BA396)))
            }
        }
    }
}
