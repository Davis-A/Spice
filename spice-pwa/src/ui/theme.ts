// Colours and type, matching the Android app's ui/theme/Theme.kt. 1 CSS px = 1 dp/sp on a phone's browser.
import { createContext } from 'preact'
import { useContext } from 'preact/hooks'
import type { ThemeMode } from '../data/settings'

/** Brand colours. Fixed: no dynamic colour, because the tab colours carry meaning. */
export const Brand = {
  Teal: '#117C73',
  TealDark: '#0B5C55',
  Cart: '#1F9D62',
  Next: '#EF9B3A',
  /** Swiping an item out of the trolley as bought. */
  Bought: '#7B5A4D',
  Bundles: '#5A72C4',
  Lists: '#7A5BC4',
  ListsDrawer: '#8A6DD0',
  Delete: '#E5534F',
  FabAdd: '#5B7CF5',
  FabClear: '#E25C5C',
  FabConfirm: '#45A84A',
  FabSelectAll: '#4F4F4F',
  Selection: '#3A3A3A',
  Indicator: '#FFCF3F',
  Snackbar: '#2F2F2F',
  SnackbarAction: '#2BA396',
  CheckBadge: '#13907F',
  ItemEditDelete: '#E5534F',
  BuyEmpty: '#13998B',
  CartEmpty: '#22BD70',
  NextEmpty: '#F7AE45',
  BundleEmpty: '#6C8BE0',
  SettingsDrawer: '#868F8F',
}

export interface SpiceColors {
  dark: boolean
  oled: boolean
  listBg: string
  row: string
  header: string
  divider: string
  drawer: string
  popup: string
  text0: string
  text1: string
  text2: string
  text3: string
  hint: string
  emptyOverride: string | null
  dropdownSub: string
  /** Material 3 roles the Android theme sets. */
  primary: string
  onPrimary: string
  surface: string
  surfaceHigh: string
  surfaceHighest: string
  onSurfaceVariant: string
}

export const LightSpice: SpiceColors = {
  dark: false, oled: false, listBg: '#F4F6F6', row: '#FFFFFF', header: '#EEF1F1', divider: '#DCE1E1',
  drawer: '#FAFBFB', popup: '#EEF0F0', text0: '#1E2324', text1: '#465052', text2: '#5F6A6C', text3: '#85908F',
  hint: '#85908F', emptyOverride: null, dropdownSub: '#B7C0C0',
  primary: Brand.Teal, onPrimary: '#FFFFFF', surface: '#FFFFFF', surfaceHigh: '#FFFFFF', surfaceHighest: '#EEF1F1',
  onSurfaceVariant: '#5F6A6C',
}

export const DarkSpice: SpiceColors = {
  dark: true, oled: false, listBg: '#3F535C', row: '#34434A', header: '#29363C', divider: '#1A2327',
  drawer: '#29363C', popup: '#29363C', text0: '#EEF0F0', text1: '#DDDDDD', text2: '#B7C0C0', text3: '#999999',
  hint: '#AAAAAA', emptyOverride: '#34434A', dropdownSub: '#999999',
  primary: '#56B8AD', onPrimary: '#000000', surface: '#34434A', surfaceHigh: '#34434A', surfaceHighest: '#29363C',
  onSurfaceVariant: '#B7C0C0',
}

/** OLED dark: dark-mode text on pure black, with just enough grey to separate headers and rows. */
export const OledSpice: SpiceColors = {
  ...DarkSpice, oled: true, listBg: '#000000', row: '#000000', header: '#101010', divider: '#262626',
  drawer: '#000000', popup: '#121212', emptyOverride: '#000000', surface: '#000000', surfaceHigh: '#121212',
  surfaceHighest: '#101010',
}

// ------------------------------------------------------------------ colour maths

function parse(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}
function hex([r, g, b]: number[]): string {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')
}
/** Compose's lerp between two colours (in sRGB, which is what it does for these opaque colours). */
export function lerp(a: string, b: string, t: number): string {
  const pa = parse(a), pb = parse(b)
  return hex(pa.map((v, i) => v + (pb[i] - v) * t))
}
export function withAlpha(c: string, a: number): string {
  const [r, g, b] = parse(c)
  return `rgba(${r},${g},${b},${a})`
}
/** HSV value × f, like android.graphics.Color.colorToHSV / HSVToColor. */
export function scaleValue(c: string, f: number): string {
  const [r, g, b] = parse(c).map((v) => v / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
  let h = 0
  if (d) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  const s = max ? d / max : 0
  const v = max * f
  const cc = v * s, x = cc * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - cc
  const [r1, g1, b1] =
    h < 60 ? [cc, x, 0] : h < 120 ? [x, cc, 0] : h < 180 ? [0, cc, x] : h < 240 ? [0, x, cc] : h < 300 ? [x, 0, cc] : [cc, 0, x]
  return hex([(r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255])
}

/** Toolbar for a tab colour. Dark: 55% tab colour over #1E282D. OLED: a faint 22% tint over black. */
export function toolbar(c: string, colors: SpiceColors): string {
  if (colors.oled) return lerp('#000000', c, 0.22)
  if (colors.dark) return lerp('#1E282D', c, 0.55)
  return c
}
/** Selection-mode toolbar. */
export function selectionBar(colors: SpiceColors): string {
  return colors.oled ? '#1A1A1A' : Brand.Selection
}
/** Status bar = colour × HSV value 0.75; black in OLED mode. */
export function statusBar(c: string, colors?: SpiceColors): string {
  return colors?.oled ? '#000000' : scaleValue(c, 0.75)
}

// ------------------------------------------------------------------ context

export interface ThemeValue {
  colors: SpiceColors
  /** +2sp on every text size when "Larger text" is on. */
  bump: number
}

export const ThemeContext = createContext<ThemeValue>({ colors: LightSpice, bump: 0 })

export function useTheme(): ThemeValue {
  return useContext(ThemeContext)
}

/** A text size in px, with "Larger text" applied. */
export function useSp(): (v: number) => number {
  const { bump } = useTheme()
  return (v) => v + bump
}

export function colorsFor(mode: ThemeMode, systemDark: boolean): SpiceColors {
  if (mode === 'OLED') return OledSpice
  const dark = mode === 'SYSTEM' ? systemDark : mode === 'DARK'
  return dark ? DarkSpice : LightSpice
}

/** The fonts Compose's FontFamily.SansSerif resolves to: Roboto on Android. */
export const FONT = '"Roboto Variable", Roboto, system-ui, -apple-system, "Segoe UI", sans-serif'
