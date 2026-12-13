// Port of SpiceDatabase.kt and Daos.kt over IndexedDB (via `idb`).
//
// Room's `withTransaction` becomes `db.withTransaction(async (t) => …)`: one readwrite IndexedDB transaction over
// every store, with `t` giving DAOs bound to it. IndexedDB queues overlapping readwrite transactions, so two blocks
// never interleave. Inside a block, await only DAO calls (IndexedDB requests) and plain synchronous code: awaiting
// anything else (fetch, timers) lets the transaction auto-commit. Outside a block, `db.lists()` etc. give DAOs where
// each call runs in a transaction of its own.
//
// Every committed write fires that table's `Signal`, which is what makes the repository's observables update,
// whoever wrote (the UI, the sync engine, another code path).
import { openDB, type IDBPDatabase, type IDBPTransaction } from 'idb'
import type {
  Barcode, Bundle, BundleItem, CatalogItem, CombinedList, Category, ChangeLogEntry, Item, ItemState, ListCount, ShoppingList,
  SyncRow, SyncState,
} from './entities'
import { compareKeys } from './fractionalIndex'

export const STORES = [
  'lists', 'categories', 'catalog', 'barcodes', 'items', 'bundles', 'bundle_items', 'change_log', 'sync_rows',
  'sync_state', 'combined_lists',
] as const
export type StoreName = (typeof STORES)[number]
/** The IndexedDB schema version (see SpiceDatabase.open). */
export const VERSION = 2

/** A change notification for one table. Like a Query trigger, it calls back straight away on subscribe. */
export class Signal {
  private listeners = new Set<() => void>()
  subscribe(cb: () => void): () => void {
    this.listeners.add(cb)
    cb()
    return () => this.listeners.delete(cb)
  }
  fire() {
    for (const l of [...this.listeners]) l()
  }
}

// Typed as readwrite so writes type-check; a read-only transaction just never reaches them.
type Tx = IDBPTransaction<unknown, StoreName[], 'readwrite'>

/** How DAO calls reach IndexedDB: inside a caller's transaction, or one transaction per call. */
interface Ctx {
  run<T>(stores: StoreName[], write: boolean, fn: (tx: Tx) => Promise<T>): Promise<T>
}

class TxCtx implements Ctx {
  readonly touched = new Set<StoreName>()
  constructor(private tx: Tx, private writable: boolean) {}
  run<T>(stores: StoreName[], write: boolean, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (write) {
      if (!this.writable) throw new Error('write in a read-only transaction')
      stores.forEach((s) => this.touched.add(s))
    }
    return fn(this.tx)
  }
}

class AutoCtx implements Ctx {
  constructor(private db: IDBPDatabase, private signals: Record<StoreName, Signal>) {}
  async run<T>(stores: StoreName[], write: boolean, fn: (tx: Tx) => Promise<T>): Promise<T> {
    const tx = this.db.transaction(stores, write ? 'readwrite' : 'readonly') as unknown as Tx
    const done = tx.done
    let r: T
    try {
      r = await fn(tx)
    } catch (e) {
      done.catch(() => {})
      try { tx.abort() } catch { /* already finished */ }
      throw e
    }
    await done
    if (write) stores.forEach((s) => this.signals[s].fire())
    return r
  }
}

const byKey = <T extends { sortKey: string }>(a: T, b: T) => compareKeys(a.sortKey, b.sortKey)
const live = <T extends { deleted: boolean }>(rows: T[]) => rows.filter((r) => !r.deleted)

async function all<T>(tx: Tx, store: StoreName): Promise<T[]> {
  return (await tx.objectStore(store).getAll()) as T[]
}
async function one<T>(tx: Tx, store: StoreName, key: IDBValidKey): Promise<T | null> {
  return ((await tx.objectStore(store).get(key)) as T | undefined) ?? null
}
async function byIndex<T>(tx: Tx, store: StoreName, index: string, key: IDBValidKey): Promise<T[]> {
  return (await tx.objectStore(store).index(index).getAll(key)) as T[]
}
/** Insert unless a row with the same key exists (Room's OnConflictStrategy.IGNORE). */
async function insertIgnore(tx: Tx, store: StoreName, rows: readonly { id: string }[]) {
  const s = tx.objectStore(store)
  for (const r of rows) if ((await s.getKey(r.id)) === undefined) await s.put(r)
}

