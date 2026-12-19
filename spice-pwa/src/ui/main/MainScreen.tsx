// The main screen (ui/main/MainScreen.kt): list tabs, add box, drawer, selection mode.
import type { ComponentChildren, JSX } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { BundleRow, ItemView } from '../../data/repository'
import type { ItemState } from '../../data/entities'
import { Units, displayName } from '../../data/entities'
import { ALL_LISTS, COMBINED_PREFIX, type Settings } from '../../data/settings'
import type { ShoppingList } from '../../data/entities'
import { useObservable } from '../common/hooks'
import { useBackHandler } from '../common/back'
import { Brand, selectionBar, statusBar, toolbar, useSp, useTheme, withAlpha } from '../theme'
import {
  CheckBadge, EmptyState, Icon, IconButton, ItemRowContent, LinkBadge, PadlockBadge, SectionHeader, Snackbar, SwipeRow, itemSubtitle, text,
  useStatusBar, type SwipeAction, type SwipeDir, type SwipeHandle,
} from '../common/components'
import { findLinks } from '../common/links'
import {
  ConfirmDialog, DropdownMenu, DropdownMenuItem, Layer, MultiChoiceDialog, SingleChoiceDialog, SortDialog, TextButton,
  TextInputDialog,
} from '../common/dialogs'
import { sectioned, type Row } from '../common/sections'
import { categoryColor } from '../common/palette'
import { ReorderList } from '../common/reorder'
import { AddBox, voiceInput, type PendingBarcode } from './AddBox'
import type { MainModel, Suggestion, Swipe } from './mainModel'
import type { IconName } from '../icons'

/** Tab definitions. */
interface Tab {
  id: 'NEXT' | 'BUY' | 'CART'
  state: ItemState
  label: string
  color: string
  emptyColor: string
}
const NEXT: Tab = { id: 'NEXT', state: 'NEXT', label: 'Later', color: Brand.Next, emptyColor: Brand.NextEmpty }
const BUY: Tab = { id: 'BUY', state: 'BUY', label: 'To buy', color: Brand.Teal, emptyColor: Brand.BuyEmpty }
const CART: Tab = { id: 'CART', state: 'CART', label: 'Trolley', color: Brand.Cart, emptyColor: Brand.CartEmpty }

export type Nav = { kind: 'editItem'; id: string } | { kind: 'bundles' } | { kind: 'lists' } | { kind: 'settings' } | { kind: 'categories' }

/** Swipe outcomes per tab. */
export function swipeOutcome(tab: Tab, dir: SwipeDir, s: Settings): Swipe {
  if (tab.id === 'BUY') return dir === 'RIGHT' ? { kind: 'move', to: 'CART' } : s.nextTimeEnabled ? { kind: 'move', to: 'NEXT' } : { kind: 'delete' }
  if (tab.id === 'CART') return dir === 'RIGHT' ? { kind: 'bought' } : { kind: 'move', to: 'BUY' }
  return dir === 'RIGHT' ? { kind: 'move', to: 'BUY' } : { kind: 'delete' }
}

const deleteAction: SwipeAction = { color: Brand.Delete, icon: 'Delete' }

/** [right swipe, left swipe] actions per tab. */
function swipeActions(tab: Tab, s: Settings): [SwipeAction, SwipeAction] {
  if (tab.id === 'BUY') return [{ color: Brand.Cart, icon: 'ShoppingCart' }, s.nextTimeEnabled ? { color: Brand.Next, icon: 'Schedule' } : deleteAction]
  if (tab.id === 'CART') return [{ color: Brand.Bought, icon: 'DoneAll' }, { color: Brand.Teal, icon: 'Undo' }]
  return [{ color: Brand.Teal, icon: 'Undo', flipIcon: true }, deleteAction]
}

