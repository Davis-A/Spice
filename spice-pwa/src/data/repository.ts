// Port of Repository.kt: the single write path. Every write stamps an HLC and appends to the change log.
//
// Each public write runs in one IndexedDB transaction (`tx`). Kotlin's nested calls (createListFromBundle calling
// createList and addItem, say) rely on Room transactions being re-entrant; here each such method has a private
// `…In(t, …)` form that takes the open transaction's DAOs, and the public method wraps it.
import type { Daos, SpiceDatabase } from './database'
import {
  FIELDS, Units, decodeRefs, encodeRefs, listRefOf, sameRef, sameRow, type Barcode, type Bundle, type BundleItem,
  type CatalogItem, type Category, type CombinedList, type EntityName, type ListRef,
  type Item, type ItemState, type ListCount, type ShoppingList,
} from './entities'
import { FractionalIndex, compareKeys } from './fractionalIndex'
import { Hlc, Ids, nameKey, normalizeName } from './hlc'
import { Query } from './observable'
import { Seed } from './seed'

/**
 * An item as shown: its category, and its name as spelled in this person's own catalogue. Names match ignoring
 * case and spacing, so on a shared list someone else's "baz" shows as your "BaZ". The stored item keeps the
 * spelling it was added with.
 */
export interface ItemView {
  readonly item: Item
  readonly category: Category
  readonly name: string
}
export interface BundleItemView {
  readonly item: BundleItem
  readonly category: Category
}
export interface CatalogView {
  readonly catalog: CatalogItem
  readonly category: Category
}

/** Everything needed to reverse one user action. */
export interface UndoToken {
  readonly restoreItems: readonly Item[]
  readonly deleteItemIds: readonly string[]
  readonly restoreCatalog: readonly CatalogItem[]
}

/** Kotlin's `UndoToken(...)` constructor with its defaults. */
export function undoToken(p: Partial<UndoToken> = {}): UndoToken {
  return { restoreItems: p.restoreItems ?? [], deleteItemIds: p.deleteItemIds ?? [], restoreCatalog: p.restoreCatalog ?? [] }
}

export interface BundleRow {
  readonly name: string
  readonly amount: number | null
  readonly unit: string
  readonly notes: string
}

const SIDE: ReadonlySet<ItemState> = new Set<ItemState>(['CART', 'NEXT'])

export class Repository {
  constructor(
    private readonly db: SpiceDatabase,
    private readonly hlc: Hlc,
    private readonly clock: () => number = Date.now,
  ) {}

  now(): number {
    return this.clock()
  }

  // ---------------------------------------------------------------- change log

  private async log(t: Daos, entity: EntityName, id: string, old: object | null, n: object, h: string) {
    const o = old as Record<string, unknown> | null, nv = n as Record<string, unknown>
    for (const f of FIELDS[entity]) {
      if (f === 'updatedAt') continue
      const v = nv[f] ?? null
      if (o == null || !Object.is(v, o[f] ?? null)) {
        await t.changeLog.compact(entity, id, f)
        await t.changeLog.insert({ entity, rowId: id, field: f, value: v == null ? null : String(v), hlc: h })
      }
    }
  }

  private async getRow(t: Daos, entity: EntityName, id: string): Promise<object | null> {
    switch (entity) {
      case 'list': return t.lists.get(id)
      case 'category': return t.categories.get(id)
      case 'catalog': return t.catalog.get(id)
      case 'barcode': return t.barcodes.get(id)
      case 'item': return t.items.get(id)
      case 'bundle': return t.bundles.get(id)
      case 'combined': return t.combined.get(id)
      case 'bundleItem': return t.bundles.getItem(id)
    }
  }

  private async upsertRow(t: Daos, entity: EntityName, row: object) {
    switch (entity) {
      case 'list': return t.lists.upsert(row as ShoppingList)
      case 'category': return t.categories.upsert(row as Category)
      case 'catalog': return t.catalog.upsert(row as CatalogItem)
      case 'barcode': return t.barcodes.upsert(row as Barcode)
      case 'item': return t.items.upsert(row as Item)
      case 'bundle': return t.bundles.upsert(row as Bundle)
      case 'combined': return t.combined.upsert(row as CombinedList)
      case 'bundleItem': return t.bundles.upsertItem(row as BundleItem)
    }
  }

  /** Kotlin's `put` overloads: stamp, log the changed fields, store. */
  private async put<T extends { id: string }>(t: Daos, entity: EntityName, row: T) {
    const h = this.hlc.now()
    const n = { ...row, updatedAt: h }
    await this.log(t, entity, row.id, await this.getRow(t, entity, row.id), n, h)
    await this.upsertRow(t, entity, n)
  }

