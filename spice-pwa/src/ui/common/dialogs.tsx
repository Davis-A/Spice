// Material 3 pieces the Android app uses (AlertDialog, TextButton, RadioButton, Checkbox, OutlinedTextField, Switch,
// DropdownMenu), sized to the M3 specs, plus the app's own dialogs from ui/common/Dialogs.kt.
import type { ComponentChildren, CSSProperties, VNode } from 'preact'
import { Fragment, toChildArray } from 'preact'
import { createPortal } from 'preact/compat'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { SortMethod } from '../../data/settings'
import { SortMethodLabels } from '../../data/settings'
import { Brand, useTheme, withAlpha } from '../theme'
import { useBackHandler } from './back'
import { Icon, text, useStatusBarDim } from './components'

/** Android dims the whole window behind a dialog by 60% (the platform default), status bar included. */
export const DIALOG_DIM = 0.6
import type { IconName } from '../icons'

/** Children as a flat list, with fragments opened up (so each button is its own flex item). */
function flatten(c: ComponentChildren): ComponentChildren[] {
  return toChildArray(c).flatMap((x) =>
    typeof x === 'object' && x !== null && (x as VNode).type === Fragment ? flatten((x as VNode<{ children: ComponentChildren }>).props.children) : [x],
  )
}

/** A full-screen layer above everything (dialogs, menus). */
export function Layer({ children }: { children: ComponentChildren }) {
  return createPortal(<>{children}</>, document.body)
}