export function MainScreen({ vm, scanResult, onScanConsumed, onNavigate, onScan, active }: {
  vm: MainModel
  scanResult: PendingBarcode | null
  onScanConsumed: () => void
  onNavigate: (n: Nav) => void
  onScan: () => void
  /** False while another screen is on top (so Back handlers here stay out of the way). */
  active: boolean
}) {
  const settings = useObservable(vm.settings)
  const lists = useObservable(vm.lists)
  const current = useObservable(vm.currentList)
  const items = useObservable(vm.items)
  const catalog = useObservable(vm.catalog)
  const selection = useObservable(vm.selection)
  const buyCounts = useObservable(vm.buyCounts)
  const combinedLists = useObservable(vm.combinedLists)
  const viewTitle = useObservable(vm.viewTitle)
  const count = (ids: Iterable<string>) => [...ids].reduce((sum, id) => sum + (buyCounts.get(id) ?? 0), 0)
  const syncOn = useObservable(vm.syncOn)
  const syncPending = useObservable(vm.syncPending)
  const multiView = useObservable(vm.multiView)
  const listsById = useObservable(vm.listsById)
  // "Add to which list?" in the All lists view: what to do with the list chosen.
  const [chooseList, setChooseList] = useState<((l: ShoppingList) => void) | null>(null)
  const { colors } = useTheme()

  const tabs = useMemo(() => (settings.nextTimeEnabled ? [NEXT, BUY, CART] : [BUY, CART]), [settings.nextTimeEnabled])
  const pager = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState(tabs.indexOf(BUY))
  const tab = tabs[page] ?? BUY
  // A tab tap animates like Compose's PagerState.animateScrollToPage (a critically damped spring, stiffness 400:
  // about a third of a second), not the browser's slower smooth scroll. While it runs, the scroll handler leaves the
  // selected tab alone, so the header switches at once instead of halfway through.
  const pagerAnim = useRef<number | null>(null)
  const stopPagerAnim = () => {
    if (pagerAnim.current == null) return
    cancelAnimationFrame(pagerAnim.current)
    pagerAnim.current = null
    if (pager.current) pager.current.style.scrollSnapType = ''
  }
  const scrollToPage = (i: number, smooth: boolean) => {
    const el = pager.current
    if (!el) return
    stopPagerAnim()
    setPage(i)
    const to = i * el.clientWidth
    const from = el.scrollLeft
    if (!smooth || Math.abs(to - from) < 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.scrollLeft = to
      return
    }
    el.style.scrollSnapType = 'none' // snapping would fight the frame-by-frame scroll
    const start = performance.now()
    const w = 20 // sqrt(stiffness 400), damping ratio 1
    const step = (now: number) => {
      const t = (now - start) / 1000
      const k = 1 - (1 + w * t) * Math.exp(-w * t)
      const done = Math.abs(to - from) * (1 - k) < 0.5
      el.scrollLeft = done ? to : from + (to - from) * k
      if (done) { pagerAnim.current = null; el.style.scrollSnapType = ''; return }
      pagerAnim.current = requestAnimationFrame(step)
    }
    pagerAnim.current = requestAnimationFrame(step)
  }
  useEffect(() => { scrollToPage(tabs.indexOf(BUY), false) }, [tabs])

  const [drawer, setDrawer] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [addText, setAddText] = useState('')
  const [pendingBarcode, setPendingBarcode] = useState<PendingBarcode | null>(null)
  const [bundleDialog, setBundleDialog] = useState<{ s: Extract<Suggestion, { kind: 'bundle' }>; rows: BundleRow[]; checked: boolean[]; listId: string | null } | null>(null)
  const [removeCatalog, setRemoveCatalog] = useState<Extract<Suggestion, { kind: 'catalog' }> | null>(null)
  const [showSort, setShowSort] = useState(false)
  const [showNewList, setShowNewList] = useState(false)
  const [showMove, setShowMove] = useState(false)
  const [moveToListPick, setMoveToListPick] = useState(false)
  const [newBundleFromSel, setNewBundleFromSel] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const closeAdd = () => {
    setAddOpen(false)
    setAddText('')
    setPendingBarcode(null)
  }

  // Snackbars: 2s (5s with an action), newest replaces current.
  const [snack, setSnack] = useState<{ t: NonNullable<ReturnType<typeof vm.toasts.get>>; n: number } | null>(null)
  useEffect(() => {
    let n = 0
    let timer = 0
    const off = vm.toasts.subscribe((t) => {
      if (!t) return
      const id = ++n
      setSnack({ t, n: id })
      clearTimeout(timer)
      timer = window.setTimeout(() => setSnack((s) => (s?.n === id ? null : s)), t.action ? 5000 : 2000)
    })
    return () => { off(); clearTimeout(timer) }
  }, [])

  /**
   * Runs `action` with the list to add to: the one being shown, or when showing several lists the one the person picks
   * (straight away if only one list can take new items).
   */
  const inList = (action: (listId: string | null) => void) => {
    if (!vm.multiView.get()) return action(null)
    const writable = vm.addableLists()
    if (writable.length === 1) action(writable[0].id)
    else if (writable.length > 1) setChooseList(() => (l: ShoppingList) => action(l.id))
  }

  // Barcode result from the scanner.
  useEffect(() => {
    if (!scanResult) return
    void (async () => {
      if (vm.multiView.get()) {
        const name = await vm.lookup(scanResult.code)
        if (name == null) {
          setPendingBarcode(scanResult)
          setAddText('')
          setAddOpen(true)
        } else {
          closeAdd()
          inList((lid) => vm.addName(name, 'BUY', lid))
        }
      } else {
        const known = await vm.scanned(scanResult.code, 'BUY')
        if (known == null) {
          setPendingBarcode(scanResult)
          setAddText('')
          setAddOpen(true)
        } else closeAdd()
      }
      onScanConsumed()
    })()
  }, [scanResult])

  const voice = useMemo(() => voiceInput((t) => setAddText(t)), [])

  const pick = (s: Suggestion, keepOpen: boolean) => {
    if (s.kind === 'bundle') {
      inList((listId) => void vm.bundleRows(s).then((rows) => setBundleDialog({ s, rows, checked: rows.map(() => s.bundleId != null), listId })))
      return
    }
    const pb = pendingBarcode
    inList((lid) => {
      if (pb) vm.linkAndAdd(pb.code, pb.format, s.title, 'BUY', lid)
      else vm.addName(s.title, 'BUY', lid)
      if (keepOpen || settings.keepDropdownOpen) {
        setAddText('')
        setPendingBarcode(null)
      } else closeAdd()
    })
  }

  const submit = () => {
    const t = addText.trim()
    if (!t) { closeAdd(); return }
    const pb = pendingBarcode
    inList((lid) => {
      if (pb) vm.linkAndAdd(pb.code, pb.format, t, 'BUY', lid)
      else vm.addTyped(t, 'BUY', lid)
      if (settings.keepDropdownOpen) {
        setAddText('')
        setPendingBarcode(null)
      } else closeAdd()
    })
  }

  useBackHandler(active && addOpen, closeAdd)
  useBackHandler(active && selection.size > 0 && !addOpen, () => vm.clearSelection())
  useBackHandler(active && drawer, () => setDrawer(false))

  const suggestions = useMemo(
    () => (addOpen ? vm.suggestions(addText, catalog, pendingBarcode == null) : []),
    [addOpen, addText, catalog, pendingBarcode],
  )
  const tabItems = (t: Tab) => items.filter((i) => i.item.state === t.state)
  // No adding to a list shared with you read-only (in All lists, as long as some list takes new items).
  const canAdd = multiView ? vm.addableLists().length > 0 : current?.canWrite !== false
  const fabVisible = addOpen || selection.size > 0 || (tab.id === 'BUY' && canAdd)
  const fabMode: FabMode = selection.size > 0 && !addOpen ? 'SELECT_ALL' : !addOpen ? 'ADD' : !addText.trim() ? 'CLEAR' : 'CONFIRM'
  const lift = snack && !addOpen ? 48 : 0

  return (
    <div style={{ position: 'absolute', inset: 0, background: colors.listBg, overflow: 'hidden', isolation: 'isolate' }}>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' }}>
        <MainTopBar
          tab={tab} tabs={tabs} page={page} syncPending={syncPending}
          counts={new Map(tabs.map((t) => [t.id, tabItems(t).length]))}
          listName={viewTitle ?? (current ? displayName(current) : '')}
          // The list menu: All lists, your combined lists, then each list.
          lists={[
            [ALL_LISTS, 'All lists', count(lists.map((l) => l.id))],
            ...combinedLists.map((c) => [COMBINED_PREFIX + c.id, c.name, count(vm.membersOf(c, lists))] as MenuEntry),
            ...lists.map((l) => [l.id, displayName(l), buyCounts.get(l.id) ?? 0] as MenuEntry),
          ]}
          currentListId={multiView ? settings.currentListId : current?.id ?? null}
          selectionCount={selection.size}
          allSelected={selection.size > 0 && tabItems(tab).every((i) => selection.has(i.item.id))}
          onMenu={() => setDrawer(true)}
          onTab={(i) => scrollToPage(i, true)}
          onSwitchList={(id) => { vm.switchList(id); scrollToPage(tabs.indexOf(BUY), false) }}
          onNewList={() => setShowNewList(true)}
          onSend={() => share(`Shopping list: ${current?.name ?? viewTitle ?? 'All lists'}`, vm.shareText())}
          onSort={() => setShowSort(true)}
          onClearSelection={() => vm.clearSelection()}
          onMoveSelection={() => setShowMove(true)}
          onDeleteSelection={() => setConfirmDelete(true)}
        />
        <div ref={pager} class="pager" onPointerDown={stopPagerAnim} onScroll={(e) => {
          if (pagerAnim.current != null) return // a tab tap's animation: the tab is already chosen
          const el = e.currentTarget as HTMLDivElement
          const p = Math.round(el.scrollLeft / Math.max(1, el.clientWidth))
          if (p !== page) setPage(p)
        }}>
          {tabs.map((t) => (
            <div key={t.id} class="pager-page">
              <TabPage tab={t} items={tabItems(t)} settings={settings} selection={selection} multiView={multiView}
                // Manual order is per list, so there's no dragging in All lists, nor in a list you can't edit.
                reorderable={!multiView && current?.canWrite !== false}
                canWrite={(iv) => listsById.get(iv.item.listId)?.canWrite ?? true}
                // "Family, Bob's" for a shared list (it already sits in brackets after the name).
                listName={(iv) => { const l = listsById.get(iv.item.listId); return l ? (l.ownerName ? `${l.name}, ${l.ownerName}'s` : l.name) : null }}
                pull={syncOn ? { refreshing, onRefresh: async () => { setRefreshing(true); await vm.refresh(); setRefreshing(false) } } : null}
                onSwipe={(iv, dir) => vm.swipe(iv, swipeOutcome(t, dir, settings))}
                onOpen={(iv) => (selection.size > 0 ? vm.toggleSelect(iv.item.id) : onNavigate({ kind: 'editItem', id: iv.item.id }))}
                onLongPress={(iv) => vm.toggleSelect(iv.item.id)}
                onReorder={(id, before, after, newCat, name) => vm.reorder(id, before, after, newCat, name)}
              />
            </div>
          ))}
        </div>
      </div>

      <AddBox visible={addOpen} text={addText} onText={setAddText} suggestions={suggestions}
        pendingBarcode={pendingBarcode} onClearBarcode={() => setPendingBarcode(null)}
        showLastBought={settings.showLastBought} onClose={closeAdd} onSubmit={submit} onPick={pick}
        onLongPress={setRemoveCatalog} onScan={onScan} onVoice={voice} />

      {fabVisible && (
        <MorphFab mode={fabMode} lift={lift}
          onClick={() => {
            if (selection.size > 0 && !addOpen) {
              tabItems(tab).forEach((i) => { if (!selection.has(i.item.id)) vm.toggleSelect(i.item.id) })
            } else if (!addOpen) setAddOpen(true)
            else if (!addText.trim()) closeAdd()
            else submit()
          }}
          onLongClick={onScan} />
      )}

      {snack && (
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 'env(safe-area-inset-bottom)', zIndex: 30 }}>
          <Snackbar message={snack.t.message} action={snack.t.undo ? 'Undo' : snack.t.action}
            onAction={() => {
              setSnack(null)
              if (snack.t.undo) vm.undo(snack.t.undo)
              snack.t.onAction?.()
            }} />
        </div>
      )}

      <AppDrawer open={drawer} onClose={() => setDrawer(false)} onNavigate={(d) => { setDrawer(false); onNavigate(d) }} />

      {/* ------------------------------------------------------------------ dialogs */}
      {bundleDialog && (
        <MultiChoiceDialog title={bundleDialog.s.name}
          options={bundleDialog.rows.map((r) => { const d = Units.describe(r.amount, r.unit); return r.name + (d ? ` (${d})` : '') })}
          checked={bundleDialog.checked}
          onToggle={(i) => setBundleDialog((b) => b && { ...b, checked: b.checked.map((c, j) => (j === i ? !c : c)) })}
          onDismiss={() => setBundleDialog(null)}
          buttons={<>
            <TextButton onClick={() => {
              const b = bundleDialog
              vm.addBundle(b.s, b.rows.filter((_, i) => b.checked[i]), b.listId)
              setBundleDialog(null)
              closeAdd()
            }}>Add selected</TextButton>
            <TextButton onClick={async () => {
              const b = bundleDialog
              const cov = await Promise.all(b.rows.map((r) => vm.covered(r, b.listId)))
              setBundleDialog((x) => x && { ...x, checked: x.checked.map((c, i) => (cov[i] ? false : c)) })
            }}>Untick items already on the list</TextButton>
          </>} />
      )}
      {removeCatalog && (
        <ConfirmDialog title={`Remove ${removeCatalog.title} from your catalogue?`} confirmLabel="Remove" destructive
          onDismiss={() => setRemoveCatalog(null)}
          onConfirm={() => { vm.removeFromCatalog(removeCatalog.view.catalog.id); setRemoveCatalog(null) }} />
      )}
      {showSort && <SortDialog current={settings.sort} onDismiss={() => setShowSort(false)} onSelect={(m) => { vm.setSort(m); setShowSort(false) }} />}
      {showNewList && (
        <TextInputDialog title="New list" confirmLabel="Create"
          validate={async (n) => (!n.trim() ? 'Give it a name' : (await vm.listNameTaken(n)) ? 'That name is already used' : null)}
          onDismiss={() => setShowNewList(false)} onConfirm={(n) => { vm.createList(n); setShowNewList(false) }} />
      )}
      {showMove && (
        <SingleChoiceDialog title="Move items"
          options={[...(vm.writableLists().some((l) => l.id !== current?.id) ? ['Another list'] : []), ...(settings.nextTimeEnabled ? ['Later'] : []), 'To buy', 'Trolley', 'New bundle']}
          selected={null} label={(o) => o} onDismiss={() => setShowMove(false)}
          onSelect={(o) => {
            setShowMove(false)
            if (o === 'Another list') setMoveToListPick(true)
            else if (o === 'Later') vm.moveSelected('NEXT')
            else if (o === 'To buy') vm.moveSelected('BUY')
            else if (o === 'Trolley') vm.moveSelected('CART')
            else if (o === 'New bundle') setNewBundleFromSel(true)
          }} />
      )}
      {moveToListPick && (
        <SingleChoiceDialog title="Choose a list" options={vm.writableLists().filter((l) => l.id !== current?.id)} selected={null}
          label={(l) => displayName(l)} onDismiss={() => setMoveToListPick(false)}
          onSelect={(l) => { setMoveToListPick(false); vm.moveSelected('BUY', l.id) }} />
      )}
      {newBundleFromSel && (
        <TextInputDialog title="New bundle" confirmLabel="Create" filter={(s) => s.replace(/\d/g, '')}
          validate={async (n) => (!n.trim() ? 'Give it a name' : (await vm.bundleNameTaken(n)) ? 'That name is already used' : null)}
          onDismiss={() => setNewBundleFromSel(false)} onConfirm={(n) => { vm.bundleFromSelected(n); setNewBundleFromSel(false) }} />
      )}
      {chooseList && (
        <SingleChoiceDialog title="Add to which list?" options={vm.addableLists()} selected={null} label={(l) => displayName(l)}
          onDismiss={() => setChooseList(null)}
          onSelect={(l) => { const then = chooseList; setChooseList(null); then(l) }} />
      )}
      {confirmDelete && (
        <ConfirmDialog title="Delete?" confirmLabel="Confirm" destructive onDismiss={() => setConfirmDelete(false)}
          onConfirm={() => { vm.deleteSelected(); setConfirmDelete(false) }} />
      )}
    </div>
  )
}

