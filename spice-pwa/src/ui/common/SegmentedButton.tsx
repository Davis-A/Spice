// Material 3 single-choice SegmentedButton row (SingleChoiceSegmentedButtonRow + SegmentedButton), to the M3 spec:
// 40dp tall, 1dp outline border shared between segments, full-pill outer corners, the selected segment filled with
// secondaryContainer and showing an 18dp check before its label (labelLarge: 14sp medium).
import { useTheme, withAlpha } from '../theme'
import { Icon, text } from './components'

/**
 * M3 baseline secondaryContainer / onSecondaryContainer: the Android theme (Theme.kt) doesn't override them, so the
 * Material defaults show through there too.
 */
const SecondaryContainer = { light: '#E8DEF8', dark: '#4A4458' }
const OnSecondaryContainer = { light: '#1D192B', dark: '#E8DEF8' }

export function SegmentedButtonRow<T>({ options, selected, label, onSelect, enabled = true }: {
  options: readonly T[]
  selected: T | null
  label: (t: T) => string
  onSelect: (t: T) => void
  enabled?: boolean
}) {
  const { colors } = useTheme()
  // Theme.kt: outline = divider.
  const border = enabled ? colors.divider : withAlpha(colors.text0, 0.12)
  const n = options.length
  return (
    <div role="radiogroup" style={{ display: 'flex', width: '100%', height: '40px' }}>
      {options.map((o, i) => {
        const sel = o === selected
        const fg = sel ? (colors.dark ? OnSecondaryContainer.dark : OnSecondaryContainer.light) : colors.text0
        const radius = n === 1 ? '20px' : i === 0 ? '20px 0 0 20px' : i === n - 1 ? '0 20px 20px 0' : '0'
        return (
          <button role="radio" aria-checked={sel} class="rp" disabled={!enabled} onClick={() => onSelect(o)} style={{
            flex: '1 1 0', minWidth: 0, height: '40px', boxSizing: 'border-box', borderRadius: radius,
            border: `1px solid ${border}`, marginLeft: i === 0 ? 0 : '-1px', padding: '0 12px',
            background: sel ? (colors.dark ? SecondaryContainer.dark : SecondaryContainer.light) : 'transparent',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: enabled ? 'pointer' : 'default',
            color: fg, opacity: enabled ? 1 : 0.38, position: 'relative', zIndex: sel ? 1 : 0,
          }}>
            {sel && <Icon name="Check" size={18} color={fg} />}
            <span style={text(14, 500, fg, { letterSpacing: '0.1px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>
              {label(o)}
            </span>
          </button>
        )
      })}
    </div>
  )
}