export class ListDao {
  constructor(private c: Ctx) {}
  /** Not deleted, by sortKey, then name (lists from different accounts can share a sort key). */
  all() {
    return this.c.run(['lists'], false, async (tx) =>
      live(await all<ShoppingList>(tx, 'lists')).sort((a, b) => byKey(a, b) || (a.nameKey < b.nameKey ? -1 : a.nameKey > b.nameKey ? 1 : 0)))
  }
  get(id: string) { return this.c.run(['lists'], false, (tx) => one<ShoppingList>(tx, 'lists', id)) }
  upsert(list: ShoppingList) { return this.c.run(['lists'], true, async (tx) => { await tx.objectStore('lists').put(list) }) }
  upsertAll(lists: readonly ShoppingList[]) {
    return this.c.run(['lists'], true, async (tx) => { for (const l of lists) await tx.objectStore('lists').put(l) })
  }
  allIds() { return this.c.run(['lists'], false, async (tx) => (await tx.objectStore('lists').getAllKeys()) as string[]) }
  byRemote(accountId: string, remoteId: string) {
    return this.c.run(['lists'], false, async (tx) =>
      (await all<ShoppingList>(tx, 'lists')).find((l) => l.accountId === accountId && l.remoteId === remoteId) ?? null)
  }
  shared() { return this.c.run(['lists'], false, async (tx) => (await all<ShoppingList>(tx, 'lists')).filter((l) => l.accountId != null)) }
  purge(id: string) { return this.c.run(['lists'], true, async (tx) => { await tx.objectStore('lists').delete(id) }) }
}

export class CategoryDao {
  constructor(private c: Ctx) {}
  all() { return this.c.run(['categories'], false, async (tx) => live(await all<Category>(tx, 'categories')).sort(byKey)) }
  get(id: string) { return this.c.run(['categories'], false, (tx) => one<Category>(tx, 'categories', id)) }
  upsert(c: Category) { return this.c.run(['categories'], true, async (tx) => { await tx.objectStore('categories').put(c) }) }
  insertIgnore(c: readonly Category[]) { return this.c.run(['categories'], true, (tx) => insertIgnore(tx, 'categories', c)) }
  allIds() { return this.c.run(['categories'], false, async (tx) => (await tx.objectStore('categories').getAllKeys()) as string[]) }
}

export class CatalogDao {
  constructor(private c: Ctx) {}
  /** Not deleted (no order). */
  all() { return this.c.run(['catalog'], false, async (tx) => live(await all<CatalogItem>(tx, 'catalog'))) }
  byKey(key: string) {
    return this.c.run(['catalog'], false, async (tx) => live(await byIndex<CatalogItem>(tx, 'catalog', 'nameKey', key))[0] ?? null)
  }
  get(id: string) { return this.c.run(['catalog'], false, (tx) => one<CatalogItem>(tx, 'catalog', id)) }
  inCategory(categoryId: string) {
    return this.c.run(['catalog'], false, async (tx) => live(await byIndex<CatalogItem>(tx, 'catalog', 'categoryId', categoryId)))
  }
  /** `ORDER BY lastBoughtAt DESC, name LIMIT :limit`. */
  recentlyBought(limit: number) {
    return this.c.run(['catalog'], false, async (tx) =>
      live(await all<CatalogItem>(tx, 'catalog'))
        .filter((c) => c.lastBoughtAt != null)
        .sort((a, b) => b.lastBoughtAt! - a.lastBoughtAt! || compareKeys(a.name, b.name))
        .slice(0, limit))
  }
  upsert(c: CatalogItem) { return this.c.run(['catalog'], true, async (tx) => { await tx.objectStore('catalog').put(c) }) }
  insertIgnore(c: readonly CatalogItem[]) { return this.c.run(['catalog'], true, (tx) => insertIgnore(tx, 'catalog', c)) }
  allIds() { return this.c.run(['catalog'], false, async (tx) => (await tx.objectStore('catalog').getAllKeys()) as string[]) }
}

