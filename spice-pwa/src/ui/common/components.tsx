// Shared widgets, matching ui/common/Components.kt and Bars.kt.
import type { ComponentChildren, CSSProperties } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icons, type IconName } from '../icons'
import { Brand, FONT, lerp, statusBar, toolbar, useSp, useTheme, withAlpha } from '../theme'
import { editOrigin } from './editOrigin'
import { shortenLinks } from './links'

export function Icon({ name, size = 24, color = 'currentColor', flip = false, style }: {
  name: IconName
  size?: number
  color?: string
  flip?: boolean
  style?: CSSProperties
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color} aria-hidden="true"
      style={{ flex: 'none', display: 'block', transform: flip ? 'scaleX(-1)' : undefined, ...style }}>
      {Icons[name].map((d) => <path d={d} />)}
    </svg>
  )
}

/** Material 3 IconButton: a 48dp touch target with a 40dp ripple. */
export function IconButton({ icon, label, onClick, color = '#FFFFFF', size = 24, disabled = false }: {
  icon: IconName
  label: string
  onClick: () => void
  color?: string
  size?: number
  disabled?: boolean
}) {
  return (
    <button class="icon-btn" aria-label={label} title={label} disabled={disabled}
      onClick={(e) => { e.stopPropagation(); onClick() }} style={{ color, opacity: disabled ? 0.38 : 1 }}>
      <Icon name={icon} size={size} />
    </button>
  )
}

/**
 * Chrome lays Roboto out about 1.35% wider than Android's text renderer does with the same font, which would wrap
 * lines at different words. A matching sliver of negative letter spacing evens it out.
 */
export const TRACKING = '-0.0058em'

export function text(size: number, weight: number, color: string, extra?: CSSProperties): CSSProperties {
  const ls = extra?.letterSpacing
  // An explicit style replaces whatever it sits in, as in Compose: the font's own line height unless one is given
  // (a dialog's 20px body line height must not leak into smaller text inside it).
  return {
    fontFamily: FONT, fontSize: size + 'px', fontWeight: weight, color, lineHeight: 'normal', ...extra,
    letterSpacing: ls == null ? TRACKING : `calc(${typeof ls === 'number' ? ls + 'px' : ls} + ${TRACKING})`,
  }
}

/**
 * Keeps the browser's status bar colour in step with the topmost screen (installed PWAs use theme-color). Screens
 * stack: when one closes, the colour of the one below comes back.
 */
const barStack: { id: number; color: string }[] = []
let barIds = 0
function applyBar() {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.appendChild(meta)
  }
  const top = barStack[barStack.length - 1]
  if (top) meta.content = top.color
}
/** While mounted, dims the status bar like a dialog's window dim (the colour underneath, `amount` towards black). */
export function useStatusBarDim(amount: number) {
  const [base] = useState(() => barStack[barStack.length - 1]?.color ?? '#000000')
  useStatusBar(lerp(base, '#000000', amount))
}

export function useStatusBar(color: string) {
  const id = useRef(0)
  useEffect(() => {
    id.current = ++barIds
    barStack.push({ id: id.current, color })
    applyBar()
    return () => {
      const i = barStack.findIndex((e) => e.id === id.current)
      if (i >= 0) barStack.splice(i, 1)
      applyBar()
    }
  }, [])
  useEffect(() => {
    const e = barStack.find((x) => x.id === id.current)
    if (e) {
      e.color = color
      applyBar()
    }
  }, [color])
}

