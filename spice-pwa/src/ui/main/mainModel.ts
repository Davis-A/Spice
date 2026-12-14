// The main screen's state and actions: a port of ui/main/MainViewModel.kt.
import type { SpiceApp } from '../../app'
import type { BundleRow, CatalogView, ItemView, UndoToken } from '../../data/repository'
import type { Bundle, CombinedList, ItemState, ShoppingList } from '../../data/entities'
import { Units, decodeRefs, listRefOf, sameRef } from '../../data/entities'
import { nameKey } from '../../data/hlc'
import { ALL_LISTS, COMBINED_PREFIX, type Settings, type SortMethod } from '../../data/settings'
import { State, type Observable } from '../../data/observable'
import { SweepScheduler } from '../../work/sweep'
import { sectioned } from '../common/sections'

/** A snackbar request; `undo` non-null shows UNDO. */
export interface Toast {
  message: string
  undo?: UndoToken | null
  action?: string | null
  onAction?: (() => void) | null
}

/** A dropdown suggestion. */
export type Suggestion =
  | { kind: 'addNew'; title: string }
  | { kind: 'catalog'; title: string; view: CatalogView }
  | { kind: 'bundle'; title: string; bundleId: string | null; name: string; servings: number }

export const LATEST = 'Recent purchases (automatic)'

/** What a swipe does to an item. */
export type Swipe = { kind: 'move'; to: ItemState } | { kind: 'bought' } | { kind: 'delete' }

/** Derives a value from several observables; recomputes when any changes. */
function combine<T>(sources: Observable<unknown>[], f: () => T): State<T> {
  // (T is spelled out at call sites so a nullable result keeps its null.)
  const s = new State<T>(f())
  for (const src of sources) src.subscribe(() => s.set(f()))
  return s
}

interface View {
  readonly list: ShoppingList | null
  readonly listIds: readonly string[] | null
  readonly title: string | null
}

export class MainModel {
  readonly repo
  readonly settingsStore
  readonly settings: Observable<Settings>
  readonly lists: Observable<ShoppingList[]>
  readonly combinedLists: Observable<CombinedList[]>
  /** What's on screen: one list, or several (All lists, or a combined list). */
  private readonly view: State<View>
  /** Showing several lists together (All lists or a combined list) rather than one. */
  readonly multiView: State<boolean>
  /** "All lists" or the combined list's name; null for a single list. */
  readonly viewTitle: State<string | null>
  /** The list being shown; null when showing several. */
  readonly currentList: State<ShoppingList | null>
  readonly listsById: State<Map<string, ShoppingList>>
  readonly items = new State<ItemView[]>([])
  readonly buyCounts: State<Map<string, number>>
  readonly catalog: Observable<CatalogView[]>
  readonly bundles: Observable<Bundle[]>
  /** Signed in to a sync server: pull-to-refresh is only offered then. */
  readonly syncOn: State<boolean>
  /**
   * Changes the server hasn't confirmed yet (only when signed in): 'pending' while waiting or syncing, 'failed' when
   * the last attempt didn't get through (until the next one starts); null when there's nothing waiting.
   */
  readonly syncPending: State<'pending' | 'failed' | null>
  readonly selection = new State<Set<string>>(new Set())
  readonly toasts = new State<Toast | null>(null)
  private itemsOff: (() => void) | null = null
  private itemsFor: string | null | undefined = undefined