export class BarcodeDao {
  constructor(private c: Ctx) {}
  byCode(code: string) {
    return this.c.run(['barcodes'], false, async (tx) => live(await byIndex<Barcode>(tx, 'barcodes', 'code', code))[0] ?? null)
  }
  /** Not deleted, by createdAt. */
  forItem(catalogItemId: string) {
    return this.c.run(['barcodes'], false, async (tx) =>
      live(await byIndex<Barcode>(tx, 'barcodes', 'catalogItemId', catalogItemId)).sort((a, b) => a.createdAt - b.createdAt))
  }
  get(id: string) { return this.c.run(['barcodes'], false, (tx) => one<Barcode>(tx, 'barcodes', id)) }
  upsert(b: Barcode) { return this.c.run(['barcodes'], true, async (tx) => { await tx.objectStore('barcodes').put(b) }) }
  allIds() { return this.c.run(['barcodes'], false, async (tx) => (await tx.objectStore('barcodes').getAllKeys()) as string[]) }
}

export class ItemDao {
  constructor(private c: Ctx) {}
  private inList(tx: Tx, listId: string) { return byIndex<Item>(tx, 'items', 'listId', listId) }
  /** Not deleted, in the list (Kotlin `observeList` / `allInList`). */
  allInList(listId: string) { return this.c.run(['items'], false, async (tx) => live(await this.inList(tx, listId))) }
  inState(listId: string, state: ItemState) {
    return this.c.run(['items'], false, async (tx) => live(await this.inList(tx, listId)).filter((i) => i.state === state))
  }
  allInState(state: ItemState) {
    return this.c.run(['items'], false, async (tx) => live(await all<Item>(tx, 'items')).filter((i) => i.state === state))
  }
  findSame(listId: string, state: ItemState, key: string) {
    return this.c.run(['items'], false, async (tx) =>
      live(await this.inList(tx, listId)).filter((i) => i.state === state && i.nameKey === key))
  }
  allWithName(key: string) { return this.c.run(['items'], false, async (tx) => live(await byIndex<Item>(tx, 'items', 'nameKey', key))) }
  count(listId: string) { return this.c.run(['items'], false, async (tx) => live(await this.inList(tx, listId)).length) }
  /** `SELECT listId, COUNT(*) … WHERE state = 'BUY' GROUP BY listId`. */
  buyCounts() {
    return this.c.run(['items'], false, async (tx) => {
      const n = new Map<string, number>()
      for (const i of live(await all<Item>(tx, 'items'))) if (i.state === 'BUY') n.set(i.listId, (n.get(i.listId) ?? 0) + 1)
      return [...n].sort(([a], [b]) => compareKeys(a, b)).map(([listId, c]): ListCount => ({ listId, n: c }))
    })
  }
  get(id: string) { return this.c.run(['items'], false, (tx) => one<Item>(tx, 'items', id)) }
  upsert(i: Item) { return this.c.run(['items'], true, async (tx) => { await tx.objectStore('items').put(i) }) }
  upsertAll(items: readonly Item[]) {
    return this.c.run(['items'], true, async (tx) => { for (const i of items) await tx.objectStore('items').put(i) })
  }
  /** Items (deleted ones too) on lists in your own account. */
  ownIds() {
    return this.c.run(['items', 'lists'], false, async (tx) => {
      const own = new Set((await all<ShoppingList>(tx, 'lists')).filter((l) => l.accountId == null).map((l) => l.id))
      return (await all<Item>(tx, 'items')).filter((i) => own.has(i.listId)).map((i) => i.id)
    })
  }
  idsInListIncludingDeleted(listId: string) {
    return this.c.run(['items'], false, async (tx) => (await this.inList(tx, listId)).map((i) => i.id))
  }
  purgeList(listId: string) {
    return this.c.run(['items'], true, async (tx) => {
      const s = tx.objectStore('items')
      for (const k of await s.index('listId').getAllKeys(listId)) await s.delete(k)
    })
  }
}