/** Coloured top bar, 56dp, with the status bar colour following it. */
export function TopBar({ title, color, onBack, nav, actions, elevation = true }: {
  title: string
  color: string
  onBack?: (() => void) | null
  nav?: ComponentChildren
  actions?: ComponentChildren
  elevation?: boolean
}) {
  const { colors } = useTheme()
  const bar = toolbar(color, colors)
  useStatusBar(statusBar(bar, colors))
  return (
    <div style={{
      // Not raised above the content: like Compose, the shadow shows only where what's below is transparent.
      background: bar, transition: 'background-color 300ms', flex: 'none',
      boxShadow: elevation ? '0 2px 4px rgba(0,0,0,0.25)' : undefined,
      paddingTop: 'env(safe-area-inset-top)',
    }}>
      <div style={{ height: '56px', display: 'flex', alignItems: 'center' }}>
        {nav ?? (onBack ? <IconButton icon="ArrowBack" label="Back" onClick={onBack} /> : <div style={{ width: '16px' }} />)}
        <div style={text(20, 500, '#FFFFFF', {
          flex: 1, paddingLeft: '8px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        })}>{title}</div>
        {actions}
      </div>
    </div>
  )
}

/** Coloured tile with the item's first letter. Selected → grey tile with ✓. */
export function LetterCircle({ name, color, size = 40, selected = false, fontSize = 26, refCb }: {
  name: string
  color: string
  size?: number
  selected?: boolean
  fontSize?: number
  refCb?: (el: HTMLDivElement | null) => void
}) {
  const ch = name.trim()[0]?.toUpperCase() ?? '?'
  return (
    <div ref={refCb} style={{
      width: size + 'px', height: size + 'px', borderRadius: size * 0.3 + 'px', flex: 'none',
      background: selected ? '#4F4F4F' : color, display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      {selected
        ? <Icon name="Check" size={size * 0.55} color="#FFFFFF" />
        : <span style={text(fontSize * 0.78, 500, '#FFFFFF', { lineHeight: 1 })}>{ch}</span>}
    </div>
  )
}

export function SectionHeader({ title }: { title: string }) {
  const { colors } = useTheme()
  const sp = useSp()
  return (
    <div style={{
      background: colors.listBg, height: '36px', padding: '8px 0 0 16px', boxSizing: 'border-box',
      display: 'flex', alignItems: 'center',
    }}>
      <span style={text(sp(13), 600, colors.text2)}>{title}</span>
    </div>
  )
}

/** One side of a swipe: what is revealed and what happens. */
export interface SwipeAction {
  color: string
  icon: IconName
  flipIcon?: boolean
}
export type SwipeDir = 'LEFT' | 'RIGHT'

/** Lets a row's ✓ badge run the full swipe animation. */
export interface SwipeHandle {
  commit(dir: SwipeDir): void
}

/**
 * Swipeable row: commit at ¼ width or a fling; card slides off (200ms), then the row collapses (200ms),
 * then onSwiped fires. Cancelled drags snap back in 100ms. Vertical drags scroll the list as usual.
 */
export function SwipeRow({ left, right, onSwiped, enabled = true, handle, children }: {
  left: SwipeAction | null
  right: SwipeAction | null
  onSwiped: (dir: SwipeDir) => void
  enabled?: boolean
  handle?: (h: SwipeHandle | null) => void
  children: ComponentChildren
}) {
  const outer = useRef<HTMLDivElement>(null)
  const [x, setX] = useState(0)
  const [anim, setAnim] = useState<string | null>(null)
  const [height, setHeight] = useState<number | null>(null)
  const committing = useRef(false)
  const cb = useRef(onSwiped)
  cb.current = onSwiped

  const commit = (dir: SwipeDir) => {
    if (committing.current || !outer.current) return
    committing.current = true
    const w = outer.current.offsetWidth
    const h = outer.current.offsetHeight
    setAnim('transform 200ms cubic-bezier(0,0,0.2,1)')
    setX(dir === 'RIGHT' ? w : -w)
    setTimeout(() => {
      setHeight(h)
      requestAnimationFrame(() => requestAnimationFrame(() => setHeight(0)))
      setTimeout(() => cb.current(dir), 225)
    }, 200)
  }
  useEffect(() => {
    handle?.({ commit })
    return () => handle?.(null)
  }, [])

  // Drag tracking (pointer events; touch-action: pan-y leaves vertical scrolling to the browser).
  const drag = useRef<{ id: number; x0: number; y0: number; started: boolean; samples: [number, number][]; crossed: boolean } | null>(null)
  const onDown = (e: PointerEvent) => {
    if (!enabled || committing.current || e.button > 0) return
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, started: false, samples: [[e.timeStamp, e.clientX]], crossed: false }
  }
  const onMove = (e: PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId || committing.current) return
    const dx = e.clientX - d.x0, dy = e.clientY - d.y0
    if (!d.started) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag.current = null; return }
      if (Math.abs(dx) < 10) return
      d.started = true
      outer.current?.setPointerCapture(e.pointerId)
      setAnim(null)
    }
    d.samples.push([e.timeStamp, e.clientX])
    if (d.samples.length > 6) d.samples.shift()
    let nx = dx
    if (nx > 0 && !right) nx = 0
    if (nx < 0 && !left) nx = 0
    const w = outer.current?.offsetWidth ?? 1
    const crossed = Math.abs(nx) >= w / 4
    if (crossed && !d.crossed) navigator.vibrate?.(8)
    d.crossed = crossed
    setX(nx)
  }
  const onUp = (e: PointerEvent) => {
    const d = drag.current
    drag.current = null
    if (!d || d.id !== e.pointerId || !d.started) return
    const w = outer.current?.offsetWidth ?? 1
    const [t0, x0] = d.samples[0]
    const [t1, x1] = d.samples[d.samples.length - 1]
    const v = t1 > t0 ? ((x1 - x0) / (t1 - t0)) * 1000 : 0
    const fling = Math.abs(v) > 400 && (v > 0) === (x > 0)
    if (x !== 0 && (Math.abs(x) >= w / 4 || fling)) commit(x > 0 ? 'RIGHT' : 'LEFT')
    else {
      setAnim('transform 100ms')
      setX(0)
    }
  }
  const action = x > 0 ? right : x < 0 ? left : null
  return (
    <div ref={outer} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onClickCapture={(e) => { if (x !== 0) { e.stopPropagation(); e.preventDefault() } }}
      style={{
        position: 'relative', overflow: 'hidden', touchAction: 'pan-y',
        height: height == null ? undefined : height + 'px',
        transition: height == null ? undefined : 'height 200ms cubic-bezier(0.4,0,1,1)',
      }}>
      {action && (
        <div style={{
          position: 'absolute', inset: 0, background: action.color, display: 'flex', alignItems: 'center',
          justifyContent: x > 0 ? 'flex-start' : 'flex-end', padding: '0 20px',
        }}>
          <Icon name={action.icon} color="#FFFFFF" flip={action.flipIcon} />
        </div>
      )}
      <div style={{ transform: `translateX(${x}px)`, transition: anim ?? undefined, position: 'relative' }}>{children}</div>
    </div>
  )
}

/** Long press (500ms, little movement) without breaking taps or scrolling. */
export function useLongPress(onLong: (() => void) | null | undefined, onTap: () => void) {
  const t = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null)
  const cancel = () => { if (t.current) clearTimeout(t.current.timer) }
  return {
    onPointerDown: (e: PointerEvent) => {
      if (e.button > 0) return
      cancel()
      const s = { timer: 0, x: e.clientX, y: e.clientY, fired: false }
      if (onLong) s.timer = window.setTimeout(() => { s.fired = true; navigator.vibrate?.(15); onLong() }, 500)
      t.current = s
    },
    onPointerMove: (e: PointerEvent) => {
      const s = t.current
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) { cancel(); t.current = null }
    },
    onPointerUp: () => cancel(),
    onPointerCancel: () => { cancel(); t.current = null },
    onContextMenu: (e: Event) => e.preventDefault(),
    onClick: () => {
      const s = t.current
      t.current = null
      if (s?.fired) return
      onTap()
    },
  }
}

