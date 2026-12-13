// Bundle contents (ui/bundles/BundleDetailScreen.kt).
import { useMemo, useRef, useState } from 'preact/hooks'
import type { SpiceApp } from '../../app'
import type { BundleItemView, CatalogView } from '../../data/repository'
import type { ShoppingList } from '../../data/entities'
import { Units } from '../../data/entities'
import { nameKey } from '../../data/hlc'
import type { SortMethod } from '../../data/settings'
import type { Navigator } from '../nav'
import { Brand, useTheme } from '../theme'
import {
  EmptyState, IconButton, ItemRowContent, SectionHeader, SwipeRow, TopBar, itemSubtitle, type SwipeAction,
} from '../common/components'
import { ConfirmDialog, DropdownMenu, DropdownMenuItem, SingleChoiceDialog, SortDialog } from '../common/dialogs'
import { useBackHandler } from '../common/back'
import { useObservable } from '../common/hooks'
import { useLoaded } from '../common/useLoaded'
import { sectioned, type Row } from '../common/sections'
import { categoryColor } from '../common/palette'
import { editOrigin } from '../common/editOrigin'
import { HandleReorderList, type DragHandleProps } from '../common/HandleReorder'
import { showSpiceSnackbar, useSnackbarHost } from '../common/SnackbarHost'
import { AddBox, voiceInput } from '../main/AddBox'
import { MorphFab, type FabMode } from '../main/MainScreen'
import type { Suggestion } from '../main/mainModel'

type Entry = Extract<Row<BundleItemView>, { kind: 'entry' }>
type Header = Extract<Row<BundleItemView>, { kind: 'header' }>

const RIGHT: SwipeAction = { color: Brand.Teal, icon: 'Undo' }
const LEFT: SwipeAction = { color: Brand.Delete, icon: 'Delete' }