  constructor(private app: SpiceApp) {
    this.repo = app.repo
    this.settingsStore = app.settings
    this.settings = app.settings.settings
    this.lists = this.repo.observeLists()
    this.catalog = this.repo.observeCatalog()
    this.bundles = this.repo.observeBundles()
    // Keep the queries live for the app's lifetime (the Android ViewModel uses SharingStarted.Eagerly).
    this.catalog.subscribe(() => {})
    this.bundles.subscribe(() => {})
    this.combinedLists = this.repo.observeCombinedLists()
    this.view = combine<View>([this.lists, this.combinedLists, this.settings], () => {
      const ls = this.lists.get()
      const id = this.settings.get().currentListId
      if (id === ALL_LISTS) return { list: null, listIds: ls.map((l) => l.id), title: 'All lists' }
      if (id != null && id.startsWith(COMBINED_PREFIX)) {
        const c = this.combinedLists.get().find((x) => x.id === id.slice(COMBINED_PREFIX.length))
        if (c) return { list: null, listIds: [...this.membersOf(c, ls)], title: c.name }
        // A combined list deleted (perhaps on another device): back to the first list.
      }
      return { list: ls.find((l) => l.id === id) ?? ls[0] ?? null, listIds: null, title: null }
    })
    this.multiView = combine([this.view], () => this.view.get().listIds != null)
    this.viewTitle = combine<string | null>([this.view], () => this.view.get().title)
    this.currentList = combine<ShoppingList | null>([this.view], () => this.view.get().list)
    this.listsById = combine([this.lists], () => new Map(this.lists.get().map((l) => [l.id, l])))
    this.view.subscribe((v) => this.watchItems(v))
    this.watchItems(this.view.get())
    // e.g. "Family (Bob) is no longer shared with you", from sync.
    app.sync.notices.subscribe((n) => { if (n) this.toast({ message: n.message }) })
    const counts = this.repo.observeBuyCounts()
    this.buyCounts = combine([counts], () => new Map(counts.get().map((c) => [c.listId, c.n])))
    this.syncOn = combine([app.settings.syncConfig], () => app.settings.syncConfig.get() != null)
    this.syncPending = combine<'pending' | 'failed' | null>([app.sync.pending, app.sync.status], () => {
      if (!app.sync.pending.get()) return null
      const s = app.sync.status.get()
      return s.error != null && !s.running ? 'failed' : 'pending'
    })
  }

  private watchItems(v: View) {
    const key = v.listIds ? 'multi:' + [...v.listIds].sort().join(',') : v.list?.id ?? null
    if (key === this.itemsFor) return
    this.itemsFor = key
    this.itemsOff?.()
    this.itemsOff = null
    if (v.listIds) {
      const ids = new Set(v.listIds)
      this.itemsOff = this.repo.observeAllListItems().subscribe((its) => this.items.set(its.filter((i) => ids.has(i.item.listId))))
    } else if (v.list) {
      this.itemsOff = this.repo.observeListItems(v.list.id).subscribe((its) => this.items.set(its))
    } else {
      this.items.set([])
    }
  }

  /** Lists that adding here can go to: the writable lists in what's shown. */
  addableLists(): ShoppingList[] {
    const v = this.view.get()
    if (!v.listIds) return this.writableLists().filter((l) => l.id === v.list?.id)
    const ids = new Set(v.listIds)
    return this.writableLists().filter((l) => ids.has(l.id))
  }

  /** Ids of a combined list's members on this device (members no longer here are left out). */
  membersOf(c: CombinedList, ls: readonly ShoppingList[] = this.lists.get()): Set<string> {
    const refs = decodeRefs(c.lists)
    return new Set(ls.filter((l) => refs.some((r) => sameRef(r, listRefOf(l)))).map((l) => l.id))
  }

  /** False for an item on a list someone shared with you read-only. */
  canWrite(item: ItemView): boolean {
    return this.listsById.get().get(item.item.listId)?.canWrite ?? true
  }

  /** Lists items can be added to: yours, and those shared with you to edit. */
  writableLists(): ShoppingList[] {
    return this.lists.get().filter((l) => l.canWrite)
  }

  private get listId(): string | null {
    return this.currentList.get()?.id ?? null
  }

  toast(t: Toast) {
    this.toasts.set(t)
  }

  /** Pull to refresh: sync now, and say so if it didn't work. */
  async refresh() {
    if (!(await this.app.sync.syncNow())) {
      this.toast({ message: `Couldn't sync: ${this.app.sync.status.get().error ?? 'unknown error'}` })
    }
  }

  // ------------------------------------------------------------------ add box