  private tx<T>(block: (t: Daos) => Promise<T>): Promise<T> {
    return this.db.withTransaction(block)
  }

  // ---------------------------------------------------------------- seed

  /**
   * First run: the starter categories, catalogue and list. Later runs: the starter items added since
   * `catalogVersion`, the catalogue version this device last seeded. Returns the version now seeded, to keep.
   */
  async ensureSeeded(catalogVersion: number = Seed.CATALOG_VERSION): Promise<number> {
    await this.tx(async (t) => {
      const now = this.clock()
      const h = this.hlc.now()
      if ((await t.categories.all()).length > 0) await this.addStarterItemsSince(t, catalogVersion)
      else {
        const keys = FractionalIndex.sequence(Seed.categories.length)
        await t.categories.insertIgnore(Seed.categories.map(([key, name, color], i): Category => ({
          id: Seed.categoryId(key), name, nameKey: nameKey(name), colorIndex: color, sortKey: keys[i], createdAt: now,
          updatedAt: h, deleted: false,
        })))
        await t.catalog.insertIgnore(Seed.catalog.map(([cat, name]): CatalogItem => ({
          id: Ids.seedId(`catalog:${nameKey(name)}`), name, nameKey: nameKey(name), categoryId: Seed.categoryId(cat),
          lastBoughtAt: null, timesUsed: 0, createdAt: now, updatedAt: h, deleted: false,
        })))
      }
      if ((await t.lists.all()).length === 0) {
        await t.lists.upsert({
          id: Seed.MAIN_LIST_ID, name: Seed.MAIN_LIST_NAME, nameKey: nameKey(Seed.MAIN_LIST_NAME),
          sortKey: FractionalIndex.between(null, null), sideActivityAt: null, createdAt: now, updatedAt: h, deleted: false,
          accountId: null, remoteId: null, ownerName: null, canWrite: true,
        })
      }
    })
    return Seed.CATALOG_VERSION
  }

  /**
   * New starter items for an existing catalogue. These go through the change log (unlike the first-run seed, which
   * the first sync uploads), so they reach the server. An item is skipped if its id is already here, even deleted
   * (you deleted it, or another device added it first), or if you have your own item with that name.
   */
  private async addStarterItemsSince(t: Daos, version: number) {
    for (const [v, names] of Seed.added) {
      if (v <= version) continue
      for (const name of names) {
        const key = nameKey(name)
        const id = Ids.seedId(`catalog:${key}`)
        if ((await t.catalog.get(id)) || (await t.catalog.byKey(key))) continue
        const cat = Seed.categoryId(Seed.catalog.find(([, n]) => nameKey(n) === key)![0])
        const categoryId = (await t.categories.get(cat))?.deleted === false ? cat : Seed.UNCATEGORIZED_ID
        await this.put(t, 'catalog', {
          id, name, nameKey: key, categoryId, lastBoughtAt: null, timesUsed: 0, createdAt: this.clock(), updatedAt: '',
          deleted: false,
        } satisfies CatalogItem)
      }
    }
  }

  // ---------------------------------------------------------------- observation

  private query<T>(initial: T, load: (t: Daos) => Promise<T>, tables: (keyof SpiceDatabase['changes'])[]): Query<T> {
    return new Query(initial, () => this.db.read(load), tables.map((s) => this.db.changes[s]))
  }

  observeLists(): Query<ShoppingList[]> {
    return this.query([], (t) => t.lists.all(), ['lists'])
  }

  observeCategories(): Query<Category[]> {
    return this.query([], (t) => t.categories.all(), ['categories'])
  }

  observeBuyCounts(): Query<ListCount[]> {
    return this.query([], (t) => t.items.buyCounts(), ['items'])
  }

  private categoryResolver(cats: Category[], cat: CatalogItem[]): (key: string) => Category {
    const byId = new Map(cats.map((c) => [c.id, c]))
    const uncategorized: Category = byId.get(Seed.UNCATEGORIZED_ID) ?? cats[0] ?? {
      id: Seed.UNCATEGORIZED_ID, name: 'Uncategorised', nameKey: 'uncategorised', colorIndex: 0, sortKey: 'a0',
      createdAt: 0, updatedAt: '', deleted: false,
    }
    const byKey = new Map(cat.map((c) => [c.nameKey, byId.get(c.categoryId) ?? uncategorized]))
    return (key) => byKey.get(key) ?? uncategorized
  }

  observeListItems(listId: string): Query<ItemView[]> {
    return this.itemViews(async (t) => t.items.allInList(listId))
  }

