// Material 3 indeterminate CircularProgressIndicator (a spinning arc), in the theme's primary colour.
import { useTheme } from '../theme'

export function CircularProgress({ size = 20, stroke = 2, color }: { size?: number; stroke?: number; color?: string }) {
  const { colors } = useTheme()
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} class="spin" style={{ flex: 'none', display: 'block' }} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color ?? colors.primary} stroke-width={stroke}
        stroke-linecap="square" stroke-dasharray={`${c * 0.7} ${c}`} />
    </svg>
  )
}
