// The add box and its dropdown (ui/main/AddBox.kt): a 44dp card over the toolbar, a dimming overlay and the
// suggestion list.
import { useEffect, useRef, useState } from 'preact/hooks'
import { Brand, useSp, useTheme, withAlpha } from '../theme'
import { Icon, IconButton, SwipeRow, text, useLongPress } from '../common/components'
import { relativeTime } from '../common/sections'
import { categoryColor } from '../common/palette'
import type { Suggestion } from './mainModel'

export interface PendingBarcode {
  code: string
  format: string
}

/** Fades in/out while mounted for `visible`, staying mounted through the exit animation. */
export function useVisibility(visible: boolean, exitMs: number): [boolean, boolean] {
  const [mounted, setMounted] = useState(visible)
  const [shown, setShown] = useState(visible)
  useEffect(() => {
    if (visible) {
      setMounted(true)
      requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)))
    } else {
      setShown(false)
      const t = setTimeout(() => setMounted(false), exitMs)
      return () => clearTimeout(t)
    }
  }, [visible])
  return [mounted, shown]
}

export function AddBox({ visible, text: value, onText, suggestions, pendingBarcode, onClearBarcode, showLastBought, onClose,
  onSubmit, onPick, onLongPress, onScan, onVoice, hint = 'Add an item' }: {
  visible: boolean
  text: string
  onText: (t: string) => void
  suggestions: Suggestion[]
  pendingBarcode: PendingBarcode | null
  onClearBarcode: () => void
  showLastBought: boolean
  onClose: () => void
  onSubmit: () => void
  onPick: (s: Suggestion, keepOpen: boolean) => void
  onLongPress: (s: Extract<Suggestion, { kind: 'catalog' }>) => void
  onScan: (() => void) | null
  onVoice: (() => void) | null
  hint?: string
}) {
  const { colors } = useTheme()
  const sp = useSp()
  const [mounted, shown] = useVisibility(visible, 300)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (visible) setTimeout(() => input.current?.focus(), 0)
    else input.current?.blur()
  }, [visible])
  if (!mounted) return null
  return (
    <>
      <div onClick={onClose} style={{
        position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.733)', zIndex: 20,
        opacity: shown ? 1 : 0, transition: `opacity ${shown ? 500 : 300}ms`,
      }} />
      <div style={{
        position: 'absolute', left: 0, right: 0, top: 0, bottom: 'var(--kb, 0px)', zIndex: 21, padding: '0 6px',
        paddingTop: 'env(safe-area-inset-top)', display: 'flex', flexDirection: 'column', pointerEvents: 'none',
        opacity: shown ? 1 : 0, transform: shown ? 'none' : 'translateY(-15px)',
        transition: shown ? 'opacity 200ms, transform 250ms' : 'opacity 150ms',
      }}>
        <div style={{ height: '6px', flex: 'none' }} />
        <div style={{ background: colors.row, borderRadius: '4px', boxShadow: '0 2px 4px rgba(0,0,0,0.3)', pointerEvents: 'auto', flex: 'none' }}>
          {pendingBarcode && (
            <div style={{ display: 'flex', alignItems: 'center', padding: '6px 4px 0 12px' }}>
              <div style={{
                display: 'flex', alignItems: 'center', borderRadius: '16px', background: withAlpha(Brand.Teal, 0.15),
                padding: '0 2px 0 10px',
              }}>
                <Icon name="QrCodeScanner" size={16} color={Brand.Teal} />
                <span style={text(13, 400, Brand.Teal)}>&nbsp;Barcode {pendingBarcode.code}</span>
                <button class="icon-btn" style={{ width: '28px', height: '28px', color: Brand.Teal }} aria-label="Cancel linking"
                  onClick={onClearBarcode}><Icon name="Close" size={16} /></button>
              </div>
            </div>
          )}
          <div style={{ height: '44px', display: 'flex', alignItems: 'center' }}>
            <IconButton icon="ArrowBack" label="Close" onClick={onClose} color={colors.dark ? colors.text1 : '#525A5A'} />
            <input ref={input} value={value} enterKeyHint="done" autoCapitalize="words" autocomplete="off" name="spice-item" data-1p-ignore spellcheck={false}
              placeholder={pendingBarcode ? 'What is this?' : hint}
              onInput={(e) => onText((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onSubmit() } }}
              class="add-input"
              style={text(sp(16), 400, colors.text0, {
                flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent', padding: 0,
                caretColor: Brand.Teal, ['--hint' as string]: colors.hint,
              })} />
            {onScan && (
              <button class="icon-btn" style={{ width: '42px', height: '42px', color: colors.text2 }} aria-label="Scan barcode" onClick={onScan}>
                <Icon name="QrCodeScanner" size={21} />
              </button>
            )}
            {onVoice && (
              <button class="icon-btn" style={{ width: '42px', height: '42px', color: colors.text2 }} aria-label="Voice input" onClick={onVoice}>
                <Icon name="Mic" size={21} />
              </button>
            )}
          </div>
        </div>
        <div style={{ height: '4px', flex: 'none' }} />
        {suggestions.length > 0 && (
          <div style={{
            background: colors.row, borderRadius: '2px', boxShadow: '0 1px 3px rgba(0,0,0,0.3)', pointerEvents: 'auto',
            overflowY: 'auto', minHeight: 0, flex: '0 1 auto', overscrollBehavior: 'contain',
          }}>
            {suggestions.map((s) => (
              <SuggestionRow key={suggestionKey(s)} s={s} showLastBought={showLastBought} onPick={onPick} onLongPress={onLongPress} />
            ))}
          </div>
        )}
      </div>
    </>
  )
}