  /** Items on every list, yours and shared with you, for the All lists view. */
  observeAllListItems(): Query<ItemView[]> {
    return this.itemViews(async (t) => {
      const live = new Set((await t.lists.all()).map((l) => l.id))
      return (await t.items.allInState('BUY')).concat(await t.items.allInState('CART'), await t.items.allInState('NEXT'))
        .filter((i) => live.has(i.listId))
    })
  }

  private itemViews(source: (t: Daos) => Promise<Item[]>): Query<ItemView[]> {
    return this.query([], async (t) => {
      const its = await source(t)
      const cats = await t.categories.all()
      const cat = await t.catalog.all()
      const resolve = this.categoryResolver(cats, cat)
      const spelling = new Map(cat.map((c) => [c.nameKey, c.name]))
      return its.map((it) => ({ item: it, category: resolve(it.nameKey), name: spelling.get(it.nameKey) ?? it.name }))
    }, ['items', 'categories', 'catalog'])
  }

  observeCatalog(): Query<CatalogView[]> {
    return this.query([], async (t) => {
      const cat = await t.catalog.all()
      const resolve = this.categoryResolver(await t.categories.all(), cat)
      return cat.map((c) => ({ catalog: c, category: resolve(c.nameKey) }))
    }, ['catalog', 'categories'])
  }

  observeRecentlyBought(limit: number): Query<CatalogItem[]> {
    return this.query([], (t) => t.catalog.recentlyBought(limit), ['catalog'])
  }

  /** The item (deleted or not), or null if there's no such row. */
  observeItem(id: string): Query<Item | null> {
    return this.query(null, (t) => t.items.get(id), ['items'])
  }

  observeBundleItem(id: string): Query<BundleItem | null> {
    return this.query(null, (t) => t.bundles.getItem(id), ['bundle_items'])
  }

  observeBundles(): Query<Bundle[]> {
    return this.query([], (t) => t.bundles.all(), ['bundles'])
  }

  observeBundle(id: string): Query<Bundle | null> {
    return this.query(null, (t) => t.bundles.get(id), ['bundles'])
  }

  observeAllBundleItems(): Query<BundleItem[]> {
    return this.query([], (t) => t.bundles.allItems(), ['bundle_items'])
  }

  observeBundleItems(bundleId: string): Query<BundleItemView[]> {
    return this.query([], async (t) => {
      const its = await t.bundles.items(bundleId)
      const resolve = this.categoryResolver(await t.categories.all(), await t.catalog.all())
      return its.map((it) => ({ item: it, category: resolve(it.nameKey) }))
    }, ['bundle_items', 'categories', 'catalog'])
  }

  async bundleItems(bundleId: string): Promise<BundleItem[]> {
    return this.db.bundles().items(bundleId)
  }

  async categoryFor(name: string): Promise<Category> {
    return this.db.read(async (t) => {
      const c = await t.catalog.byKey(nameKey(name))
      const cat = c ? await t.categories.get(c.categoryId) : null
      return cat && !cat.deleted ? cat : (await t.categories.get(Seed.UNCATEGORIZED_ID))!
    })
  }

  async catalogFor(name: string): Promise<CatalogItem | null> {
    return this.db.catalog().byKey(nameKey(name))
  }

  observeBarcodes(catalogItemId: string): Query<Barcode[]> {
    return this.query([], (t) => t.barcodes.forItem(catalogItemId), ['barcodes'])
  }

  // ---------------------------------------------------------------- catalogue

  /** Make sure a catalogue entry exists for `name`; bumps usage. Returns the canonical entry. */
  private async touchCatalog(t: Daos, name: string, bump = true, categoryId: string | null = null): Promise<CatalogItem> {
    const key = nameKey(name)
    const existing = await t.catalog.byKey(key)
    const now = this.clock()
    if (existing != null) {
      const upd = { ...existing, timesUsed: bump ? existing.timesUsed + 10 : existing.timesUsed }
      if (!sameRow('catalog', upd, existing)) await this.put(t, 'catalog', upd)
      return upd
    }
    const c: CatalogItem = {
      id: Ids.newId(now), name: normalizeName(name), nameKey: key, categoryId: categoryId ?? Seed.UNCATEGORIZED_ID,
      lastBoughtAt: null, timesUsed: bump ? 10 : 0, createdAt: now, updatedAt: '', deleted: false,
    }
    await this.put(t, 'catalog', c)
    return c
  }

  async removeFromCatalog(id: string): Promise<void> {
    await this.tx(async (t) => {
      const c = await t.catalog.get(id)
      if (c) await this.put(t, 'catalog', { ...c, deleted: true })
    })
  }

