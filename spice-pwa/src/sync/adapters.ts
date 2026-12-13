// Port of Adapters.kt. Each adapter maps one local table to its JMAP type (SYNC.md, "Types"). JSON property names
// match the entity field names, so a change-log field name is also the property to send.
//
// Unlike Kotlin, every database-touching method takes the DAOs to use (`d`), so the sync engine can run them
// inside its own transaction.
import type { Daos } from '../data/database'
import {
  Units, decodeRefs, encodeRefs, type Barcode, type Bundle, type BundleItem, type CatalogItem, type Category,
  type CombinedList, type Item, type ItemState,
  type ShoppingList,
} from '../data/entities'
import { Ids, nameKey } from '../data/hlc'
import { Seed } from '../data/seed'
import { obj, str, type Account, type JsonObject } from './jmap'

export interface Adapter<T extends { id: string; deleted: boolean }> {
  readonly entity: string
  readonly type: string
  readonly shareable: boolean
  get(d: Daos, id: string): Promise<T | null>
  upsert(d: Daos, row: T): Promise<void>
  /** Every row in your own account, for the first upload. */
  ownIds(d: Daos): Promise<string[]>
  /** The account a row belongs to; null means your own. */
  accountOf(d: Daos, row: T): Promise<string | null>
  remoteId(row: T): string
  localId(d: Daos, account: string | null, remoteId: string): Promise<string>
  toJson(d: Daos, row: T): Promise<JsonObject>
  /** Build the local row from the server's copy. `shared` is the owner's account for a shared list's rows. */
  fromJson(d: Daos, localId: string, shared: Account | null, j: JsonObject, existing: T | null, stamp: string): Promise<T>
  /** ListItem state, for expectedStates. */
  state(row: T): string | null
}

/** Any adapter, as the engine handles them generically. */
export type AnyAdapter = Adapter<{ id: string; deleted: boolean }>

/** UTCDate with milliseconds, or null. */
export function date(ms: number | null): string | null {
  return ms == null ? null : new Date(ms).toISOString()
}
export function ms(j: JsonObject, k: string): number | null {
  const s = str(j, k)
  if (s == null) return null
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : t
}
function num(j: JsonObject, k: string): number | null {
  const v = j[k]
  if (typeof v === 'number') return v
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v)
  return null
}
function int(j: JsonObject, k: string): number | null {
  const v = num(j, k)
  return v != null && Number.isInteger(v) ? v : null
}

export function wire(s: ItemState): string {
  return s.toLowerCase()
}
export function itemState(s: string | null): ItemState {
  return s === 'next' ? 'NEXT' : s === 'cart' ? 'CART' : 'BUY'
}

/** The defaults every adapter shares (Kotlin's open members). */
function base<T extends { id: string; deleted: boolean }>(
  a: Omit<Adapter<T>, 'accountOf' | 'remoteId' | 'localId' | 'state'> & Partial<Adapter<T>>,
): Adapter<T> {
  return {
    accountOf: async () => null,
    remoteId: (row) => row.id,
    localId: async (_d, _account, remoteId) => remoteId,
    state: () => null,
    ...a,
  }
}

export class Adapters {
  readonly lists: Adapter<ShoppingList> = base<ShoppingList>({
    entity: 'list', type: 'ShoppingList', shareable: true,
    get: (d, id) => d.lists.get(id),
    upsert: (d, row) => d.lists.upsert(row),
    ownIds: async (d) => {
      const shared = new Set((await d.lists.shared()).map((l) => l.id))
      return (await d.lists.allIds()).filter((id) => !shared.has(id))
    },
    accountOf: async (_d, row) => row.accountId,
    remoteId: (row) => row.remoteId ?? row.id,
    /** Shared lists get local ids of their own: two people's seeded "Main List"s share an id. */
    localId: async (d, account, remoteId) =>
      account == null ? remoteId : (await d.lists.byRemote(account, remoteId))?.id ?? Ids.seedId(`shared-list:${account}:${remoteId}`),
    toJson: async (_d, row) => ({
      name: row.name, sortKey: row.sortKey, sideActivityAt: date(row.sideActivityAt), createdAt: date(row.createdAt),
    }),
    fromJson: async (_d, localId, shared, j, existing, stamp) => {
      const name = str(j, 'name') ?? existing?.name ?? 'List'
      const mayWrite = obj(j, 'myRights')?.mayWrite
      return {
        id: localId, name, nameKey: nameKey(name), sortKey: str(j, 'sortKey') ?? 'a0',
        sideActivityAt: ms(j, 'sideActivityAt'), createdAt: ms(j, 'createdAt') ?? 0,
        updatedAt: existing?.updatedAt ?? stamp, deleted: false,
        accountId: shared?.id ?? null, remoteId: shared != null ? str(j, 'id') : null,
        ownerName: shared?.name ?? null, canWrite: typeof mayWrite === 'boolean' ? mayWrite : true,
      }
    },
  })

