package app.spice.grocery.ui.lists

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.spice.grocery.ui.common.LetterCircle
import app.spice.grocery.ui.theme.Spice
import app.spice.grocery.ui.theme.roboto

data class RowMenuItem(val label: String, val icon: ImageVector, val onClick: () -> Unit)

/**
 * 80dp configuration row used by Lists and Categories: coloured letter circle
 * (also the drag handle), 16sp name, optional subtitle and a ⋮ popup.
 */
@Composable
fun ConfigRow(
    name: String,
    color: Color,
    subtitle: String? = null,
    menu: List<RowMenuItem>,
    circleModifier: Modifier = Modifier,
    modifier: Modifier = Modifier,
) {
    val c = Spice.colors
    Column(modifier.fillMaxWidth().background(c.row)) {
        Row(Modifier.fillMaxWidth().height(80.dp), verticalAlignment = Alignment.CenterVertically) {
            Spacer(Modifier.width(16.dp))
            LetterCircle(name, color, circleModifier, size = 46.dp, fontSize = 28f)
            Spacer(Modifier.width(18.dp))
            Column(Modifier.weight(1f)) {
                Text(name, style = roboto(Spice.sp(16f), FontWeight.Normal, c.text0), maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (subtitle != null) Text(subtitle, style = roboto(Spice.sp(12f), FontWeight.Normal, c.text3))
            }
            if (menu.isNotEmpty()) {
                var open by remember { mutableStateOf(false) }
                Box {
                    IconButton(onClick = { open = true }) { Icon(Icons.Default.MoreVert, "Options", tint = c.text2) }
                    DropdownMenu(open, { open = false }, containerColor = c.row) {
                        menu.forEach { m ->
                            DropdownMenuItem(
                                text = { Text(m.label, style = roboto(Spice.sp(15f), FontWeight.Normal, c.text0)) },
                                leadingIcon = { Icon(m.icon, null, tint = c.text2) },
                                onClick = { open = false; m.onClick() },
                                modifier = Modifier.height(56.dp).padding(end = 24.dp),
                            )
                        }
                    }
                }
            } else Spacer(Modifier.width(48.dp))
        }
        HorizontalDivider(thickness = 1.dp, color = c.divider.copy(alpha = 0.6f), modifier = Modifier.padding(start = 80.dp))
    }
}