  /** Change the category of every item called `name`. */
  async setCategoryForName(name: string, categoryId: string): Promise<void> {
    await this.tx(async (t) => {
      const c = await this.touchCatalog(t, name, false)
      if (c.categoryId !== categoryId) await this.put(t, 'catalog', { ...c, categoryId })
    })
  }

  // ---------------------------------------------------------------- items

  private async topKey(t: Daos, listId: string, state: ItemState): Promise<string> {
    const keys = (await t.items.inState(listId, state)).map((i) => i.sortKey)
    const first = keys.length ? keys.reduce((a, b) => (compareKeys(a, b) <= 0 ? a : b)) : null
    return FractionalIndex.between(null, first)
  }

  private async touchSide(t: Daos, listId: string) {
    const l = await t.lists.get(listId)
    if (l) await this.put(t, 'list', { ...l, sideActivityAt: this.clock() })
  }

  /**
   * Add `name` to a list tab. If `merge` and the same name with the same unit kind is already in that tab,
   * quantities are summed instead. Returns the item's id and how to undo.
   */
  async addItem(
    listId: string, state: ItemState, name: string, merge: boolean, bundleName: string | null = null,
    amount: number | null = null, unit: string = Units.UNIT, notes = '',
  ): Promise<[string, UndoToken]> {
    return this.tx((t) => this.addItemIn(t, listId, state, name, merge, bundleName, amount, unit, notes))
  }

  private async addItemIn(
    t: Daos, listId: string, state: ItemState, name: string, merge: boolean, bundleName: string | null = null,
    amount: number | null = null, unit: string = Units.UNIT, notes = '',
  ): Promise<[string, UndoToken]> {
    const canonical = await this.touchCatalog(t, name)
    const now = this.clock()
    if (merge) {
      const existing = (await t.items.findSame(listId, state, canonical.nameKey))
        .find((it) => Units.mergeInto(it.amount, it.unit, amount, unit) != null)
      if (existing) {
        const merged = Units.mergeInto(existing.amount, existing.unit, amount, unit)
        await this.put(t, 'item', { ...existing, amount: merged, notes: existing.notes || notes })
        if (state === 'CART' || state === 'NEXT') await this.touchSide(t, listId)
        return [existing.id, undoToken({ restoreItems: [existing] })]
      }
    }
    const item: Item = {
      id: Ids.newId(now), listId, state, name: canonical.name, nameKey: canonical.nameKey, bundleName, notes, amount,
      unit, sortKey: await this.topKey(t, listId, state), addedAt: now, stateChangedAt: now, createdAt: now,
      updatedAt: '', deleted: false,
    }
    await this.put(t, 'item', item)
    if (state === 'CART' || state === 'NEXT') await this.touchSide(t, listId)
    return [item.id, undoToken({ deleteItemIds: [item.id] })]
  }

  /** Swipe moves. Returns how to undo it. */
  async moveItem(id: string, to: ItemState, toListId: string | null = null): Promise<UndoToken> {
    return this.tx((t) => this.moveItemIn(t, id, to, toListId))
  }

  private async moveItemIn(t: Daos, id: string, to: ItemState, toListId: string | null = null): Promise<UndoToken> {
    const old = await t.items.get(id)
    if (!old) return undoToken()
    const now = this.clock()
    const listId = toListId ?? old.listId
    const moved: Item = {
      ...old, state: to, listId, stateChangedAt: now,
      sortKey: to !== old.state || listId !== old.listId ? await this.topKey(t, listId, to) : old.sortKey,
    }
    await this.put(t, 'item', moved)
    if (SIDE.has(old.state) || SIDE.has(to)) await this.touchSide(t, listId)
    return undoToken({ restoreItems: [old] })
  }

  /** Bought: the item leaves the list and its catalogue entry remembers when (for suggestions and auto bundles). */
  async markBought(id: string): Promise<UndoToken> {
    return this.tx(async (t) => {
      const old = await t.items.get(id)
      if (!old) return undoToken()
      return this.bought(t, old, this.clock())
    })
  }

  private async bought(t: Daos, old: Item, boughtAt: number): Promise<UndoToken> {
    await this.put(t, 'item', { ...old, deleted: true })
    const entry = await t.catalog.byKey(old.nameKey)
    if (entry != null && (entry.lastBoughtAt ?? 0) < boughtAt) await this.put(t, 'catalog', { ...entry, lastBoughtAt: boughtAt })
    if (SIDE.has(old.state)) await this.touchSide(t, old.listId)
    return undoToken({ restoreItems: [old], restoreCatalog: entry ? [entry] : [] })
  }