/** 66dp item row. */
export function ItemRowContent({ title, extra, subtitle, color, selected, onClick, onLongClick, trailing, originKey, dragHandle }: {
  title: string
  extra?: string | null
  subtitle: string
  color: string
  selected: boolean
  onClick: () => void
  onLongClick?: (() => void) | null
  trailing?: ComponentChildren
  /** The item's id, so Item Edit can fly its icon back to this row even after the row has moved. */
  originKey?: string
  /** Pointer handlers from a reorder list (hold to drag), used instead of the long press. */
  dragHandle?: Record<string, unknown>
}) {
  const { colors } = useTheme()
  const sp = useSp()
  const circle = useRef<HTMLDivElement | null>(null)
  const tap = () => {
    editOrigin.rect = circle.current?.getBoundingClientRect() ?? null
    onClick()
  }
  const press = useLongPress(onLongClick, tap)
  useLayoutEffect(() => {
    if (!originKey) return
    const update = () => { if (circle.current) editOrigin.live.set(originKey, circle.current.getBoundingClientRect()) }
    update()
    return () => { editOrigin.live.delete(originKey) }
  })
  return (
    <div style={{ background: colors.row }}>
      <div class="rp" {...(dragHandle ? {
        ...dragHandle,
        onClick: (e: Event) => {
          (dragHandle.onClick as (e: Event) => void)(e)
          if (!e.defaultPrevented) tap()
        },
      } : press)}
        style={{ height: '66px', display: 'flex', alignItems: 'center', cursor: 'pointer', userSelect: 'none' }}>
        <div style={{ width: '16px', flex: 'none' }} />
        <LetterCircle name={title} color={color} selected={selected} refCb={(el) => { circle.current = el }} />
        <div style={{ width: '16px', flex: 'none' }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', minWidth: 0 }}>
            <span style={text(sp(15), 400, colors.text0, { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{title}</span>
            {extra ? <span style={text(sp(12), 400, colors.text3, { whiteSpace: 'nowrap', flex: 'none' })}>&nbsp;({extra})</span> : null}
          </div>
          {subtitle && (
            <div style={text(sp(12), 400, colors.text2, { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{subtitle}</div>
          )}
        </div>
        {trailing ?? <div style={{ width: '16px', flex: 'none' }} />}
      </div>
      <div style={{ height: '1px', background: withAlpha(colors.divider, 0.6) }} />
    </div>
  )
}

/** "<amt> <unit> - <notes>", with any web address in the notes shown as just its site. */
export function itemSubtitle(amountText: string, notes: string): string {
  const n = shortenLinks(notes)
  if (amountText && n) return `${amountText} - ${n}`
  return amountText || n
}

/**
 * On a row whose notes have a web address: a link icon that opens the first address in a new tab, instead of opening
 * the item. Sits left of the tick (or padlock): 40px wide, so the icons are 48px apart and the boundary between the
 * two tap areas is nearer the link than the tick.
 */
export function LinkBadge({ url }: { url: string }) {
  return (
    <div role="link" aria-label="Open link" onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); window.open(url, '_blank', 'noopener,noreferrer') }}
      style={{ width: '40px', height: '66px', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none', cursor: 'pointer' }}>
      <Icon name="Link" size={22} color={Brand.FabAdd} />
    </div>
  )
}

/** Teal ✓ badge on to-buy rows. */
export function CheckBadge({ onClick }: { onClick: () => void }) {
  return (
    <div onClick={(e) => { e.stopPropagation(); onClick() }} onPointerDown={(e) => e.stopPropagation()}
      style={{ width: '56px', height: '66px', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none', cursor: 'pointer' }}>
      <div style={{ width: '17px', height: '17px', borderRadius: '50%', background: Brand.CheckBadge, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="Check" size={12} color="#FFFFFF" />
      </div>
    </div>
  )
}

/**
 * In place of the tick on an item from a list shared with you read-only: a quiet padlock, not a button. Shown on
 * every tab, whether or not the tick is.
 */
export function PadlockBadge() {
  const { colors } = useTheme()
  return (
    <div aria-label="Read only" style={{ width: '56px', height: '66px', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
      <Icon name="LockOutlined" size={16} color={withAlpha(colors.text3, 0.55)} />
    </div>
  )
}

/** Full-bleed coloured empty state. */
export function EmptyState({ color, icon, title, body, height }: {
  color: string
  icon: IconName
  title: string
  body: string
  height?: string
}) {
  const { colors } = useTheme()
  const sp = useSp()
  return (
    <div style={{
      background: colors.emptyOverride ?? color, height: height ?? '100%', width: '100%',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '0 55px' }}>
        <div style={{
          width: '96px', height: '96px', borderRadius: '28.8px', background: 'rgba(255,255,255,0.16)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <Icon name={icon} size={48} color="#FFFFFF" />
        </div>
        <div style={{ height: '20px' }} />
        <div style={text(sp(20), 600, '#FFFFFF')}>{title}</div>
        <div style={{ height: '8px' }} />
        <div style={text(sp(15), 400, 'rgba(255,255,255,0.85)', { textAlign: 'center', lineHeight: 1.2 })}>{body}</div>
      </div>
    </div>
  )
}

/** #2F2F2F snackbar with a bold teal action. */
export function Snackbar({ message, action, onAction }: { message: string; action?: string | null; onAction?: () => void }) {
  return (
    <div style={{
      background: Brand.Snackbar, height: '48px', display: 'flex', alignItems: 'center', padding: '0 8px 0 24px',
      boxSizing: 'border-box',
    }}>
      <div style={text(14, 400, '#FFFFFF', { flex: 1, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' })}>{message}</div>
      {action && (
        <button class="text-btn" onClick={onAction} style={text(14, 700, Brand.SnackbarAction)}>{action}</button>
      )}
    </div>
  )
}