/** Material 3 AlertDialog: 28dp corners, 24dp padding, headlineSmall title, bodyMedium text, buttons at the end. */
export function AlertDialog({ onDismiss, title, children, confirm, dismiss, dismissOnOutside = true }: {
  onDismiss: () => void
  title?: ComponentChildren
  children?: ComponentChildren
  confirm?: ComponentChildren
  dismiss?: ComponentChildren
  dismissOnOutside?: boolean
}) {
  const { colors } = useTheme()
  useBackHandler(true, onDismiss)
  useStatusBarDim(DIALOG_DIM)
  return (
    <Layer>
      <div class="scrim" onClick={() => dismissOnOutside && onDismiss()} style={{
        position: 'fixed', inset: 0, background: `rgba(0,0,0,${DIALOG_DIM})`, zIndex: 100,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <div role="dialog" onClick={(e) => e.stopPropagation()} class="dialog-in" style={{
          background: colors.surfaceHigh, borderRadius: '28px', padding: '24px', boxSizing: 'border-box',
          width: 'min(560px, max(280px, calc(100vw - 92px)))', maxHeight: 'calc(100dvh - 96px)',
          display: 'flex', flexDirection: 'column', boxShadow: '0 6px 20px rgba(0,0,0,0.25)',
        }}>
          {title != null && (
            <div style={text(24, 400, colors.text0, { lineHeight: '32px', paddingBottom: '16px', flex: 'none' })}>{title}</div>
          )}
          {children != null && (
            <div style={text(14, 400, colors.onSurfaceVariant, { lineHeight: '20px', letterSpacing: '0.25px', overflowY: 'auto', minHeight: 0 })}>
              {children}
            </div>
          )}
          {(confirm != null || dismiss != null) && (
            // M3's button flow row: buttons sit at the end; when they don't fit on one line, the last ones (the
            // confirm buttons) keep the first line and the rest wrap below. row-reverse + reversed order does that.
            <div style={{ display: 'flex', flexDirection: 'row-reverse', flexWrap: 'wrap', justifyContent: 'flex-start', gap: '12px 8px', paddingTop: '24px', flex: 'none' }}>
              {[...flatten(dismiss), ...flatten(confirm)].reverse()}
            </div>
          )}
        </div>
      </div>
    </Layer>
  )
}

export function TextButton({ onClick, children, disabled = false, color }: {
  onClick: () => void
  children: ComponentChildren
  disabled?: boolean
  color?: string
}) {
  const { colors } = useTheme()
  return (
    <button class="text-btn" disabled={disabled} onClick={onClick}
      style={text(14, 500, disabled ? withAlpha(colors.text0, 0.38) : color ?? colors.primary, { letterSpacing: '0.1px' })}>
      {children}
    </button>
  )
}

export function RadioButton({ selected }: { selected: boolean }) {
  const { colors } = useTheme()
  const c = selected ? colors.primary : colors.onSurfaceVariant
  return (
    <div style={{ width: '48px', height: '48px', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
      <div style={{
        width: '20px', height: '20px', borderRadius: '50%', border: `2px solid ${c}`, boxSizing: 'border-box',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        {selected && <div style={{ width: '10px', height: '10px', borderRadius: '50%', background: c }} />}
      </div>
    </div>
  )
}

export function Checkbox({ checked, onChange }: { checked: boolean; onChange?: (v: boolean) => void }) {
  const { colors } = useTheme()
  return (
    <div onClick={onChange ? (e) => { e.stopPropagation(); onChange(!checked) } : undefined}
      style={{ width: '48px', height: '48px', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none', cursor: 'pointer' }}>
      <div style={{
        width: '18px', height: '18px', borderRadius: '2px', boxSizing: 'border-box',
        border: checked ? 'none' : `2px solid ${colors.onSurfaceVariant}`, background: checked ? colors.primary : 'transparent',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        {checked && <Icon name="Check" size={16} color={colors.onPrimary} />}
      </div>
    </div>
  )
}

/** Material 3 Switch: 52×32 track. */
export function Switch({ checked, onChange, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const { colors } = useTheme()
  const outline = colors.divider
  return (
    <div role="switch" aria-checked={checked} onClick={(e) => { e.stopPropagation(); if (!disabled) onChange(!checked) }}
      style={{
        width: '52px', height: '32px', borderRadius: '16px', boxSizing: 'border-box', flex: 'none', cursor: 'pointer',
        background: checked ? colors.primary : colors.surfaceHighest, border: checked ? 'none' : `2px solid ${outline}`,
        position: 'relative', transition: 'background-color 150ms', opacity: disabled ? 0.38 : 1,
      }}>
      <div style={{
        position: 'absolute', top: '50%', left: checked ? '36px' : '14px',
        width: checked ? '24px' : '16px', height: checked ? '24px' : '16px', borderRadius: '50%',
        transform: 'translate(-50%, -50%)', background: checked ? colors.onPrimary : outline,
        transition: 'left 150ms, width 150ms, height 150ms',
      }} />
    </div>
  )
}

/** Material 3 OutlinedTextField with a floating label or a placeholder, and supporting text below. */
export function OutlinedTextField({ value, onChange, label, placeholder, error, supporting, autoFocus, multiline, inputMode,
  autoCapitalize, type, selectAll, onEnter, style, trailing }: {
  value: string
  onChange: (v: string) => void
  label?: string
  placeholder?: string
  error?: boolean
  supporting?: ComponentChildren
  autoFocus?: boolean
  multiline?: boolean
  inputMode?: 'text' | 'url' | 'numeric' | 'decimal'
  autoCapitalize?: 'words' | 'sentences' | 'characters' | 'off'
  type?: string
  selectAll?: boolean
  onEnter?: () => void
  style?: CSSProperties
  trailing?: ComponentChildren
}) {
  const { colors } = useTheme()
  const [focused, setFocused] = useState(false)
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  useEffect(() => {
    if (autoFocus && ref.current) {
      ref.current.focus()
      const n = ref.current.value.length
      if (selectAll) ref.current.select()
      else ref.current.setSelectionRange(n, n)
    }
  }, [])
  const floated = focused || value.length > 0
  // Android's theme sets M3's outline role to the divider colour.
  const border = error ? Brand.Delete : focused ? colors.primary : colors.divider
  // One element type or the other; typed loosely so the shared props fit both.
  const Tag = (multiline ? 'textarea' : 'input') as unknown as (p: Record<string, unknown>) => preact.JSX.Element
  return (
    <div style={{ width: '100%', ...style }}>
      <div style={{
        position: 'relative', minHeight: '56px', borderRadius: '4px', boxSizing: 'border-box',
        boxShadow: `inset 0 0 0 ${focused || error ? 2 : 1}px ${border}`, display: 'flex', alignItems: 'center',
      }}>
        {label && (
          <label style={text(floated ? 12 : 16, 400, error ? Brand.Delete : focused ? colors.primary : colors.onSurfaceVariant, {
            position: 'absolute', left: '12px', top: floated ? '-8px' : '16px', padding: '0 4px', lineHeight: '16px',
            background: floated ? colors.surfaceHigh : 'transparent', transition: 'all 150ms', pointerEvents: 'none',
          })}>{label}</label>
        )}
        <Tag ref={ref} value={value} type={type ?? 'text'} inputMode={inputMode} autoCapitalize={autoCapitalize}
          placeholder={floated || !label ? placeholder : undefined} rows={multiline ? 3 : undefined}
          onInput={(e: Event) => onChange((e.target as HTMLInputElement).value)}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onKeyDown={(e: KeyboardEvent) => { if (e.key === "Enter" && !multiline && onEnter) { e.preventDefault(); onEnter() } }}
          style={text(16, 400, colors.text0, {
            flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent', padding: '16px',
            resize: 'none', caretColor: colors.primary, lineHeight: '24px', letterSpacing: '0.5px',
          })} />
        {trailing}
      </div>
      {supporting != null && supporting !== false && (
        <div style={text(12, 400, error ? Brand.Delete : colors.onSurfaceVariant, { padding: '4px 16px 0', lineHeight: '16px' })}>{supporting}</div>
      )}
    </div>
  )
}

/** Material 3 DropdownMenu anchored to an element's rect. */
export function DropdownMenu({ anchor, onDismiss, children, alignEnd = true }: {
  anchor: DOMRect | null
  onDismiss: () => void
  children: ComponentChildren
  alignEnd?: boolean
}) {
  const { colors } = useTheme()
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useBackHandler(true, onDismiss)
  useLayoutEffect(() => {
    const el = box.current
    if (!el || !anchor) return
    const w = el.offsetWidth, h = el.offsetHeight
    const vw = window.innerWidth, vh = window.innerHeight
    // Aligned to the anchor's end, and kept on screen (flush to the edge, as on Android).
    let left = alignEnd ? anchor.right - w : anchor.left
    left = Math.max(0, Math.min(left, vw - w))
    let top = anchor.bottom
    if (top + h > vh - 8) top = Math.max(8, anchor.top - h)
    setPos({ left, top })
  }, [anchor])
  return (
    <Layer>
      <div style={{ position: 'fixed', inset: 0, zIndex: 110 }} onClick={onDismiss}>
        <div ref={box} class="menu-in" onClick={(e) => e.stopPropagation()} style={{
          position: 'fixed', left: (pos?.left ?? -9999) + 'px', top: (pos?.top ?? 0) + 'px',
          minWidth: '112px', maxWidth: '280px', background: colors.popup, borderRadius: '4px', padding: '8px 0',
          boxShadow: '0 3px 8px rgba(0,0,0,0.28)', maxHeight: 'calc(100dvh - 16px)', overflowY: 'auto',
        }}>{children}</div>
      </div>
    </Layer>
  )
}

export function DropdownMenuItem({ label, icon, onClick, color, disabled = false }: {
  label: string
  icon?: IconName
  onClick: () => void
  color?: string
  disabled?: boolean
}) {
  const { colors } = useTheme()
  return (
    <div class="rp" onClick={disabled ? undefined : onClick} style={{
      height: '48px', display: 'flex', alignItems: 'center', padding: '0 12px', gap: '12px', cursor: 'pointer',
      opacity: disabled ? 0.38 : 1, whiteSpace: 'nowrap',
    }}>
      {icon && <Icon name={icon} color={color ?? colors.onSurfaceVariant} />}
      <span style={text(14, 500, color ?? colors.text0, { letterSpacing: '0.1px', paddingRight: '12px' })}>{label}</span>
    </div>
  )
}

/** A clickable row inside a dialog (radio or checkbox options). */
export function OptionRow({ onClick, children, pad = 4 }: { onClick: () => void; children: ComponentChildren; pad?: number }) {
  return (
    <div class="rp" onClick={onClick} style={{ display: 'flex', alignItems: 'center', padding: `${pad}px 0`, cursor: 'pointer' }}>{children}</div>
  )
}

// ------------------------------------------------------------------ the app's dialogs (Dialogs.kt)

export function TextInputDialog({ title, initial = '', hint = 'Name', confirmLabel = 'OK', singleLine = true,
  filter = (s: string) => s, validate = async (s: string) => (s.trim() ? null : 'Give it a name'), onDismiss, onConfirm }: {
  title: string
  initial?: string
  hint?: string
  confirmLabel?: string
  singleLine?: boolean
  filter?: (s: string) => string
  validate?: (s: string) => Promise<string | null> | string | null
  onDismiss: () => void
  onConfirm: (v: string) => void
}) {
  const [value, setValue] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    Promise.resolve(validate(value)).then((e) => { if (live) setError(e) })
    return () => { live = false }
  }, [value])
  return (
    <AlertDialog onDismiss={onDismiss} title={title}
      confirm={<TextButton disabled={error != null} onClick={() => onConfirm(value)}>{confirmLabel}</TextButton>}
      dismiss={<TextButton onClick={onDismiss}>Cancel</TextButton>}>
      <OutlinedTextField value={value} onChange={(v) => setValue(filter(v))} placeholder={hint} autoFocus
        multiline={!singleLine} autoCapitalize={singleLine ? 'words' : 'sentences'}
        error={error != null && value.length > 0}
        supporting={error ? <span style={{ color: Brand.Delete }}>{error}</span> : ' '}
        onEnter={() => { if (error == null) onConfirm(value) }} />
    </AlertDialog>
  )
}

export function SingleChoiceDialog<T>({ title, options, selected, label, onDismiss, extraButton, onSelect }: {
  title: string
  options: T[]
  selected: T | null
  label: (t: T) => string
  onDismiss: () => void
  extraButton?: ComponentChildren
  onSelect: (t: T) => void
}) {
  const { colors } = useTheme()
  return (
    <AlertDialog onDismiss={onDismiss} title={title} confirm={extraButton}
      dismiss={<TextButton onClick={onDismiss}>Cancel</TextButton>}>
      <div class="dialog-list" style={{ maxHeight: '420px' }}>
        {options.map((o) => (
          <OptionRow onClick={() => onSelect(o)}>
            <RadioButton selected={o === selected} />
            <div style={{ width: '8px' }} />
            <span style={text(14, 400, colors.onSurfaceVariant, { letterSpacing: '0.25px' })}>{label(o)}</span>
          </OptionRow>
        ))}
      </div>
    </AlertDialog>
  )
}

export function ConfirmDialog({ title, text: body, confirmLabel, destructive = false, neutralLabel, onNeutral, onDismiss, onConfirm }: {
  title: string
  text?: string | null
  confirmLabel: string
  destructive?: boolean
  neutralLabel?: string
  onNeutral?: () => void
  onDismiss: () => void
  onConfirm: () => void
}) {
  return (
    <AlertDialog onDismiss={onDismiss} title={title}
      confirm={<>
        {neutralLabel && <TextButton onClick={() => onNeutral?.()}>{neutralLabel}</TextButton>}
        <TextButton onClick={onConfirm} color={destructive ? Brand.Delete : undefined}>{confirmLabel}</TextButton>
      </>}
      dismiss={<TextButton onClick={onDismiss}>Cancel</TextButton>}>
      {body ?? null}
    </AlertDialog>
  )
}

/** Multi-choice dialog used for bundles. */
export function MultiChoiceDialog({ title, options, checked, onToggle, onDismiss, buttons }: {
  title: string
  options: string[]
  checked: boolean[]
  onToggle: (i: number) => void
  onDismiss: () => void
  buttons: ComponentChildren
}) {
  const { colors } = useTheme()
  return (
    <AlertDialog onDismiss={onDismiss} title={title}
      confirm={<div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>{buttons}</div>}>
      <div class="dialog-list" style={{ maxHeight: '380px' }}>
        {options.map((o, i) => (
          <OptionRow pad={2} onClick={() => onToggle(i)}>
            <Checkbox checked={checked[i]} />
            <div style={{ width: '8px' }} />
            <span style={text(14, 400, colors.onSurfaceVariant, { letterSpacing: '0.25px' })}>{o}</span>
          </OptionRow>
        ))}
        <div style={{ height: '4px' }} />
      </div>
    </AlertDialog>
  )
}

const ALL_SORTS: SortMethod[] = ['CATEGORY', 'NEWER', 'OLDER', 'ALPHA', 'MANUAL']

/** "Sort by". */
export function SortDialog({ current, options = ALL_SORTS, onDismiss, onSelect }: {
  current: SortMethod
  options?: SortMethod[]
  onDismiss: () => void
  onSelect: (s: SortMethod) => void
}) {
  return <SingleChoiceDialog title="Sort by" options={options} selected={current} label={(s) => SortMethodLabels[s]} onDismiss={onDismiss} onSelect={onSelect} />
}