  async deleteItem(id: string): Promise<UndoToken> {
    return this.tx(async (t) => {
      const old = await t.items.get(id)
      if (!old) return undoToken()
      await this.put(t, 'item', { ...old, deleted: true })
      return undoToken({ restoreItems: [old] })
    })
  }

  async deleteItems(ids: Iterable<string>): Promise<void> {
    await this.tx(async (t) => {
      for (const id of ids) {
        const it = await t.items.get(id)
        if (it) await this.put(t, 'item', { ...it, deleted: true })
      }
    })
  }

  async undo(token: UndoToken): Promise<void> {
    await this.tx(async (t) => {
      for (const it of token.restoreItems) await this.put(t, 'item', it)
      for (const c of token.restoreCatalog) await this.put(t, 'catalog', c)
      for (const id of token.deleteItemIds) {
        const it = await t.items.get(id)
        if (it) await this.put(t, 'item', { ...it, deleted: true })
      }
    })
  }

  async updateItem(id: string, transform: (item: Item) => Item): Promise<void> {
    await this.tx(async (t) => {
      const old = await t.items.get(id)
      if (!old) return
      let n = transform(old)
      if (n.name !== old.name) {
        const c = await this.touchCatalog(t, n.name, false)
        n = { ...n, name: normalizeName(n.name), nameKey: c.nameKey }
      }
      if (!sameRow('item', n, old)) await this.put(t, 'item', n)
    })
  }

  /** Manual reorder: place `id` between two neighbours' keys (either may be null). */
  async reorderItem(id: string, beforeKey: string | null, afterKey: string | null): Promise<void> {
    await this.tx(async (t) => {
      const old = await t.items.get(id)
      if (old) await this.put(t, 'item', { ...old, sortKey: FractionalIndex.between(beforeKey, afterKey) })
    })
  }

  async moveItemsToList(ids: Iterable<string>, listId: string, state: ItemState): Promise<void> {
    await this.tx(async (t) => {
      for (const id of ids) await this.moveItemIn(t, id, state, listId)
    })
  }

  /** Move items to `state`, each staying on its own list (selection in the All lists view). */
  async moveItemsInPlace(ids: Iterable<string>, state: ItemState): Promise<void> {
    await this.tx(async (t) => {
      for (const id of ids) await this.moveItemIn(t, id, state, null)
    })
  }

  // ---------------------------------------------------------------- end-of-trip sweep

  /** Returns the earliest time a sweep could next be due, or null if nothing is pending. */
  async sweep(inactiveMs: number, autoClear: boolean): Promise<number | null> {
    return this.tx(async (t) => {
      if (!autoClear) return null
      const now = this.clock()
      let nextDue: number | null = null
      for (const list of await t.lists.all()) {
        // A list shared with you read-only is swept by its owner, not here.
        if (!list.canWrite) continue
        const at = list.sideActivityAt
        if (at == null) continue
        if (now - at < inactiveMs) {
          nextDue = Math.min(nextDue ?? Number.MAX_SAFE_INTEGER, at + inactiveMs)
          continue
        }
        for (const it of await t.items.inState(list.id, 'NEXT')) {
          await this.put(t, 'item', { ...it, state: 'BUY', stateChangedAt: now, sortKey: await this.topKey(t, list.id, 'BUY') })
        }
        for (const it of await t.items.inState(list.id, 'CART')) {
          await this.bought(t, it, Math.min(it.stateChangedAt + inactiveMs, now))
        }
        const l = await t.lists.get(list.id)
        if (l) await this.put(t, 'list', { ...l, sideActivityAt: null })
      }
      return nextDue
    })
  }

  // ---------------------------------------------------------------- lists

  async listNameTaken(name: string, exceptId: string | null = null): Promise<boolean> {
    return nameTaken(await this.db.lists().all(), name, exceptId)
  }

  async createList(name: string): Promise<string> {
    return this.tx((t) => this.createListIn(t, name))
  }

  private async createListIn(t: Daos, name: string): Promise<string> {
    const now = this.clock()
    const last = maxKey((await t.lists.all()).map((l) => l.sortKey))
    const l: ShoppingList = {
      id: Ids.newId(now), name: normalizeName(name), nameKey: nameKey(name), sortKey: FractionalIndex.between(last, null),
      sideActivityAt: null, createdAt: now, updatedAt: '', deleted: false, accountId: null, remoteId: null,
      ownerName: null, canWrite: true,
    }
    await this.put(t, 'list', l)
    return l.id
  }

  async renameList(id: string, name: string): Promise<void> {
    await this.tx(async (t) => {
      const l = await t.lists.get(id)
      if (l) await this.put(t, 'list', { ...l, name: normalizeName(name), nameKey: nameKey(name) })
    })
  }