  readonly items: Adapter<Item> = base<Item>({
    entity: 'item', type: 'ListItem', shareable: true,
    get: (d, id) => d.items.get(id),
    upsert: (d, row) => d.items.upsert(row),
    ownIds: (d) => d.items.ownIds(),
    accountOf: async (d, row) => (await d.lists.get(row.listId))?.accountId ?? null,
    state: (row) => wire(row.state),
    toJson: async (d, row) => {
      const list = await d.lists.get(row.listId)
      return {
        listId: list?.remoteId ?? row.listId, state: wire(row.state), name: row.name, bundleName: row.bundleName,
        notes: row.notes, amount: row.amount, unit: row.unit, sortKey: row.sortKey, addedAt: date(row.addedAt),
        stateChangedAt: date(row.stateChangedAt), createdAt: date(row.createdAt),
      }
    },
    fromJson: async (d, localId, shared, j, existing, stamp) => {
      const name = str(j, 'name') ?? existing?.name ?? '?'
      const listId = await this.lists.localId(d, shared?.id ?? null, str(j, 'listId') ?? '')
      return {
        id: localId, listId, state: itemState(str(j, 'state')), name, nameKey: nameKey(name),
        bundleName: str(j, 'bundleName'), notes: str(j, 'notes') ?? '', amount: num(j, 'amount'),
        unit: str(j, 'unit') ?? Units.UNIT, sortKey: str(j, 'sortKey') ?? 'a0',
        addedAt: ms(j, 'addedAt') ?? 0, stateChangedAt: ms(j, 'stateChangedAt') ?? 0,
        createdAt: ms(j, 'createdAt') ?? 0, updatedAt: existing?.updatedAt ?? stamp, deleted: false,
      }
    },
  })

  readonly categories: Adapter<Category> = base<Category>({
    entity: 'category', type: 'Category', shareable: false,
    get: (d, id) => d.categories.get(id),
    upsert: (d, row) => d.categories.upsert(row),
    ownIds: (d) => d.categories.allIds(),
    toJson: async (_d, row) => ({ name: row.name, colorIndex: row.colorIndex, sortKey: row.sortKey, createdAt: date(row.createdAt) }),
    fromJson: async (_d, localId, _shared, j, existing, stamp) => {
      const name = str(j, 'name') ?? existing?.name ?? '?'
      return {
        id: localId, name, nameKey: nameKey(name), colorIndex: int(j, 'colorIndex') ?? 0, sortKey: str(j, 'sortKey') ?? 'a0',
        createdAt: ms(j, 'createdAt') ?? 0, updatedAt: existing?.updatedAt ?? stamp, deleted: false,
      }
    },
  })

  readonly catalog: Adapter<CatalogItem> = base<CatalogItem>({
    entity: 'catalog', type: 'CatalogItem', shareable: false,
    get: (d, id) => d.catalog.get(id),
    upsert: (d, row) => d.catalog.upsert(row),
    ownIds: (d) => d.catalog.allIds(),
    toJson: async (_d, row) => ({
      name: row.name, categoryId: row.categoryId, lastBoughtAt: date(row.lastBoughtAt), timesUsed: row.timesUsed,
      createdAt: date(row.createdAt),
    }),
    fromJson: async (_d, localId, _shared, j, existing, stamp) => {
      const name = str(j, 'name') ?? existing?.name ?? '?'
      return {
        id: localId, name, nameKey: nameKey(name), categoryId: str(j, 'categoryId') ?? Seed.UNCATEGORIZED_ID,
        lastBoughtAt: ms(j, 'lastBoughtAt'), timesUsed: int(j, 'timesUsed') ?? 0, createdAt: ms(j, 'createdAt') ?? 0,
        updatedAt: existing?.updatedAt ?? stamp, deleted: false,
      }
    },
  })