export function BundleDetailRoute({ nav, app, id: bundleId }: { nav: Navigator; app: SpiceApp; id: string }) {
  const repo = app.repo
  const { colors } = useTheme()
  const settings = useObservable(app.settings.settings)
  const bundle = useObservable(useMemo(() => repo.observeBundle(bundleId), [repo, bundleId]))
  const items = useLoaded(useMemo(() => repo.observeBundleItems(bundleId), [repo, bundleId]))
  const lists = useObservable(useMemo(() => repo.observeLists(), [repo]))
  const catalog = useObservable(useMemo(() => repo.observeCatalog(), [repo]))
  const snackbar = useSnackbarHost()
  const scroller = useRef<HTMLDivElement>(null)
  const moreRef = useRef<HTMLDivElement>(null)

  const [menu, setMenu] = useState<DOMRect | null>(null)
  const [showSort, setShowSort] = useState(false)
  // Bumped when a swipe is cancelled from a dialog, so the collapsed row resets.
  const [swipeEpoch, setSwipeEpoch] = useState(0)
  const [pickList, setPickList] = useState<BundleItemView | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [addText, setAddText] = useState('')
  const [removeCatalog, setRemoveCatalog] = useState<Extract<Suggestion, { kind: 'catalog' }> | null>(null)
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set())
  const [confirmDelete, setConfirmDelete] = useState(false)
  const voice = useMemo(() => voiceInput((t) => setAddText(t)), [])

  const toast = (msg: string, onUndo: (() => void) | null = null) => showSpiceSnackbar(snackbar, msg, onUndo)

  const addToList = async (v: BundleItemView, list: ShoppingList) => {
    const i = v.item
    const [, undo] = await repo.addItem(list.id, 'BUY', i.name, settings.mergeExisting, bundle?.name ?? null, i.amount, i.unit, i.notes)
    toast(`${i.name} added to ${list.name}`, () => { void repo.undo(undo) })
  }

  const closeAdd = () => {
    setAddOpen(false)
    setAddText('')
  }

  const addName = (name: string) => {
    if (!name.trim()) return
    void repo.addBundleItem(bundleId, name, settings.mergeExisting)
  }

  const toggle = (id: string) => setSelection((s) => {
    const n = new Set(s)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })

  useBackHandler(addOpen, closeAdd)
  useBackHandler(selection.size > 0 && !addOpen, () => setSelection(new Set()))

  const sort: SortMethod = settings.bundleSort === 'ALPHA' ? 'ALPHA' : 'CATEGORY'
  const n = items?.length ?? 0
  const rows = useMemo(
    () => (items == null ? [] : sectioned(items.map((v) => ({
      value: v, key: v.item.id, name: v.item.name, category: v.category, sortKey: v.item.sortKey, time: v.item.addedAt,
    })), sort)),
    [items, sort],
  )
  const canReorder = sort === 'CATEGORY' && selection.size === 0
  const suggestions = useMemo(() => (addOpen ? catalogSuggestions(addText, catalog) : []), [addOpen, addText, catalog])

  const mode: FabMode = selection.size > 0 && !addOpen ? 'SELECT_ALL' : !addOpen ? 'ADD' : !addText.trim() ? 'CLEAR' : 'CONFIRM'

  const renderEntry = (r: Entry, handle: DragHandleProps, dragging: boolean) => {
    const v = r.value
    const i = v.item
    const open = () => {
      if (selection.size > 0) toggle(i.id)
      else nav.navigate({ kind: 'editItem', id: i.id, bundleItem: true })
    }
    return (
      <div style={{ boxShadow: dragging ? '0 8px 16px rgba(0,0,0,0.3)' : undefined, position: 'relative', zIndex: dragging ? 5 : undefined }}>
        <SwipeRow key={`${i.id}:${swipeEpoch}`} left={LEFT} right={RIGHT} enabled={selection.size === 0 && !dragging}
          onSwiped={(dir) => {
            if (dir === 'LEFT') {
              void (async () => {
                // Must persist: soft-delete via the repository.
                const old = await repo.deleteBundleItem(i.id)
                toast(`${i.name} removed`, () => { if (old) void repo.restoreBundleItem(old) })
              })()
            } else if (lists.length === 1) void addToList(v, lists[0])
            else if (lists.length > 0) setPickList(v)
          }}>
          <div style={{ position: 'relative' }}>
            <ItemRowContent originKey={i.id} title={i.name} extra={null}
              subtitle={itemSubtitle(Units.describe(i.amount, i.unit), i.notes)}
              color={categoryColor(v.category.colorIndex)}
              selected={selection.has(i.id)}
              onClick={open}
              onLongClick={() => toggle(i.id)} />
            {canReorder && <CircleHandle handle={handle} onTap={open} onLong={() => toggle(i.id)} />}
          </div>
        </SwipeRow>
      </div>
    )
  }

  return (
    <div style={{ position: 'absolute', inset: 0, background: colors.listBg, overflow: 'hidden' }}>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' }}>
        {selection.size > 0 ? (
          <TopBar title={`${selection.size}`} color={Brand.Selection}
            nav={<IconButton icon="ArrowBack" label="Done" onClick={() => setSelection(new Set())} />}
            actions={<IconButton icon="Delete" label="Delete" onClick={() => setConfirmDelete(true)} />} />
        ) : (
          <TopBar title={`${n} Item${n === 1 ? '' : 's'}`} color={Brand.Bundles} onBack={() => nav.popBackStack()}
            actions={
              <div ref={moreRef}>
                <IconButton icon="MoreVert" label="More" onClick={() => setMenu(moreRef.current!.getBoundingClientRect())} />
              </div>
            } />
        )}
        {items != null && items.length === 0 ? (
          <div style={{ flex: 1, minHeight: 0 }}>
            <EmptyState color={Brand.BundleEmpty} icon="Inventory2" title="No items yet"
              body="Add items to this bundle. Adding the bundle to a list adds all of them at once." />
          </div>
        ) : items != null ? (
          <div ref={scroller} class="v-scroll" style={{ flex: 1, minHeight: 0 }}>
            <div style={{ paddingBottom: '96px' }}>
              <HandleReorderList rows={rows} scroller={scroller}
                header={(h: Header) => <SectionHeader title={h.title} />}
                entry={renderEntry}
                onDrop={(local, key) => {
                  const me = local.find((x) => x.key === key) as Entry | undefined
                  if (!me) return
                  const d = dropTarget(local, key, me.value.category.id, sort)
                  const i = me.value.item
                  void (async () => {
                    await repo.reorderBundleItem(i.id, d.before, d.after)
                    if (d.newCategoryId != null) await repo.setCategoryForName(i.name, d.newCategoryId)
                  })()
                }} />
            </div>
          </div>
        ) : <div style={{ flex: 1 }} />}
      </div>

      <AddBox visible={addOpen} text={addText} onText={setAddText} suggestions={suggestions}
        pendingBarcode={null} onClearBarcode={() => {}} showLastBought={settings.showLastBought}
        onClose={closeAdd}
        onSubmit={() => {
          const t = addText.trim()
          addName(t)
          if (!t || !settings.keepDropdownOpen) closeAdd()
          else setAddText('')
        }}
        onPick={(s, keep) => {
          addName(s.title)
          if (keep || settings.keepDropdownOpen) setAddText('')
          else closeAdd()
        }}
        onLongPress={setRemoveCatalog} onScan={null} onVoice={voice} />

      <MorphFab mode={mode}
        onClick={() => {
          if (mode === 'SELECT_ALL') setSelection(new Set((items ?? []).map((v) => v.item.id)))
          else if (mode === 'ADD') setAddOpen(true)
          else if (mode === 'CLEAR') closeAdd()
          else {
            addName(addText.trim())
            if (settings.keepDropdownOpen) setAddText('')
            else closeAdd()
          }
        }} />

      {snackbar.host}

      {menu && (
        <DropdownMenu anchor={menu} onDismiss={() => setMenu(null)}>
          <DropdownMenuItem label="Sort by" onClick={() => { setMenu(null); setShowSort(true) }} />
        </DropdownMenu>
      )}
      {confirmDelete && (
        <ConfirmDialog title="Delete?" confirmLabel="Confirm" destructive onDismiss={() => setConfirmDelete(false)}
          onConfirm={() => {
            const ids = [...selection]
            setConfirmDelete(false)
            setSelection(new Set())
            void (async () => { for (const id of ids) await repo.deleteBundleItem(id) })()
          }} />
      )}
      {showSort && (
        <SortDialog current={sort} options={['CATEGORY', 'ALPHA']} onDismiss={() => setShowSort(false)}
          onSelect={(m) => { setShowSort(false); void app.settings.setBundleSort(m) }} />
      )}
      {pickList && (
        <SingleChoiceDialog title="Add to which list?" options={lists} selected={null} label={(l) => l.name}
          onDismiss={() => { setPickList(null); setSwipeEpoch((e) => e + 1) }}
          onSelect={(l) => { const v = pickList; setPickList(null); void addToList(v, l) }} />
      )}
      {removeCatalog && (
        <ConfirmDialog title={`Remove ${removeCatalog.title} from your catalogue?`} confirmLabel="Remove" destructive
          onDismiss={() => setRemoveCatalog(null)}
          onConfirm={() => { const s = removeCatalog; setRemoveCatalog(null); void repo.removeFromCatalog(s.view.catalog.id) }} />
      )}
    </div>
  )
}