  async deleteList(id: string, moveTo: string | null): Promise<void> {
    await this.tx(async (t) => {
      const l = await t.lists.get(id)
      if (!l) return
      for (const it of await t.items.allInList(id)) {
        await this.put(t, 'item', moveTo != null ? { ...it, listId: moveTo } : { ...it, deleted: true })
      }
      await this.put(t, 'list', { ...l, deleted: true })
      await this.dropFromCombinedIn(t, [listRefOf(l)])
    })
  }

  // ---------------------------------------------------------------- combined lists

  observeCombinedLists(): Query<CombinedList[]> {
    return this.query([], (t) => t.combined.all(), ['combined_lists'])
  }

  async combinedNameTaken(name: string, exceptId: string | null = null): Promise<boolean> {
    return nameTaken(await this.db.combined().all(), name, exceptId)
  }

  /** A new combined list of `refs`, last in the order. Returns its id. */
  async createCombinedList(name: string, refs: readonly ListRef[]): Promise<string> {
    return this.tx(async (t) => {
      const now = this.clock()
      const all = await t.combined.all()
      const last = all.length ? all[all.length - 1].sortKey : null
      const c: CombinedList = {
        id: Ids.newId(now), name: normalizeName(name), nameKey: nameKey(name), sortKey: FractionalIndex.between(last, null),
        lists: encodeRefs(refs), createdAt: now, updatedAt: '', deleted: false,
      }
      await this.put(t, 'combined', c)
      return c.id
    })
  }

  async updateCombinedList(id: string, name: string, refs: readonly ListRef[]): Promise<void> {
    await this.tx(async (t) => {
      const c = await t.combined.get(id)
      if (c) await this.put(t, 'combined', { ...c, name: normalizeName(name), nameKey: nameKey(name), lists: encodeRefs(refs) })
    })
  }

  async deleteCombinedList(id: string): Promise<void> {
    await this.tx(async (t) => {
      const c = await t.combined.get(id)
      if (c) await this.put(t, 'combined', { ...c, deleted: true })
    })
  }

  /** Lists that have gone (deleted, or no longer shared with you) come out of every combined list. */
  async dropFromCombined(gone: readonly ListRef[]): Promise<void> {
    await this.tx((t) => this.dropFromCombinedIn(t, gone))
  }

  private async dropFromCombinedIn(t: Daos, gone: readonly ListRef[]) {
    if (!gone.length) return
    for (const c of await t.combined.all()) {
      const refs = decodeRefs(c.lists)
      const kept = refs.filter((r) => !gone.some((g) => sameRef(g, r)))
      if (kept.length !== refs.length) await this.put(t, 'combined', { ...c, lists: encodeRefs(kept) })
    }
  }

  async reorderList(id: string, beforeKey: string | null, afterKey: string | null): Promise<void> {
    await this.tx(async (t) => {
      const l = await t.lists.get(id)
      if (l) await this.put(t, 'list', { ...l, sortKey: FractionalIndex.between(beforeKey, afterKey) })
    })
  }

  // ---------------------------------------------------------------- categories

  async categoryNameTaken(name: string, exceptId: string | null = null): Promise<boolean> {
    return nameTaken(await this.db.categories().all(), name, exceptId)
  }

  async addCategory(name: string, colorIndex: number): Promise<string> {
    return this.tx(async (t) => {
      const now = this.clock()
      const last = maxKey((await t.categories.all()).map((c) => c.sortKey))
      const c: Category = {
        id: Ids.newId(now), name: normalizeName(name), nameKey: nameKey(name), colorIndex,
        sortKey: FractionalIndex.between(last, null), createdAt: now, updatedAt: '', deleted: false,
      }
      await this.put(t, 'category', c)
      return c.id
    })
  }

  async renameCategory(id: string, name: string): Promise<void> {
    await this.tx(async (t) => {
      const c = await t.categories.get(id)
      if (c) await this.put(t, 'category', { ...c, name: normalizeName(name), nameKey: nameKey(name) })
    })
  }

  async recolorCategory(id: string, colorIndex: number): Promise<void> {
    await this.tx(async (t) => {
      const c = await t.categories.get(id)
      if (c) await this.put(t, 'category', { ...c, colorIndex })
    })
  }

  async reorderCategory(id: string, beforeKey: string | null, afterKey: string | null): Promise<void> {
    await this.tx(async (t) => {
      const c = await t.categories.get(id)
      if (c) await this.put(t, 'category', { ...c, sortKey: FractionalIndex.between(beforeKey, afterKey) })
    })
  }