  readonly barcodes: Adapter<Barcode> = base<Barcode>({
    entity: 'barcode', type: 'Barcode', shareable: false,
    get: (d, id) => d.barcodes.get(id),
    upsert: (d, row) => d.barcodes.upsert(row),
    ownIds: (d) => d.barcodes.allIds(),
    toJson: async (_d, row) => ({ code: row.code, format: row.format, catalogItemId: row.catalogItemId, createdAt: date(row.createdAt) }),
    fromJson: async (_d, localId, _shared, j, existing, stamp) => ({
      id: localId, code: str(j, 'code') ?? '', format: str(j, 'format') ?? '', catalogItemId: str(j, 'catalogItemId') ?? '',
      createdAt: ms(j, 'createdAt') ?? 0, updatedAt: existing?.updatedAt ?? stamp, deleted: false,
    }),
  })

  readonly bundles: Adapter<Bundle> = base<Bundle>({
    entity: 'bundle', type: 'Bundle', shareable: false,
    get: (d, id) => d.bundles.get(id),
    upsert: (d, row) => d.bundles.upsert(row),
    ownIds: (d) => d.bundles.allIds(),
    toJson: async (_d, row) => ({ name: row.name, sortKey: row.sortKey, createdAt: date(row.createdAt) }),
    fromJson: async (_d, localId, _shared, j, existing, stamp) => {
      const name = str(j, 'name') ?? existing?.name ?? '?'
      return {
        id: localId, name, nameKey: nameKey(name), sortKey: str(j, 'sortKey') ?? 'a0', createdAt: ms(j, 'createdAt') ?? 0,
        updatedAt: existing?.updatedAt ?? stamp, deleted: false,
      }
    },
  })

  readonly combinedLists: Adapter<CombinedList> = base<CombinedList>({
    entity: 'combined', type: 'CombinedList', shareable: false,
    get: (d, id) => d.combined.get(id),
    upsert: (d, row) => d.combined.upsert(row),
    ownIds: (d) => d.combined.allIds(),
    toJson: async (_d, row) => ({ name: row.name, sortKey: row.sortKey, lists: decodeRefs(row.lists), createdAt: date(row.createdAt) }),
    fromJson: async (_d, localId, _shared, j, existing, stamp) => {
      const name = str(j, 'name') ?? existing?.name ?? '?'
      const lists = 'lists' in j ? encodeRefs(decodeRefs(JSON.stringify(j.lists))) : existing?.lists ?? '[]'
      return {
        id: localId, name, nameKey: nameKey(name), sortKey: str(j, 'sortKey') ?? 'a0', lists, createdAt: ms(j, 'createdAt') ?? 0,
        updatedAt: existing?.updatedAt ?? stamp, deleted: false,
      }
    },
  })

  readonly bundleItems: Adapter<BundleItem> = base<BundleItem>({
    entity: 'bundleItem', type: 'BundleItem', shareable: false,
    get: (d, id) => d.bundles.getItem(id),
    upsert: (d, row) => d.bundles.upsertItem(row),
    ownIds: (d) => d.bundles.allItemIds(),
    toJson: async (_d, row) => ({
      bundleId: row.bundleId, name: row.name, notes: row.notes, amount: row.amount, unit: row.unit, sortKey: row.sortKey,
      addedAt: date(row.addedAt), createdAt: date(row.createdAt),
    }),
    fromJson: async (_d, localId, _shared, j, existing, stamp) => {
      const name = str(j, 'name') ?? existing?.name ?? '?'
      return {
        id: localId, bundleId: str(j, 'bundleId') ?? '', name, nameKey: nameKey(name), notes: str(j, 'notes') ?? '',
        amount: num(j, 'amount'), unit: str(j, 'unit') ?? Units.UNIT, sortKey: str(j, 'sortKey') ?? 'a0',
        addedAt: ms(j, 'addedAt') ?? 0, createdAt: ms(j, 'createdAt') ?? 0, updatedAt: existing?.updatedAt ?? stamp,
        deleted: false,
      }
    },
  })

  /** Dependency order: parents before children for creates. */
  readonly all: readonly AnyAdapter[] = [
    this.lists, this.categories, this.catalog, this.barcodes, this.bundles, this.bundleItems, this.combinedLists, this.items,
  ] as unknown as AnyAdapter[]
  readonly byEntity: ReadonlyMap<string, AnyAdapter> = new Map(this.all.map((a) => [a.entity, a]))
}

/** Kotlin's `withDeleted`: every entity has a `deleted` field, so one spread does for all. */
export function withDeleted<T extends { deleted: boolean }>(row: T, deleted: boolean): T {
  return { ...row, deleted }
}