export class CombinedListDao {
  constructor(private c: Ctx) {}
  all() {
    return this.c.run(['combined_lists'], false, async (tx) =>
      live(await all<CombinedList>(tx, 'combined_lists')).sort((a, b) => byKey(a, b) || (a.nameKey < b.nameKey ? -1 : a.nameKey > b.nameKey ? 1 : 0)))
  }
  get(id: string) { return this.c.run(['combined_lists'], false, (tx) => one<CombinedList>(tx, 'combined_lists', id)) }
  upsert(c: CombinedList) { return this.c.run(['combined_lists'], true, async (tx) => { await tx.objectStore('combined_lists').put(c) }) }
  allIds() { return this.c.run(['combined_lists'], false, async (tx) => (await tx.objectStore('combined_lists').getAllKeys()) as string[]) }
}

export class BundleDao {
  constructor(private c: Ctx) {}
  all() { return this.c.run(['bundles'], false, async (tx) => live(await all<Bundle>(tx, 'bundles')).sort(byKey)) }
  get(id: string) { return this.c.run(['bundles'], false, (tx) => one<Bundle>(tx, 'bundles', id)) }
  /** Not deleted, in the bundle (no order). */
  items(bundleId: string) {
    return this.c.run(['bundle_items'], false, async (tx) => live(await byIndex<BundleItem>(tx, 'bundle_items', 'bundleId', bundleId)))
  }
  allItems() { return this.c.run(['bundle_items'], false, async (tx) => live(await all<BundleItem>(tx, 'bundle_items'))) }
  getItem(id: string) { return this.c.run(['bundle_items'], false, (tx) => one<BundleItem>(tx, 'bundle_items', id)) }
  findSame(bundleId: string, key: string) {
    return this.c.run(['bundle_items'], false, async (tx) =>
      live(await byIndex<BundleItem>(tx, 'bundle_items', 'bundleId', bundleId)).filter((i) => i.nameKey === key))
  }
  upsert(b: Bundle) { return this.c.run(['bundles'], true, async (tx) => { await tx.objectStore('bundles').put(b) }) }
  upsertItem(i: BundleItem) { return this.c.run(['bundle_items'], true, async (tx) => { await tx.objectStore('bundle_items').put(i) }) }
  allIds() { return this.c.run(['bundles'], false, async (tx) => (await tx.objectStore('bundles').getAllKeys()) as string[]) }
  allItemIds() { return this.c.run(['bundle_items'], false, async (tx) => (await tx.objectStore('bundle_items').getAllKeys()) as string[]) }
}

export class ChangeLogDao {
  constructor(private c: Ctx) {}
  compact(entity: string, rowId: string, field: string) {
    return this.c.run(['change_log'], true, async (tx) => {
      const s = tx.objectStore('change_log')
      for (const k of await s.index('entity_row_field').getAllKeys([entity, rowId, field])) await s.delete(k)
    })
  }
  insert(e: Omit<ChangeLogEntry, 'seq'>) {
    return this.c.run(['change_log'], true, async (tx) => (await tx.objectStore('change_log').add({ ...e })) as number)
  }
  count() { return this.c.run(['change_log'], false, (tx) => tx.objectStore('change_log').count()) }
  // ---- used by sync (SYNC.md, "Client")
  /** By seq. */
  all() { return this.c.run(['change_log'], false, (tx) => all<ChangeLogEntry>(tx, 'change_log')) }
  pendingFields(entity: string, rowId: string) {
    return this.c.run(['change_log'], false, async (tx) =>
      (await byIndex<ChangeLogEntry>(tx, 'change_log', 'entity_row', [entity, rowId])).map((e) => e.field))
  }
  clear(entity: string, rowId: string, upTo: number = Number.MAX_SAFE_INTEGER) {
    return this.c.run(['change_log'], true, async (tx) => {
      const s = tx.objectStore('change_log')
      for (const k of await s.index('entity_row').getAllKeys([entity, rowId])) if ((k as number) <= upTo) await s.delete(k)
    })
  }
  /** `SELECT MAX(seq)`. */
  latest() {
    return this.c.run(['change_log'], false, async (tx) => {
      const cur = await tx.objectStore('change_log').openKeyCursor(null, 'prev')
      return cur ? (cur.key as number) : null
    })
  }
}