  async deleteCategory(id: string, moveTo: string | null): Promise<void> {
    await this.tx(async (t) => {
      if (id === Seed.UNCATEGORIZED_ID) return
      const target = moveTo ?? Seed.UNCATEGORIZED_ID
      for (const c of await t.catalog.inCategory(id)) await this.put(t, 'catalog', { ...c, categoryId: target })
      const c = await t.categories.get(id)
      if (c) await this.put(t, 'category', { ...c, deleted: true })
    })
  }

  // ---------------------------------------------------------------- barcodes

  async lookupBarcode(code: string): Promise<CatalogItem | null> {
    return this.db.read(async (t) => {
      const b = await t.barcodes.byCode(code)
      const c = b ? await t.catalog.get(b.catalogItemId) : null
      return c && !c.deleted ? c : null
    })
  }

  /** Link `code` to the catalogue item called `name` (creating it if needed). A code belongs to one item. */
  async linkBarcode(code: string, format: string, name: string): Promise<void> {
    await this.tx(async (t) => {
      const c = await this.touchCatalog(t, name, false)
      const existing = await t.barcodes.byCode(code)
      if (existing != null) {
        if (existing.catalogItemId !== c.id) await this.put(t, 'barcode', { ...existing, catalogItemId: c.id })
      } else {
        const now = this.clock()
        await this.put(t, 'barcode', {
          id: Ids.newId(now), code, format, catalogItemId: c.id, createdAt: now, updatedAt: '', deleted: false,
        } satisfies Barcode)
      }
    })
  }

  async unlinkBarcode(id: string): Promise<void> {
    await this.tx(async (t) => {
      const b = await t.barcodes.get(id)
      if (b) await this.put(t, 'barcode', { ...b, deleted: true })
    })
  }

  // ---------------------------------------------------------------- bundles

  async bundleNameTaken(name: string, exceptId: string | null = null): Promise<boolean> {
    return nameTaken(await this.db.bundles().all(), name, exceptId)
  }

  async createBundle(name: string): Promise<string> {
    return this.tx((t) => this.createBundleIn(t, name))
  }

  private async createBundleIn(t: Daos, name: string): Promise<string> {
    const now = this.clock()
    const last = maxKey((await t.bundles.all()).map((b) => b.sortKey))
    const b: Bundle = {
      id: Ids.newId(now), name: normalizeName(name), nameKey: nameKey(name), sortKey: FractionalIndex.between(last, null),
      createdAt: now, updatedAt: '', deleted: false,
    }
    await this.put(t, 'bundle', b)
    return b.id
  }

  async renameBundle(id: string, name: string): Promise<void> {
    await this.tx(async (t) => {
      const b = await t.bundles.get(id)
      if (b) await this.put(t, 'bundle', { ...b, name: normalizeName(name), nameKey: nameKey(name) })
    })
  }

  async deleteBundle(id: string): Promise<void> {
    await this.tx(async (t) => {
      for (const it of await t.bundles.items(id)) await this.put(t, 'bundleItem', { ...it, deleted: true })
      const b = await t.bundles.get(id)
      if (b) await this.put(t, 'bundle', { ...b, deleted: true })
    })
  }

  async reorderBundle(id: string, beforeKey: string | null, afterKey: string | null): Promise<void> {
    await this.tx(async (t) => {
      const b = await t.bundles.get(id)
      if (b) await this.put(t, 'bundle', { ...b, sortKey: FractionalIndex.between(beforeKey, afterKey) })
    })
  }

  async addBundleItem(
    bundleId: string, name: string, merge: boolean, amount: number | null = null, unit: string = Units.UNIT, notes = '',
  ): Promise<string> {
    return this.tx((t) => this.addBundleItemIn(t, bundleId, name, merge, amount, unit, notes))
  }

  private async addBundleItemIn(
    t: Daos, bundleId: string, name: string, merge: boolean, amount: number | null = null, unit: string = Units.UNIT,
    notes = '',
  ): Promise<string> {
    const c = await this.touchCatalog(t, name)
    const now = this.clock()
    if (merge) {
      const ex = (await t.bundles.findSame(bundleId, c.nameKey)).find((it) => Units.mergeInto(it.amount, it.unit, amount, unit) != null)
      if (ex) {
        await this.put(t, 'bundleItem', { ...ex, amount: Units.mergeInto(ex.amount, ex.unit, amount, unit) })
        return ex.id
      }
    }
    const keys = (await t.bundles.items(bundleId)).map((i) => i.sortKey)
    const first = keys.length ? keys.reduce((a, b) => (compareKeys(a, b) <= 0 ? a : b)) : null
    const bi: BundleItem = {
      id: Ids.newId(now), bundleId, name: c.name, nameKey: c.nameKey, notes, amount, unit,
      sortKey: FractionalIndex.between(null, first), addedAt: now, createdAt: now, updatedAt: '', deleted: false,
    }
    await this.put(t, 'bundleItem', bi)
    return bi.id
  }