function suggestionKey(s: Suggestion): string {
  if (s.kind === 'addNew') return 'new:' + s.title
  if (s.kind === 'catalog') return 'cat:' + s.view.catalog.id
  return 'bundle:' + (s.bundleId ?? 'auto')
}

function SuggestionRow({ s, showLastBought, onPick, onLongPress }: {
  s: Suggestion
  showLastBought: boolean
  onPick: (s: Suggestion, keep: boolean) => void
  onLongPress: (s: Extract<Suggestion, { kind: 'catalog' }>) => void
}) {
  const { colors } = useTheme()
  const sp = useSp()
  const color = s.kind === 'catalog' ? categoryColor(s.view.category.colorIndex) : s.kind === 'bundle' ? Brand.Bundles : categoryColor(0)
  const title = s.kind === 'addNew' ? `Add "${s.title}"` : s.title
  const bought = s.kind === 'catalog' && showLastBought ? s.view.catalog.lastBoughtAt : null
  const sub = bought != null ? `Bought ${relativeTime(bought)} ago` : null
  const press = useLongPress(s.kind === 'catalog' ? () => onLongPress(s) : null, () => onPick(s, false))
  const action = { color, icon: 'Add' as const }
  return (
    <SwipeRow left={action} right={action} onSwiped={() => onPick(s, true)}>
      <div style={{ background: colors.row }}>
        <div class="rp" {...press} style={{ height: '45px', display: 'flex', alignItems: 'center', cursor: 'pointer', userSelect: 'none' }}>
          <div style={{ width: '16px', flex: 'none' }} />
          <div style={{ width: '12px', height: '12px', borderRadius: '50%', background: color, flex: 'none' }} />
          <div style={{ width: '16px', flex: 'none' }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={text(sp(15), 400, colors.text1, { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{title}</div>
            {sub && <div style={text(sp(11), 400, colors.dropdownSub, { whiteSpace: 'nowrap' })}>{sub}</div>}
          </div>
          <button class="icon-btn" style={{ width: '46px', height: '46px', color: colors.text3 }} aria-label="Add"
            onClick={(e) => { e.stopPropagation(); onPick(s, true) }}><Icon name="Add" size={20} /></button>
        </div>
        <div style={{ height: '1px', background: withAlpha(colors.divider, 0.5) }} />
      </div>
    </SwipeRow>
  )
}

/** Voice text → title case with "zero".."nine" → digits. */
export function voiceToText(s: string): string {
  const nums = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
  return s.split(' ').map((w) => {
    const i = nums.indexOf(w.toLowerCase())
    return i >= 0 ? String(i) : w.charAt(0).toUpperCase() + w.slice(1)
  }).join(' ')
}

/** Chrome's speech recognition, if the browser has it. Returns a starter, or null when unavailable. */
export function voiceInput(onText: (t: string) => void): (() => void) | null {
  const W = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec }
  const Ctor = W.SpeechRecognition ?? W.webkitSpeechRecognition
  if (!Ctor) return null
  return () => {
    const r = new Ctor()
    r.lang = navigator.language || 'en-AU'
    r.interimResults = false
    r.maxAlternatives = 1
    r.onresult = (e) => {
      const t = e.results?.[0]?.[0]?.transcript
      if (t) onText(voiceToText(t))
    }
    r.start()
  }
}

interface SpeechRec {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
  start(): void
}
