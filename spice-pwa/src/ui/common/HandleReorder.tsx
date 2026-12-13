// Drag-handle reordering, like sh.calvin.reorderable's `Modifier.draggableHandle()`: dragging the handle (no hold
// needed) moves its row, rows (headers included) shuffle past, and the list auto-scrolls near its edges. A tap on the
// handle passes through to the row as an ordinary click. Unlike `ReorderList` (hold anywhere on the row, used by
// the main screen), only the handle starts a drag, so the rest of the row scrolls the list as usual.
import type { ComponentChildren, CSSProperties } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Row } from './sections'

type Entry<T> = Extract<Row<T>, { kind: 'entry' }>
type Header<T> = Extract<Row<T>, { kind: 'header' }>

/** Spread onto the handle element. */
export interface DragHandleProps {
  onPointerDown: (e: PointerEvent) => void
  onPointerMove: (e: PointerEvent) => void
  onPointerUp: (e: PointerEvent) => void
  onPointerCancel: (e: PointerEvent) => void
  onClickCapture: (e: Event) => void
  style: CSSProperties
}

/** Movement before a press on the handle becomes a drag (Compose's touch slop is 8dp). */
const SLOP = 8

export function HandleReorderList<T>({ rows, scroller, header, entry, onDrop, onDragStart }: {
  rows: Row<T>[]
  scroller: { current: HTMLElement | null }
  header?: (r: Header<T>) => ComponentChildren
  /** Spread `handle` onto the row's drag handle; a row that can't be dragged just doesn't use it. */
  entry: (r: Entry<T>, handle: DragHandleProps, dragging: boolean) => ComponentChildren
  /** The rearranged rows and the moved row's key; only called when the row actually moved. */
  onDrop: (local: Row<T>[], key: string) => void
  onDragStart?: (key: string) => void
}) {
  const [local, setLocal] = useState(rows)
  const [drag, setDrag] = useState<{ key: string; dy: number } | null>(null)
  const st = useRef<{
    key: string; pointer: number; x0: number; startY: number; lastY: number; base: number; scroll0: number; raf: number
    dragging: boolean
  } | null>(null)
  const swallowClick = useRef(false)
  const container = useRef<HTMLDivElement>(null)
  const localRef = useRef(local)
  localRef.current = local
  const rowsRef = useRef(rows)
  rowsRef.current = rows

  // New data replaces the local order, except mid-drag (LaunchedEffect(list) { local = list }).
  useEffect(() => { if (!st.current?.dragging) setLocal(rows) }, [rows])
  useEffect(() => () => { if (st.current) cancelAnimationFrame(st.current.raf) }, [])

  const el = (key: string) => container.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ?? null

  const step = () => {
    const s = st.current
    if (!s || !s.dragging) return
    const sc = scroller.current
    if (sc) {
      const r = sc.getBoundingClientRect()
      const edge = 64
      const v = s.lastY < r.top + edge ? -(r.top + edge - s.lastY) / 4 : s.lastY > r.bottom - edge ? (s.lastY - (r.bottom - edge)) / 4 : 0
      if (v) sc.scrollTop += v
    }
    const scrollDelta = (sc?.scrollTop ?? 0) - s.scroll0
    let dy = s.lastY - s.startY + scrollDelta - s.base
    const list = localRef.current
    const i = list.findIndex((r) => r.key === s.key)
    if (i >= 0) {
      const below = list[i + 1]
      const above = list[i - 1]
      const be = below && el(below.key)
      const ae = above && el(above.key)
      if (be && dy > be.offsetHeight / 2) {
        const next = [...list]
        next.splice(i, 1)
        next.splice(i + 1, 0, list[i])
        s.base += be.offsetHeight
        dy -= be.offsetHeight
        localRef.current = next
        setLocal(next)
      } else if (ae && dy < -ae.offsetHeight / 2) {
        const next = [...list]
        next.splice(i, 1)
        next.splice(i - 1, 0, list[i])
        s.base -= ae.offsetHeight
        dy += ae.offsetHeight
        localRef.current = next
        setLocal(next)
      }
    }
    setDrag({ key: s.key, dy })
    s.raf = requestAnimationFrame(step)
  }

  const finish = (e: PointerEvent, cancelled: boolean) => {
    const s = st.current
    if (!s || s.pointer !== e.pointerId) return
    st.current = null
    if (!s.dragging) return
    cancelAnimationFrame(s.raf)
    setDrag(null)
    swallowClick.current = true
    if (cancelled) { setLocal(rowsRef.current); return }
    const now = localRef.current
    const moved = now.findIndex((x) => x.key === s.key) !== rowsRef.current.findIndex((x) => x.key === s.key)
    if (moved) onDrop(now, s.key)
  }

  const handle = (r: Entry<T>): DragHandleProps => ({
    onPointerDown: (e) => {
      if (e.button > 0 || st.current) return
      swallowClick.current = false
      try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) } catch { /* pointer gone */ }
      st.current = {
        key: r.key, pointer: e.pointerId, x0: e.clientX, startY: e.clientY, lastY: e.clientY, base: 0,
        scroll0: scroller.current?.scrollTop ?? 0, raf: 0, dragging: false,
      }
    },
    onPointerMove: (e) => {
      const s = st.current
      if (!s || s.pointer !== e.pointerId) return
      s.lastY = e.clientY
      if (!s.dragging && Math.hypot(e.clientX - s.x0, e.clientY - s.startY) > SLOP) {
        s.dragging = true
        s.scroll0 = scroller.current?.scrollTop ?? 0
        onDragStart?.(s.key)
        setDrag({ key: s.key, dy: 0 })
        s.raf = requestAnimationFrame(step)
      }
      if (s.dragging) e.preventDefault()
    },
    onPointerUp: (e) => finish(e, false),
    onPointerCancel: (e) => finish(e, true),
    onClickCapture: (e) => {
      if (swallowClick.current) {
        swallowClick.current = false
        e.stopPropagation()
        e.preventDefault()
      }
    },
    style: { touchAction: 'none' },
  })

  return (
    <div ref={container}>
      {local.map((r) => (
        <div key={r.key} data-key={r.key} class={r.kind === 'header' ? 'sticky-wrap' : undefined}
          style={drag?.key === r.key
            ? { transform: `translateY(${drag.dy}px)`, position: 'relative', zIndex: 6 }
            : r.kind === 'header' ? undefined : { position: 'relative' }}>
          {r.kind === 'header' ? header?.(r) : entry(r, handle(r), drag?.key === r.key)}
        </div>
      ))}
    </div>
  )
}

/** Plain rows for a flat list (no headers), keyed by id. */
export function flatRows<T>(items: readonly T[], key: (t: T) => string): Row<T>[] {
  return items.map((v) => ({ kind: 'entry', key: key(v), value: v, categoryId: '' }))
}