/**
 * The row's letter circle as the drag handle (Kotlin's `circleModifier = Modifier.draggableHandle(...)`), laid over
 * ItemRowContent's circle. Dragging it reorders; a tap or hold still does what the row does.
 */
function CircleHandle({ handle, onTap, onLong }: { handle: DragHandleProps; onTap: () => void; onLong: () => void }) {
  const el = useRef<HTMLDivElement>(null)
  const press = useRef<{ timer: number; x: number; y: number; moved: boolean; fired: boolean } | null>(null)
  const cancelTimer = () => { if (press.current) clearTimeout(press.current.timer) }
  return (
    <div ref={el} aria-hidden="true"
      onPointerDown={(e) => {
        // The swipe and the row's own long press stay out of it, as when Compose's drag handle takes the gesture.
        e.stopPropagation()
        if (e.button > 0) return
        cancelTimer()
        const p = { timer: 0, x: e.clientX, y: e.clientY, moved: false, fired: false }
        p.timer = window.setTimeout(() => { p.fired = true; navigator.vibrate?.(15); onLong() }, 500)
        press.current = p
        handle.onPointerDown(e)
      }}
      onPointerMove={(e) => {
        e.stopPropagation()
        const p = press.current
        if (p && !p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) { p.moved = true; cancelTimer() }
        handle.onPointerMove(e)
      }}
      onPointerUp={(e) => { e.stopPropagation(); cancelTimer(); handle.onPointerUp(e) }}
      onPointerCancel={(e) => { e.stopPropagation(); cancelTimer(); handle.onPointerCancel(e) }}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation()
        const p = press.current
        press.current = null
        if (p?.moved || p?.fired) return
        editOrigin.rect = el.current?.getBoundingClientRect() ?? null
        onTap()
      }}
      style={{ ...handle.style, position: 'absolute', left: '16px', top: '13px', width: '40px', height: '40px', cursor: 'pointer', zIndex: 1 }} />
  )
}