  suggestions(query: string, catalog: CatalogView[], includeBundles: boolean): Suggestion[] {
    const s = this.settings.get()
    const q = query.trim()
    const out: Suggestion[] = []
    const words = q.toLowerCase().replace(/\d+/g, ' ').split(/\s+/).filter((w) => w.length > 0)
    const longWords = words.filter((w) => w.length > 2)
    const useWords = longWords.length ? longWords : words
    const servings = parseInt(/(\d+)\s*$/.exec(q)?.[1] ?? '1', 10) || 1
    const starts = (cands: string[]) => cands.some((w) => useWords.some((u) => w.startsWith(u)))

    const exact = q ? catalog.find((c) => c.catalog.nameKey === nameKey(q)) ?? null : null
    if (q && !exact) out.push({ kind: 'addNew', title: q })
    if (exact) out.push({ kind: 'catalog', title: exact.catalog.name, view: exact })

    if (includeBundles) {
      if (s.generateBundles && (useWords.length === 0 || starts('latest purchases'.split(' ')))) {
        out.push({ kind: 'bundle', title: `Bundle: ${LATEST}`, bundleId: null, name: LATEST, servings })
      }
      for (const b of this.bundles.get()) {
        if (useWords.length === 0 || starts(b.nameKey.split(' '))) {
          out.push({ kind: 'bundle', title: `Bundle: ${b.name}`, bundleId: b.id, name: b.name, servings })
        }
      }
    }

    const matches = catalog
      .filter((c) => c !== exact)
      .filter((cv) => useWords.length === 0 || starts(cv.catalog.nameKey.split(' ')) ||
        (q.length >= 3 && starts(cv.category.nameKey.split(' '))))
      .sort((a, b) => b.catalog.timesUsed - a.catalog.timesUsed || (a.catalog.nameKey < b.catalog.nameKey ? -1 : a.catalog.nameKey > b.catalog.nameKey ? 1 : 0))
    for (const m of matches) out.push({ kind: 'catalog', title: m.catalog.name, view: m })
    return out
  }

  /** Enter / ✓: exact catalogue match, else a new item. */
  addTyped(text: string, state: ItemState, toListId: string | null = null) {
    const t = text.trim()
    if (t) this.addName(t, state, toListId)
  }

  /** Adds to `toListId`, or to the list being shown. */
  addName(name: string, state: ItemState, toListId: string | null = null) {
    const id = toListId ?? this.listId
    if (!id) return
    void (async () => {
      await this.repo.addItem(id, state, name, this.settings.get().mergeExisting)
      if (state === 'CART' || state === 'NEXT') SweepScheduler.reschedule(this.app)
    })()
  }

  removeFromCatalog(catalogId: string) {
    void this.repo.removeFromCatalog(catalogId)
  }

  async bundleRows(s: Extract<Suggestion, { kind: 'bundle' }>): Promise<BundleRow[]> {
    if (s.bundleId == null) {
      const size = this.settings.get().autoBundleSize
      return this.catalog.get()
        .filter((c) => c.catalog.lastBoughtAt != null)
        .sort((a, b) => (b.catalog.lastBoughtAt! - a.catalog.lastBoughtAt!) || (a.catalog.nameKey < b.catalog.nameKey ? -1 : 1))
        .slice(0, size)
        .map((c) => ({ name: c.catalog.name, amount: null, unit: 'unit', notes: '' }))
    }
    return this.repo.bundleRowsFor(s.bundleId)
  }

  async covered(row: BundleRow, toListId: string | null = null): Promise<boolean> {
    const id = toListId ?? this.listId
    return id ? this.repo.covered(id, row) : false
  }

  addBundle(s: Extract<Suggestion, { kind: 'bundle' }>, rows: BundleRow[], toListId: string | null = null) {
    const id = toListId ?? this.listId
    if (!id) return
    void (async () => {
      await this.repo.addBundleToList(id, s.bundleId == null ? null : s.name, rows, s.servings, this.settings.get().mergeExisting)
      if (s.bundleId == null) {
        await this.settingsStore.setAutoBundleSize(Math.max(10, Math.min(30, Math.floor(rows.length * 1.25))))
      }
    })()
  }

  // ------------------------------------------------------------------ swipes

  swipe(item: ItemView, swipe: Swipe) {
    void (async () => {
      const name = item.name
      if (swipe.kind === 'delete') this.toast({ message: `${name} removed`, undo: await this.repo.deleteItem(item.item.id) })
      else if (swipe.kind === 'bought') this.toast({ message: `${name} bought`, undo: await this.repo.markBought(item.item.id) })
      else {
        const undo = await this.repo.moveItem(item.item.id, swipe.to, null)
        const msg = swipe.to === 'CART' ? `${name} is in the trolley` : swipe.to === 'NEXT' ? `${name} saved for later` : `${name} is back on the list`
        this.toast({ message: msg, undo })
      }
      SweepScheduler.reschedule(this.app)
    })()
  }

  undo(token: UndoToken) {
    void (async () => {
      await this.repo.undo(token)
      SweepScheduler.reschedule(this.app)
    })()
  }

  reorder(id: string, before: string | null, after: string | null, newCategoryId: string | null, name: string) {
    void (async () => {
      await this.repo.reorderItem(id, before, after)
      if (newCategoryId != null) await this.repo.setCategoryForName(name, newCategoryId)
    })()
  }