export class SyncDao {
  constructor(private c: Ctx) {}
  row(entity: string, id: string) { return this.c.run(['sync_rows'], false, (tx) => one<SyncRow>(tx, 'sync_rows', [entity, id])) }
  putRow(r: SyncRow) { return this.c.run(['sync_rows'], true, async (tx) => { await tx.objectStore('sync_rows').put(r) }) }
  deleteRow(entity: string, id: string) {
    return this.c.run(['sync_rows'], true, async (tx) => { await tx.objectStore('sync_rows').delete([entity, id]) })
  }
  rowIds(entity: string, accountId: string) {
    return this.c.run(['sync_rows'], false, async (tx) =>
      (await byIndex<SyncRow>(tx, 'sync_rows', 'accountId', accountId)).filter((r) => r.entity === entity).map((r) => r.id))
  }
  deleteRowsFor(accountId: string) {
    return this.c.run(['sync_rows'], true, async (tx) => {
      const s = tx.objectStore('sync_rows')
      for (const k of await s.index('accountId').getAllKeys(accountId)) await s.delete(k)
    })
  }
  state(accountId: string, type: string) {
    return this.c.run(['sync_state'], false, async (tx) => (await one<SyncState>(tx, 'sync_state', [accountId, type]))?.state ?? null)
  }
  putState(s: SyncState) { return this.c.run(['sync_state'], true, async (tx) => { await tx.objectStore('sync_state').put(s) }) }
  deleteStatesFor(accountId: string) {
    return this.c.run(['sync_state'], true, async (tx) => {
      const s = tx.objectStore('sync_state')
      for (const k of await s.index('accountId').getAllKeys(accountId)) await s.delete(k)
    })
  }
  clearStates() { return this.c.run(['sync_state'], true, async (tx) => { await tx.objectStore('sync_state').clear() }) }
  clearRows() { return this.c.run(['sync_rows'], true, async (tx) => { await tx.objectStore('sync_rows').clear() }) }
}

/** Every DAO, bound to one way of reaching the database. */
export class Daos {
  readonly lists: ListDao
  readonly categories: CategoryDao
  readonly catalog: CatalogDao
  readonly barcodes: BarcodeDao
  readonly items: ItemDao
  readonly bundles: BundleDao
  readonly combined: CombinedListDao
  readonly changeLog: ChangeLogDao
  readonly sync: SyncDao
  constructor(c: Ctx) {
    this.lists = new ListDao(c)
    this.categories = new CategoryDao(c)
    this.catalog = new CatalogDao(c)
    this.barcodes = new BarcodeDao(c)
    this.items = new ItemDao(c)
    this.bundles = new BundleDao(c)
    this.combined = new CombinedListDao(c)
    this.changeLog = new ChangeLogDao(c)
    this.sync = new SyncDao(c)
  }
}

export class SpiceDatabase {
  /** One change signal per table, fired after each committed write to it. */
  readonly changes: Record<StoreName, Signal>
  private readonly auto: Daos

  private constructor(readonly idb: IDBPDatabase) {
    this.changes = Object.fromEntries(STORES.map((s) => [s, new Signal()])) as Record<StoreName, Signal>
    this.auto = new Daos(new AutoCtx(idb, this.changes))
  }