/** The system share sheet, or the clipboard where there isn't one. */
export async function share(_title: string, body: string) {
  if (navigator.share) {
    // Text only: Android's share sheet shows a title as an extra line above the text, which the app doesn't have.
    try { await navigator.share({ text: body }) } catch { /* cancelled */ }
  } else {
    await navigator.clipboard?.writeText(body)
  }
}

// ------------------------------------------------------------------ tab pages

function TabPage({ tab, items, settings, selection, multiView, reorderable, canWrite, listName, pull, onSwipe, onOpen, onLongPress, onReorder }: {
  tab: Tab
  items: ItemView[]
  settings: Settings
  selection: Set<string>
  multiView: boolean
  reorderable: boolean
  canWrite: (iv: ItemView) => boolean
  listName: (iv: ItemView) => string | null
  pull: { refreshing: boolean; onRefresh: () => Promise<void> } | null
  onSwipe: (iv: ItemView, dir: SwipeDir) => void
  onOpen: (iv: ItemView) => void
  onLongPress: (iv: ItemView) => void
  onReorder: (id: string, before: string | null, after: string | null, newCategoryId: string | null, name: string) => void
}) {
  const empty = items.length === 0
  const rows = useMemo(() => sectioned(
    items.map((i) => ({ value: i, key: i.item.id, name: i.item.name, category: i.category, sortKey: i.item.sortKey, time: i.item.addedAt })),
    settings.sort, Date.now(), tab.id === 'BUY',
  ), [items, settings.sort, tab.id])
  const canReorder = reorderable && tab.id === 'BUY' && (settings.sort === 'CATEGORY' || settings.sort === 'MANUAL')
  const scroller = useRef<HTMLDivElement>(null)
  const [right, left] = swipeActions(tab, settings)

  // Scroll to a newly added item, showing its section header too.
  const known = useRef<Set<string> | null>(null)
  useEffect(() => {
    const ids = new Set(items.map((i) => i.item.id))
    const prev = known.current
    known.current = ids
    if (!prev) return
    const added = items.filter((i) => !prev.has(i.item.id)).sort((a, b) => b.item.addedAt - a.item.addedAt)[0]
    if (!added) return
    requestAnimationFrame(() => {
      const el = scroller.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(added.item.id)}"]`)
      const sc = scroller.current
      if (!el || !sc) return
      const r = el.getBoundingClientRect(), s = sc.getBoundingClientRect()
      if (r.top < s.top || r.bottom > s.bottom) {
        const idx = rows.findIndex((x) => x.key === added.item.id)
        const target = idx > 0 && rows[idx - 1].kind === 'header'
          ? sc.querySelector<HTMLElement>(`[data-key="${CSS.escape(rows[idx - 1].key)}"]`) ?? el : el
        sc.scrollTo({ top: target.offsetTop, behavior: 'smooth' })
      }
    })
  }, [rows])

  const handles = useRef(new Map<string, SwipeHandle>())
  const renderEntry = (r: Extract<Row<ItemView>, { kind: 'entry' }>, drag?: Record<string, unknown>, dragging?: boolean) => {
    const iv = r.value
    const i = iv.item
    const writable = canWrite(iv)
    // In All lists, which list it's on; then its bundle.
    const extra = [multiView ? listName(iv) : null, settings.showBundleName ? i.bundleName : null].filter(Boolean).join(' · ') || null
    return (
      <div style={{ boxShadow: dragging ? '0 8px 16px rgba(0,0,0,0.3)' : undefined, position: 'relative', zIndex: dragging ? 5 : undefined }}>
        <SwipeRow left={left} right={right} enabled={selection.size === 0 && !dragging && writable}
          handle={(h) => { if (h) handles.current.set(i.id, h); else handles.current.delete(i.id) }}
          onSwiped={(dir) => onSwipe(iv, dir)}>
          <ItemRowContent originKey={i.id} title={iv.name}
            extra={extra}
            subtitle={itemSubtitle(Units.describe(i.amount, i.unit), i.notes)}
            color={categoryColor(iv.category.colorIndex)}
            selected={selection.has(i.id)}
            onClick={() => onOpen(iv)}
            onLongClick={canReorder || !writable ? null : () => onLongPress(iv)}
            dragHandle={drag}
            // Read-only: a quiet padlock where the tick would be, whatever the tick setting.
            trailing={withLink(i.notes, selection.size === 0, !writable ? <PadlockBadge />
              : tab.id === 'BUY' && !settings.hideCheckButton && selection.size === 0
                ? <CheckBadge onClick={() => handles.current.get(i.id)?.commit('RIGHT')} /> : null)} />
        </SwipeRow>
      </div>
    )
  }

  return (
    <PullToRefresh scroller={scroller} config={pull}>
      <div ref={scroller} class="v-scroll" style={{ position: 'absolute', inset: 0 }}>
        <FadeIn show={empty}>
          {tab.id === 'BUY' && <EmptyState color={tab.emptyColor} icon="Check" title="Nothing to buy" body="Everything on your list is done. Tap + to add more." />}
          {tab.id === 'CART' && <EmptyState color={tab.emptyColor} icon="ShoppingCart" title="Trolley is empty" body="Tick items off as you shop. When you finish, they come off the list." />}
          {tab.id === 'NEXT' && <EmptyState color={tab.emptyColor} icon="Schedule" title="Nothing saved for later" body="Swipe an item left to save it for your next shop." />}
        </FadeIn>
        {!empty && (
          <div style={{ paddingBottom: '96px' }}>
            <ReorderList rows={rows} enabled={canReorder} scroller={scroller}
              header={(r) => <div class="sticky-header"><SectionHeader title={r.title} /></div>}
              entry={renderEntry}
              onHeldWithoutMoving={(r) => onLongPress(r.value)}
              onDrop={(local, key) => {
                const idx = local.findIndex((x) => x.key === key)
                const me = local[idx] as Extract<Row<ItemView>, { kind: 'entry' }>
                const prev = local[idx - 1]?.kind === 'entry' ? (local[idx - 1] as Extract<Row<ItemView>, { kind: 'entry' }>) : null
                const next = local[idx + 1]?.kind === 'entry' ? (local[idx + 1] as Extract<Row<ItemView>, { kind: 'entry' }>) : null
                // Dropping under another category's header changes the category.
                const headerAbove = [...local.slice(0, idx)].reverse().find((x) => x.kind === 'header') as Extract<Row<ItemView>, { kind: 'header' }> | undefined
                const newCat = settings.sort === 'CATEGORY' && headerAbove?.categoryId && headerAbove.categoryId !== me.value.category.id ? headerAbove.categoryId : null
                const before = prev?.value.item.sortKey ?? null
                const after = next?.value.item.sortKey ?? null
                const b = before != null && (after == null || before < after) ? before : null
                onReorder(me.value.item.id, b, after != null && (b == null || after > b) ? after : null, newCat, me.value.item.name)
              }} />
          </div>
        )}
      </div>
    </PullToRefresh>
  )
}