/** Where a dragged row landed (ReorderHelpers.kt `dropTarget`): neighbour keys and, in Category sort, its new category. */
function dropTarget(rows: Row<BundleItemView>[], key: string, currentCategoryId: string, sort: SortMethod) {
  const idx = rows.findIndex((r) => r.key === key)
  const prev = rows[idx - 1]
  const next = rows[idx + 1]
  const before = prev?.kind === 'entry' ? prev.value.item.sortKey : null
  const after = next?.kind === 'entry' ? next.value.item.sortKey : null
  let header: Header | null = null
  for (let i = Math.max(idx, 0) - 1; i >= 0; i--) {
    const r = rows[i]
    if (r.kind === 'header') { header = r; break }
  }
  const newCategoryId = sort === 'CATEGORY' && header?.categoryId != null && header.categoryId !== currentCategoryId ? header.categoryId : null
  // Keys must be strictly ordered for FractionalIndex.between; drop a neighbour that breaks that.
  const b = before != null && (after == null || before < after) ? before : null
  const a = after != null && (b == null || after > b) ? after : null
  return { before: b, after: a, newCategoryId }
}

/**
 * Catalogue-only suggestions for add boxes outside the main screen (AddHelpers.kt `catalogSuggestions`).
 * Same matching rule as the main add box, without bundle rows.
 */
export function catalogSuggestions(query: string, catalog: CatalogView[]): Suggestion[] {
  const q = query.trim()
  const out: Suggestion[] = []
  const words = q.toLowerCase().replace(/\d+/g, ' ').split(/\s+/).filter((w) => w.length > 0)
  const long = words.filter((w) => w.length > 2)
  const useWords = long.length ? long : words
  const starts = (cands: string[]) => cands.some((w) => useWords.some((u) => w.startsWith(u)))
  const exact = q ? catalog.find((c) => c.catalog.nameKey === nameKey(q)) ?? null : null
  if (q && !exact) out.push({ kind: 'addNew', title: q })
  if (exact) out.push({ kind: 'catalog', title: exact.catalog.name, view: exact })
  catalog
    .filter((c) => c !== exact)
    .filter((cv) => useWords.length === 0 || starts(cv.catalog.nameKey.split(' ')) ||
      (q.length >= 3 && starts(cv.category.nameKey.split(' '))))
    .sort((a, b) => b.catalog.timesUsed - a.catalog.timesUsed ||
      (a.catalog.nameKey < b.catalog.nameKey ? -1 : a.catalog.nameKey > b.catalog.nameKey ? 1 : 0))
    .forEach((cv) => out.push({ kind: 'catalog', title: cv.catalog.name, view: cv }))
  return out
}