  // ------------------------------------------------------------------ lists & menus

  switchList(id: string) {
    void this.settingsStore.setCurrentList(id)
    this.selection.set(new Set())
  }

  createList(name: string) {
    void (async () => {
      const id = await this.repo.createList(name)
      await this.settingsStore.setCurrentList(id)
    })()
  }

  listNameTaken(name: string) {
    return this.repo.listNameTaken(name, null)
  }

  setSort(m: SortMethod) {
    void this.settingsStore.setSort(m)
    if (m === 'MANUAL') this.toast({ message: 'Hold and drag to rearrange', action: 'Got it' })
  }

  shareText(): string {
    const l = this.currentList.get()
    if (!l && !this.multiView.get()) return ''
    const s = this.settings.get()
    const buy = this.items.get().filter((i) => i.item.state === 'BUY')
    const rows = sectioned(buy.map((i) => ({ value: i, key: i.item.id, name: i.item.name, category: i.category, sortKey: i.item.sortKey, time: i.item.addedAt })), s.sort)
    let sb = `${l?.name ?? this.viewTitle.get() ?? 'All lists'}\n\n`
    for (const r of rows) {
      if (r.kind === 'header') {
        if (s.sort === 'CATEGORY') sb += `\n${r.title}\n`
      } else {
        const i = r.value.item
        const amt = Units.describe(i.amount, i.unit)
        sb += `-${i.name}${amt ? ` (${amt})` : ''}\n`
      }
    }
    return sb
  }

  // ------------------------------------------------------------------ selection

  toggleSelect(id: string) {
    // Items on read-only lists can't be moved or deleted, so they can't be selected either.
    const iv = this.items.get().find((i) => i.item.id === id)
    if (iv && !this.canWrite(iv)) return
    const s = new Set(this.selection.get())
    if (s.has(id)) s.delete(id)
    else s.add(id)
    this.selection.set(s)
  }
  clearSelection() {
    this.selection.set(new Set())
  }
  deleteSelected() {
    void (async () => {
      await this.repo.deleteItems([...this.selection.get()])
      this.selection.set(new Set())
    })()
  }
  moveSelected(state: ItemState, toListId: string | null = null) {
    void (async () => {
      // In All lists, a state change leaves each item on its own list.
      if (toListId == null && this.multiView.get()) await this.repo.moveItemsInPlace([...this.selection.get()], state)
      else {
        const target = toListId ?? this.listId
        if (!target) return
        await this.repo.moveItemsToList([...this.selection.get()], target, state)
      }
      this.selection.set(new Set())
      SweepScheduler.reschedule(this.app)
    })()
  }
  bundleFromSelected(name: string) {
    void (async () => {
      await this.repo.createBundleFromItems(name, [...this.selection.get()])
      this.selection.set(new Set())
      this.toast({ message: `Bundle "${name}" made` })
    })()
  }
  bundleNameTaken(name: string) {
    return this.repo.bundleNameTaken(name, null)
  }

  // ------------------------------------------------------------------ barcode

  /** The catalogue name a barcode is linked to, if any (the All lists view adds it once a list is chosen). */
  async lookup(code: string): Promise<string | null> {
    return (await this.repo.lookupBarcode(code))?.name ?? null
  }

  /** Returns the catalogue name if `code` is known (then it's added), else null. */
  async scanned(code: string, state: ItemState): Promise<string | null> {
    const c = await this.repo.lookupBarcode(code)
    if (!c) return null
    const id = this.listId ?? (await new Promise<string>((res) => {
      const off = this.currentList.subscribe((l) => { if (l) { queueMicrotask(() => off()); res(l.id) } })
    }))
    const [, undo] = await this.repo.addItem(id, state, c.name, this.settings.get().mergeExisting)
    this.toast({ message: `Added ${c.name}`, undo })
    return c.name
  }

  linkAndAdd(code: string, format: string, name: string, state: ItemState, toListId: string | null = null) {
    const id = toListId ?? this.listId
    if (!id) return
    void (async () => {
      await this.repo.linkBarcode(code, format, name)
      await this.repo.addItem(id, state, name, this.settings.get().mergeExisting)
    })()
  }

  sweepNow() {
    void (async () => {
      const s = this.settings.get()
      await this.repo.sweep(s.inactiveMinutes * 60_000, !s.dontAutoClearCart)
      SweepScheduler.reschedule(this.app)
    })()
  }
}