  /** Open (creating if needed) the database. `factory` lets tests use a separate fake IndexedDB. */
  static async open(name = 'spice', factory?: IDBFactory): Promise<SpiceDatabase> {
    // Versions: 1 the first release; 2 adds combined lists. Each step runs once, in order, on older databases.
    const upgrade = (db: IDBPDatabase, oldVersion: number) => {
      if (oldVersion < 1) v1(db)
      if (oldVersion < 2) db.createObjectStore('combined_lists', { keyPath: 'id' })
    }
    const v1 = (db: IDBPDatabase) => {
      db.createObjectStore('lists', { keyPath: 'id' })
      db.createObjectStore('categories', { keyPath: 'id' })
      const catalog = db.createObjectStore('catalog', { keyPath: 'id' })
      catalog.createIndex('nameKey', 'nameKey')
      catalog.createIndex('categoryId', 'categoryId')
      const barcodes = db.createObjectStore('barcodes', { keyPath: 'id' })
      barcodes.createIndex('code', 'code')
      barcodes.createIndex('catalogItemId', 'catalogItemId')
      const items = db.createObjectStore('items', { keyPath: 'id' })
      items.createIndex('listId', 'listId')
      items.createIndex('nameKey', 'nameKey')
      db.createObjectStore('bundles', { keyPath: 'id' })
      db.createObjectStore('bundle_items', { keyPath: 'id' }).createIndex('bundleId', 'bundleId')
      const log = db.createObjectStore('change_log', { keyPath: 'seq', autoIncrement: true })
      log.createIndex('entity_row_field', ['entity', 'rowId', 'field'])
      log.createIndex('entity_row', ['entity', 'rowId'])
      db.createObjectStore('sync_rows', { keyPath: ['entity', 'id'] }).createIndex('accountId', 'accountId')
      db.createObjectStore('sync_state', { keyPath: ['accountId', 'type'] }).createIndex('accountId', 'accountId')
    }
    const idb = factory
      ? await withFactory(factory, () => openDB(name, VERSION, { upgrade }))
      : await openDB(name, VERSION, { upgrade })
    return new SpiceDatabase(idb)
  }

  /** Every DAO, each call in a transaction of its own. */
  get daos(): Daos { return this.auto }

  lists() { return this.auto.lists }
  categories() { return this.auto.categories }
  catalog() { return this.auto.catalog }
  barcodes() { return this.auto.barcodes }
  items() { return this.auto.items }
  bundles() { return this.auto.bundles }
  combined() { return this.auto.combined }
  changeLog() { return this.auto.changeLog }
  sync() { return this.auto.sync }

  /** Room's `withTransaction`: run `block` in one readwrite transaction; signals fire once it commits. */
  async withTransaction<T>(block: (t: Daos) => Promise<T>): Promise<T> {
    const tx = this.idb.transaction([...STORES], 'readwrite') as unknown as Tx
    const ctx = new TxCtx(tx, true)
    const done = tx.done
    let r: T
    try {
      r = await block(new Daos(ctx))
    } catch (e) {
      done.catch(() => {})
      try { tx.abort() } catch { /* already finished */ }
      throw e
    }
    await done
    ctx.touched.forEach((s) => this.changes[s].fire())
    return r
  }

  /** A consistent multi-table read in one read-only transaction (what observers use). */
  async read<T>(block: (t: Daos) => Promise<T>): Promise<T> {
    const tx = this.idb.transaction([...STORES], 'readonly') as unknown as Tx
    const done = tx.done
    try {
      return await block(new Daos(new TxCtx(tx, false)))
    } finally {
      await done.catch(() => {})
    }
  }

  close() {
    this.idb.close()
  }
}

/** `idb`'s openDB uses the global indexedDB; swap in another factory just for the (synchronous) open call. */
function withFactory<T>(factory: IDBFactory, f: () => Promise<T>): Promise<T> {
  const g = globalThis as { indexedDB?: IDBFactory }
  const prev = g.indexedDB
  g.indexedDB = factory
  try {
    return f()
  } finally {
    g.indexedDB = prev
  }
}