  /** Deleting one bundle item must persist. Returns the item as it was, for undo. */
  async deleteBundleItem(id: string): Promise<BundleItem | null> {
    return this.tx(async (t) => {
      const old = await t.bundles.getItem(id)
      if (!old) return null
      await this.put(t, 'bundleItem', { ...old, deleted: true })
      return old
    })
  }

  async restoreBundleItem(old: BundleItem): Promise<void> {
    await this.tx((t) => this.put(t, 'bundleItem', old))
  }

  async updateBundleItem(id: string, transform: (item: BundleItem) => BundleItem): Promise<void> {
    await this.tx(async (t) => {
      const old = await t.bundles.getItem(id)
      if (!old) return
      let n = transform(old)
      if (n.name !== old.name) {
        const c = await this.touchCatalog(t, n.name, false)
        n = { ...n, name: normalizeName(n.name), nameKey: c.nameKey }
      }
      if (!sameRow('bundleItem', n, old)) await this.put(t, 'bundleItem', n)
    })
  }

  async reorderBundleItem(id: string, beforeKey: string | null, afterKey: string | null): Promise<void> {
    await this.tx(async (t) => {
      const b = await t.bundles.getItem(id)
      if (b) await this.put(t, 'bundleItem', { ...b, sortKey: FractionalIndex.between(beforeKey, afterKey) })
    })
  }

  /** Add chosen bundle rows to a list; `servings` multiplies amounts. */
  async addBundleToList(listId: string, bundleName: string | null, rows: readonly BundleRow[], servings: number, merge: boolean): Promise<void> {
    await this.tx(async (t) => {
      for (const r of rows) {
        const amt = servings > 1 ? (r.amount ?? 1.0) * servings : r.amount
        await this.addItemIn(t, listId, 'BUY', r.name, merge, bundleName, amt, r.unit, r.notes)
      }
    })
  }

  /** Returns the new list's name (the bundle's, numbered if taken). */
  async createListFromBundle(bundleId: string): Promise<string> {
    return this.tx(async (t) => {
      const b = (await t.bundles.get(bundleId))!
      let name = b.name
      let n = 1
      while (nameTaken(await t.lists.all(), name)) name = `${b.name} (${n++})`
      const listId = await this.createListIn(t, name)
      const its = (await t.bundles.items(bundleId)).sort((x, y) => compareKeys(x.sortKey, y.sortKey)).reverse()
      for (const it of its) {
        await this.addItemIn(t, listId, 'BUY', it.name, false, b.name, it.amount, it.unit, it.notes)
      }
      return name
    })
  }

  async createBundleFromItems(name: string, itemIds: Iterable<string>): Promise<string> {
    return this.tx(async (t) => {
      const id = await this.createBundleIn(t, name)
      const items: Item[] = []
      for (const i of itemIds) {
        const it = await t.items.get(i)
        if (it) items.push(it)
      }
      for (const it of items) await this.addBundleItemIn(t, id, it.name, true, it.amount, it.unit, it.notes)
      return id
    })
  }

  async bundleRowsFor(bundleId: string): Promise<BundleRow[]> {
    return (await this.db.bundles().items(bundleId))
      .sort((a, b) => compareKeys(a.sortKey, b.sortKey))
      .map((it) => ({ name: it.name, amount: it.amount, unit: it.unit, notes: it.notes }))
  }

  /** Whether the to-buy list already has enough of `row`, for "Untick items already on the list". */
  async covered(listId: string, row: BundleRow): Promise<boolean> {
    const have = await this.db.items().findSame(listId, 'BUY', nameKey(row.name))
    const needUnit = Units.of(row.unit)
    const need = (row.amount ?? 1.0) * needUnit.factor
    const total = have
      .filter((it) => Units.of(it.unit).kind === needUnit.kind)
      .reduce((s, it) => s + (it.amount ?? 1.0) * Units.of(it.unit).factor, 0)
    return have.length > 0 && total >= need
  }

  async changeLogSize(): Promise<number> {
    return this.db.changeLog().count()
  }
}

function nameTaken(rows: readonly { id: string; nameKey: string }[], name: string, exceptId: string | null = null) {
  const key = nameKey(name)
  return rows.some((r) => r.nameKey === key && r.id !== exceptId)
}

function maxKey(keys: string[]): string | null {
  return keys.length ? keys.reduce((a, b) => (compareKeys(a, b) >= 0 ? a : b)) : null
}
