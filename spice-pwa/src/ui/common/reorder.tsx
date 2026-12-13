// Hold-to-drag reordering for a sectioned list, like sh.calvin.reorderable + HoldToDrag in the Android app:
// tap → the row's own click; hold (500ms) then move → drag, rows (headers included) shuffle past; hold and release without moving
// → onHeldWithoutMoving (starts multi-selection). The list auto-scrolls near its edges while dragging.
import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Row } from './sections'

type Entry<T> = Extract<Row<T>, { kind: 'entry' }>
type Header<T> = Extract<Row<T>, { kind: 'header' }>

export function ReorderList<T>({ rows, enabled, scroller, header, entry, onHeldWithoutMoving, onDrop }: {
  rows: Row<T>[]
  enabled: boolean
  scroller: { current: HTMLElement | null }
  header: (r: Header<T>) => ComponentChildren
  entry: (r: Entry<T>, dragHandle: Record<string, unknown> | undefined, dragging: boolean) => ComponentChildren
  onHeldWithoutMoving: (r: Entry<T>) => void
  /** Called with the rearranged rows and the moved row's key. */
  onDrop: (local: Row<T>[], key: string) => void
}) {
  const [local, setLocal] = useState(rows)
  const [drag, setDrag] = useState<{ key: string; dy: number } | null>(null)
  const st = useRef<{
    key: string; pointer: number; startY: number; lastY: number; base: number; moved: boolean; scroll0: number; raf: number
  } | null>(null)
  const pending = useRef<{ timer: number; x: number; y: number; key: string; pointer: number } | null>(null)
  const container = useRef<HTMLDivElement>(null)
  const localRef = useRef(local)
  localRef.current = local

  // New data from the database replaces the local order, except mid-drag.
  useEffect(() => { if (!st.current) setLocal(rows) }, [rows])

  const el = (key: string) => container.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ?? null

  const step = () => {
    const s = st.current
    if (!s) return
    const sc = scroller.current
    // Auto-scroll near the edges.
    if (sc) {
      const r = sc.getBoundingClientRect()
      const edge = 64
      const v = s.lastY < r.top + edge ? -(r.top + edge - s.lastY) / 4 : s.lastY > r.bottom - edge ? (s.lastY - (r.bottom - edge)) / 4 : 0
      if (v) sc.scrollTop += v
    }
    const scrollDelta = (sc?.scrollTop ?? 0) - s.scroll0
    let dy = s.lastY - s.startY + scrollDelta - s.base
    // Swap with a neighbour once the dragged row's centre passes the neighbour's centre.
    const list = localRef.current
    const i = list.findIndex((r) => r.key === s.key)
    const me = el(s.key)
    if (me && i >= 0) {
      const h = me.offsetHeight
      const below = list[i + 1]
      const above = list[i - 1]
      const be = below && el(below.key)
      const ae = above && el(above.key)
      if (be && dy > be.offsetHeight / 2 + 0) {
        const next = [...list]
        next.splice(i, 1)
        next.splice(i + 1, 0, list[i])
        s.base += be.offsetHeight
        dy -= be.offsetHeight
        s.moved = true
        setLocal(next)
      } else if (ae && i > 0 && dy < -ae.offsetHeight / 2) {
        const next = [...list]
        next.splice(i, 1)
        next.splice(i - 1, 0, list[i])
        s.base -= ae.offsetHeight
        dy += ae.offsetHeight
        s.moved = true
        setLocal(next)
      }
      void h
    }
    if (Math.abs(s.lastY - s.startY) > 4) s.moved = s.moved || Math.abs(dy) > 4
    setDrag({ key: s.key, dy })
    s.raf = requestAnimationFrame(step)
  }

  const handlers = (r: Entry<T>): Record<string, unknown> => ({
    onPointerDown: (e: PointerEvent) => {
      if (e.button > 0) return
      const target = e.currentTarget as HTMLElement
      const p = { timer: 0, x: e.clientX, y: e.clientY, key: r.key, pointer: e.pointerId }
      p.timer = window.setTimeout(() => {
        pending.current = null
        navigator.vibrate?.(15)
        try { target.setPointerCapture(p.pointer) } catch { /* pointer gone */ }
        st.current = { key: r.key, pointer: p.pointer, startY: p.y, lastY: p.y, base: 0, moved: false, scroll0: scroller.current?.scrollTop ?? 0, raf: 0 }
        setDrag({ key: r.key, dy: 0 })
        st.current.raf = requestAnimationFrame(step)
      }, 500)
      pending.current = p
    },
    onPointerMove: (e: PointerEvent) => {
      const p = pending.current
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) {
        clearTimeout(p.timer)
        pending.current = null
      }
      const s = st.current
      if (s && s.pointer === e.pointerId) {
        s.lastY = e.clientY
        e.preventDefault()
      }
    },
    onPointerUp: (e: PointerEvent) => finish(e, r),
    onPointerCancel: (e: PointerEvent) => finish(e, r, true),
    onContextMenu: (e: Event) => e.preventDefault(),
    // Taps arrive as an ordinary click (the row handles it); swallow the click that follows a hold.
    onClick: (e: Event) => {
      if (held.current) {
        held.current = false
        e.preventDefault()
      }
    },
    style: { touchAction: drag ? 'none' : 'pan-y' },
  })

  const held = useRef(false)
  const finish = (e: PointerEvent, r: Entry<T>, cancelled = false) => {
    const p = pending.current
    if (p) {
      clearTimeout(p.timer)
      pending.current = null
      held.current = false
      return
    }
    const s = st.current
    if (!s || s.pointer !== e.pointerId) return
    cancelAnimationFrame(s.raf)
    st.current = null
    setDrag(null)
    held.current = true
    if (cancelled) { setLocal(rows); return }
    const moved = localRef.current.findIndex((x) => x.key === s.key) !== rows.findIndex((x) => x.key === s.key)
    if (!moved) onHeldWithoutMoving(r)
    else onDrop(localRef.current, s.key)
  }

  return (
    <div ref={container}>
      {local.map((r) => (
        <div key={r.key} data-key={r.key} class={r.kind === 'header' ? 'sticky-wrap' : undefined}
          style={drag?.key === r.key ? { transform: `translateY(${drag.dy}px)`, position: 'relative', zIndex: 6 } : r.kind === 'header' ? undefined : { position: 'relative' }}>
          {r.kind === 'header'
            ? header(r)
            : entry(r, enabled ? handlers(r) : undefined, drag?.key === r.key)}
        </div>
      ))}
    </div>
  )
}