/** Empty view fades in (300ms after 150ms) and out (200ms). */
function FadeIn({ show, children }: { show: boolean; children: ComponentChildren }) {
  const [mounted, setMounted] = useState(show)
  const [vis, setVis] = useState(false)
  useEffect(() => {
    if (show) {
      setMounted(true)
      const t = setTimeout(() => setVis(true), 150)
      return () => clearTimeout(t)
    }
    setVis(false)
    const t = setTimeout(() => setMounted(false), 200)
    return () => clearTimeout(t)
  }, [show])
  if (!mounted) return null
  return (
    <div style={{ position: 'absolute', inset: 0, opacity: vis ? 1 : 0, transition: `opacity ${vis ? 300 : 200}ms`, minHeight: 'calc(100% + 1px)' }}>
      {children}
    </div>
  )
}

/** Material 3 pull-to-refresh: drag down from the top of the list, release past the threshold to sync. */
function PullToRefresh({ scroller, config, children }: {
  scroller: { current: HTMLDivElement | null }
  config: { refreshing: boolean; onRefresh: () => Promise<void> } | null
  children: ComponentChildren
}) {
  const { colors } = useTheme()
  const [pull, setPull] = useState(0)
  const start = useRef<{ y: number; x: number; active: boolean } | null>(null)
  const threshold = 80
  const refreshing = config?.refreshing ?? false
  useEffect(() => { if (!refreshing) setPull(0) }, [refreshing])
  if (!config) return <div style={{ position: 'absolute', inset: 0 }}>{children}</div>
  const shown = refreshing ? threshold : pull
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}
      onTouchStart={(e) => {
        const sc = scroller.current
        start.current = sc && sc.scrollTop <= 0 ? { y: e.touches[0].clientY, x: e.touches[0].clientX, active: false } : null
      }}
      onTouchMove={(e) => {
        const s = start.current
        if (!s || refreshing) return
        const dy = e.touches[0].clientY - s.y, dx = e.touches[0].clientX - s.x
        if (!s.active) {
          if (dy > 8 && dy > Math.abs(dx) && (scroller.current?.scrollTop ?? 1) <= 0) s.active = true
          else if (Math.abs(dx) > 8 || dy < -8) { start.current = null; return }
          else return
        }
        setPull(Math.min(threshold * 1.6, dy * 0.5))
      }}
      onTouchEnd={() => {
        const s = start.current
        start.current = null
        if (!s?.active) return
        if (pull >= threshold) void config.onRefresh()
        else setPull(0)
      }}>
      {children}
      {shown > 0 && (
        <div style={{
          position: 'absolute', left: '50%', top: 0, zIndex: 4, width: '40px', height: '40px', borderRadius: '50%',
          background: colors.dark ? colors.header : '#FFFFFF', boxShadow: '0 1px 4px rgba(0,0,0,0.3)',
          transform: `translate(-50%, ${shown - 44}px)`, transition: start.current ? undefined : 'transform 200ms',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <svg width="24" height="24" viewBox="0 0 24 24" class={refreshing ? 'spin' : undefined}
            style={{ transform: refreshing ? undefined : `rotate(${pull * 3}deg)` }}>
            <circle cx="12" cy="12" r="8.5" fill="none" stroke={colors.primary} stroke-width="2.5" stroke-linecap="round"
              stroke-dasharray={`${refreshing ? 40 : Math.min(40, (pull / threshold) * 40)} 60`} />
          </svg>
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ top bar

function MainTopBar({ tab, tabs, page, syncPending, counts, listName, lists, currentListId, selectionCount, allSelected, onMenu, onTab,
  onSwitchList, onNewList, onSend, onSort, onClearSelection, onMoveSelection, onDeleteSelection }: {
  tab: Tab
  tabs: Tab[]
  page: number
  syncPending: 'pending' | 'failed' | null
  counts: Map<string, number>
  listName: string
  lists: MenuEntry[]
  currentListId: string | null
  selectionCount: number
  allSelected: boolean
  onMenu: () => void
  onTab: (i: number) => void
  onSwitchList: (id: string) => void
  onNewList: () => void
  onSend: () => void
  onSort: () => void
  onClearSelection: () => void
  onMoveSelection: () => void
  onDeleteSelection: () => void
}) {
  const { colors } = useTheme()
  const selecting = selectionCount > 0
  const bar = selecting ? selectionBar(colors) : toolbar(tab.color, colors)
  useStatusBar(statusBar(bar, colors))
  const [listMenu, setListMenu] = useState<DOMRect | null>(null)
  const [overflow, setOverflow] = useState<DOMRect | null>(null)
  const moreRef = useRef<HTMLDivElement>(null)
  return (
    <div style={{ background: bar, transition: 'background-color 300ms', boxShadow: '0 2px 4px rgba(0,0,0,0.25)', flex: 'none', paddingTop: 'env(safe-area-inset-top)' }}>
      <div style={{ height: '56px', display: 'flex', alignItems: 'center' }}>
        {selecting ? (
          <>
            <IconButton icon="ArrowBack" label="Done" onClick={onClearSelection} />
            <div style={text(20, 500, '#FFFFFF', { flex: 1, paddingLeft: '8px', whiteSpace: 'pre' })}>{allSelected ? `${selectionCount}  (ALL)` : `${selectionCount}`}</div>
            <IconButton icon="DriveFileMove" label="Move to list" onClick={onMoveSelection} />
            <IconButton icon="Delete" label="Delete" onClick={onDeleteSelection} />
          </>
        ) : (
          <>
            <IconButton icon="Menu" label="Menu" onClick={onMenu} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div class="rp" onClick={(e) => setListMenu((e.currentTarget as HTMLElement).getBoundingClientRect())}
                style={{ display: 'inline-flex', alignItems: 'center', maxWidth: '100%', borderRadius: '4px', padding: '6px 4px 6px 8px', cursor: 'pointer', boxSizing: 'border-box' }}>
                <span style={text(20, 500, '#FFFFFF', { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{listName}</span>
                <Icon name="ArrowDropDown" color="#FFFFFF" />
              </div>
            </div>
            {syncPending && <SyncPending failed={syncPending === 'failed'} />}
            <div ref={moreRef}>
              <IconButton icon="MoreVert" label="More" onClick={() => setOverflow(moreRef.current!.getBoundingClientRect())} />
            </div>
          </>
        )}
      </div>
      <TabStrip tabs={tabs} page={page} counts={counts} bar={bar} onTab={onTab} />
      {listMenu && <ListDropdown anchor={listMenu} onDismiss={() => setListMenu(null)} lists={lists} currentListId={currentListId} onSwitch={onSwitchList} onNew={onNewList} />}
      {overflow && (
        <DropdownMenu anchor={overflow} onDismiss={() => setOverflow(null)}>
          <DropdownMenuItem label="Share list" onClick={() => { setOverflow(null); onSend() }} />
          <DropdownMenuItem label="Sort by" onClick={() => { setOverflow(null); onSort() }} />
        </DropdownMenu>
      )}
    </div>
  )
}

/**
 * A small spinner beside ⋮ while changes are waiting to reach the server: orange while waiting or syncing, red when
 * the last attempt failed (it turns orange again when the retry starts).
 */
function SyncPending({ failed }: { failed: boolean }) {
  const c = failed ? Brand.Delete : Brand.Next
  const label = failed ? "Changes not synced yet: couldn't reach the server" : 'Changes waiting to sync'
  return (
    <div role="status" aria-label={label} title={label}
      style={{ width: '14px', height: '14px', flex: 'none', marginRight: '2px', boxSizing: 'border-box', borderRadius: '50%',
        border: `2px solid ${withAlpha(c, 0.3)}`, borderTopColor: c, animation: 'spin 0.9s linear infinite' }} />
  )
}

/** A list menu entry: the id to switch to, its name, and how many items it has to buy. */
type MenuEntry = [string, string, number]

function ListDropdown({ anchor, onDismiss, lists, currentListId, onSwitch, onNew }: {
  anchor: DOMRect
  onDismiss: () => void
  lists: MenuEntry[]
  currentListId: string | null
  onSwitch: (id: string) => void
  onNew: () => void
}) {
  const { colors } = useTheme()
  const sp = useSp()
  return (
    <DropdownMenu anchor={anchor} onDismiss={onDismiss} alignEnd={false}>
      <div style={{ width: '260px' }}>
        {lists.map(([id, name, n]) => {
          return (
            <div class="rp" onClick={() => { onDismiss(); onSwitch(id) }} style={{ height: '52px', display: 'flex', alignItems: 'center', cursor: 'pointer' }}>
              <div style={{ width: '3px', alignSelf: 'stretch', background: id === currentListId ? Brand.FabAdd : 'transparent' }} />
              <div style={{ paddingLeft: '16px', minWidth: 0 }}>
                <div style={text(sp(16), 400, colors.text0, { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{name}</div>
                <div style={text(sp(12), 400, colors.text3)}>{n} item{n === 1 ? '' : 's'}</div>
              </div>
            </div>
          )
        })}
        <div style={{ height: '1px', background: colors.divider }} />
        <div class="rp" onClick={() => { onDismiss(); onNew() }} style={{ height: '48px', display: 'flex', alignItems: 'center', padding: '0 16px 0 19px', cursor: 'pointer' }}>
          <span style={text(sp(16), 500, colors.text0, { flex: 1 })}>New list</span>
          <Icon name="Add" color={colors.text2} />
        </div>
      </div>
    </DropdownMenu>
  )
}

/** 42dp tab strip with count badges and a yellow indicator. */
function TabStrip({ tabs, page, counts, bar, onTab }: { tabs: Tab[]; page: number; counts: Map<string, number>; bar: string; onTab: (i: number) => void }) {
  const w = 100 / tabs.length
  return (
    <div style={{ height: '42px', position: 'relative', display: 'flex' }}>
      {tabs.map((t, i) => {
        const sel = i === page
        return (
          <div class="rp" onClick={() => onTab(i)} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
            <span style={text(14, 600, sel ? '#FFFFFF' : 'rgba(255,255,255,0.6)', { transition: 'color 300ms' })}>{t.label}</span>
            <div style={{ width: '7px' }} />
            <div style={{
              borderRadius: '999px', background: '#FFFFFF', padding: '1px 6px', opacity: sel ? 1 : 0.53, transition: 'opacity 300ms',
              display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
            }}>
              <Badge n={counts.get(t.id) ?? 0} color={bar} />
            </div>
          </div>
        )
      })}
      {/* A short rounded bar under the selected tab. */}
      <div style={{
        position: 'absolute', bottom: 0, left: `calc(${w * page}% + 28px)`, width: `calc(${w}% - 56px)`, height: '3px',
        borderRadius: '3px 3px 0 0', background: Brand.Indicator, transition: 'left 300ms',
      }} />
    </div>
  )
}

/** The badge number slides up or down when the count changes. */
function Badge({ n, color }: { n: number; color: string }) {
  const prev = useRef(n)
  const [anim, setAnim] = useState<{ from: number; up: boolean; key: number } | null>(null)
  useEffect(() => {
    if (prev.current !== n) {
      setAnim({ from: prev.current, up: n > prev.current, key: Date.now() })
      prev.current = n
      const t = setTimeout(() => setAnim(null), 250)
      return () => clearTimeout(t)
    }
  }, [n])
  const style = text(10, 700, color, { lineHeight: '13px', display: 'block' })
  if (!anim) return <span style={style}>{n}</span>
  return (
    <span style={{ position: 'relative', display: 'block', height: '13px' }}>
      <span key={'o' + anim.key} class={anim.up ? 'badge-out-up' : 'badge-out-down'} style={{ ...style, position: 'absolute', left: 0, right: 0, textAlign: 'center' }}>{anim.from}</span>
      <span key={'i' + anim.key} class={anim.up ? 'badge-in-up' : 'badge-in-down'} style={style}>{n}</span>
    </span>
  )
}

// ------------------------------------------------------------------ add button

export type FabMode = 'ADD' | 'CLEAR' | 'CONFIRM' | 'SELECT_ALL'

/** Rounded-square add button that morphs + → ← / ✓. */
export function MorphFab({ mode, onClick, onLongClick, lift = 0 }: { mode: FabMode; onClick: () => void; onLongClick?: () => void; lift?: number }) {
  const color = mode === 'ADD' ? Brand.FabAdd : mode === 'CLEAR' ? Brand.FabClear : mode === 'CONFIRM' ? Brand.FabConfirm : Brand.FabSelectAll
  const icon: IconName = mode === 'ADD' ? 'Close' : mode === 'CLEAR' ? 'ArrowBack' : mode === 'CONFIRM' ? 'Check' : 'DoneAll'
  const timer = useRef(0)
  const long = useRef(false)
  return (
    <button aria-label={mode} class="fab"
      onPointerDown={() => { long.current = false; if (onLongClick) timer.current = window.setTimeout(() => { long.current = true; navigator.vibrate?.(15); onLongClick() }, 500) }}
      onPointerUp={() => clearTimeout(timer.current)} onPointerLeave={() => clearTimeout(timer.current)}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => { if (!long.current) onClick() }}
      style={{
        position: 'absolute', right: '16px', bottom: `calc(16px + ${lift}px + env(safe-area-inset-bottom))`, zIndex: 25,
        width: '56px', height: '56px', borderRadius: '18px', background: color, border: 'none', padding: 0,
        boxShadow: '0 3px 6px rgba(0,0,0,0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center',
        transition: 'background-color 300ms, bottom 200ms', cursor: 'pointer',
      }}>
      <Icon name={icon} size={26} color="#FFFFFF" style={{ transform: `rotate(${mode === 'ADD' ? -45 : 0}deg)`, transition: 'transform 300ms' }} />
    </button>
  )
}

// ------------------------------------------------------------------ drawer

function AppDrawer({ open, onClose, onNavigate }: { open: boolean; onClose: () => void; onNavigate: (n: Nav) => void }) {
  const { colors } = useTheme()
  const [mounted, setMounted] = useState(open)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (open) {
      setMounted(true)
      requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)))
    } else {
      setShown(false)
      const t = setTimeout(() => setMounted(false), 250)
      return () => clearTimeout(t)
    }
  }, [open])
  if (!mounted) return null
  const gradient = colors.oled ? 'linear-gradient(#0B2421, #000000)' : colors.dark ? 'linear-gradient(#1E5C57, #15403C)' : `linear-gradient(#13998B, ${Brand.Teal})`
  return (
    <Layer>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.32)', zIndex: 90, opacity: shown ? 1 : 0, transition: 'opacity 250ms' }} />
      <div style={{
        position: 'fixed', top: 0, bottom: 0, left: 0, width: 'min(360px, calc(100vw - 40px))', background: colors.drawer, zIndex: 91,
        borderRadius: '0 16px 16px 0', overflow: 'hidden', transform: shown ? 'none' : 'translateX(-100%)',
        transition: 'transform 250ms cubic-bezier(0.2,0,0,1)', display: 'flex', flexDirection: 'column',
      }}>
        <div style={{ height: 'calc(180px + env(safe-area-inset-top))', background: gradient, position: 'relative', overflow: 'hidden', flex: 'none' }}>
          <img src="ic_launcher_foreground.svg" alt="" style={{ position: 'absolute', width: '170px', height: '170px', right: '-24px', bottom: '-30px' }} />
          <div style={{ position: 'absolute', left: '20px', bottom: '18px' }}>
            <div style={text(30, 400, '#FFFFFF')}>Spice</div>
            <div style={text(14, 400, 'rgba(255,255,255,0.85)')}>Shopping list</div>
          </div>
        </div>
        <div style={{ height: '8px' }} />
        <DrawerRow label="Bundles" icon="Inventory2" color={Brand.Bundles} onClick={() => onNavigate({ kind: 'bundles' })} />
        <DrawerRow label="Lists" icon="List" color={Brand.ListsDrawer} onClick={() => onNavigate({ kind: 'lists' })} />
        <div style={{ height: '8px' }} />
        <div style={{ height: '1px', background: colors.divider }} />
        <DrawerRow label="Settings" icon="Settings" color={Brand.SettingsDrawer} onClick={() => onNavigate({ kind: 'settings' })} />
      </div>
    </Layer>
  )
}

function DrawerRow({ label, icon, color, onClick }: { label: string; icon: IconName; color: string; onClick: () => void }) {
  const { colors } = useTheme()
  const sp = useSp()
  return (
    <div class="rp" onClick={onClick} style={{ height: '60px', display: 'flex', alignItems: 'center', paddingLeft: '18px', cursor: 'pointer' }}>
      <div style={{ width: '32px', height: '32px', borderRadius: '9.6px', background: color, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={18} color="#FFFFFF" />
      </div>
      <div style={{ width: '26px' }} />
      <span style={text(sp(14), 500, colors.text1)}>{label}</span>
    </div>
  )
}

/** A web address in the notes: a link button left of the row's end badge (if any), opening the first one. */
function withLink(notes: string, show: boolean, end: JSX.Element | null): JSX.Element | null {
  const url = show ? findLinks(notes)[0]?.url : undefined
  if (!url) return end
  return <div style={{ display: 'flex', flex: 'none' }}><LinkBadge url={url} />{end ?? <div style={{ width: '16px', flex: 'none' }} />}</div>
}
