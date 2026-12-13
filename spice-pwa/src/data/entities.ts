// Entities (port of Entities.kt). All synced tables carry createdAt / updatedAt (HLC) / deleted.
// Kotlin data classes become immutable interfaces: "copy" is an object spread.

export interface ShoppingList {
  readonly id: string
  readonly name: string
  readonly nameKey: string
  readonly sortKey: string
  /** Last move into/out of Cart or Next Time: the per-list trip timer. */
  readonly sideActivityAt: number | null
  readonly createdAt: number
  readonly updatedAt: string
  readonly deleted: boolean
  /** Sync (SYNC.md): the JMAP account a list shared with you lives in; null for your own lists. */
  readonly accountId: string | null
  /** The list's id in that account (local ids of shared lists are mapped so they can't collide). */
  readonly remoteId: string | null
  /** Display name of the person who shared it. */
  readonly ownerName: string | null
  readonly canWrite: boolean
}

/** Kotlin `ShoppingList.isShared`. */
export function isShared(l: ShoppingList): boolean {
  return l.accountId != null
}

/** Kotlin `ShoppingList.displayName`: "Family (Alice)" for a list someone shared with you. */
export function displayName(l: ShoppingList): string {
  return l.ownerName != null ? `${l.name} (${l.ownerName})` : l.name
}

export interface Category {
  readonly id: string
  readonly name: string
  readonly nameKey: string
  readonly colorIndex: number
  readonly sortKey: string
  readonly createdAt: number
  readonly updatedAt: string
  readonly deleted: boolean
}

export interface CatalogItem {
  readonly id: string
  readonly name: string
  readonly nameKey: string
  readonly categoryId: string
  readonly lastBoughtAt: number | null
  readonly timesUsed: number
  readonly createdAt: number
  readonly updatedAt: string
  readonly deleted: boolean
}

export interface Barcode {
  readonly id: string
  readonly code: string
  readonly format: string
  readonly catalogItemId: string
  readonly createdAt: number
  readonly updatedAt: string
  readonly deleted: boolean
}

/** Where an item is on its list. Buying one removes it (the end-of-trip sweep) and stamps the catalogue's lastBoughtAt. */
export type ItemState = 'NEXT' | 'BUY' | 'CART'
export const itemStates: readonly ItemState[] = ['NEXT', 'BUY', 'CART']

export interface Item {
  readonly id: string
  readonly listId: string
  readonly state: ItemState
  readonly name: string
  readonly nameKey: string
  readonly bundleName: string | null
  readonly notes: string
  /** null = unspecified (shown as nothing; counts as 1 when merging). */
  readonly amount: number | null
  readonly unit: string
  readonly sortKey: string
  readonly addedAt: number
  readonly stateChangedAt: number
  readonly createdAt: number
  readonly updatedAt: string
  readonly deleted: boolean
}

/**
 * One list in a combined list, by where the server keeps it: `accountId` is the owner's account, or SELF for your
 * own (the same on every device of yours, signed in or not), and `listId` the list's id there.
 */
export interface ListRef {
  readonly accountId: string
  readonly listId: string
}

export const SELF = 'self'

/** The reference for a list on this device. */
export function listRefOf(l: ShoppingList): ListRef {
  return l.accountId != null ? { accountId: l.accountId, listId: l.remoteId ?? l.id } : { accountId: SELF, listId: l.id }
}

export function sameRef(a: ListRef, b: ListRef): boolean {
  return a.accountId === b.accountId && a.listId === b.listId
}

export function encodeRefs(refs: readonly ListRef[]): string {
  return JSON.stringify(refs.map((r) => ({ accountId: r.accountId, listId: r.listId })))
}

export function decodeRefs(s: string): ListRef[] {
  try {
    const v: unknown = JSON.parse(s)
    if (!Array.isArray(v)) return []
    return v.flatMap((e) => e && typeof e.accountId === 'string' && typeof e.listId === 'string'
      ? [{ accountId: e.accountId as string, listId: e.listId as string }] : [])
  } catch {
    return []
  }
}

/**
 * A combined list: your own named view of several lists, yours and shared with you. It only refers to the lists
 * (`lists` is encodeRefs'd); it doesn't share them or hold items. Synced, and private to you, like bundles.
 */
export interface CombinedList {
  readonly id: string
  readonly name: string
  readonly nameKey: string
  readonly sortKey: string
  readonly lists: string
  readonly createdAt: number
  readonly updatedAt: string
  readonly deleted: boolean
}

export interface Bundle {
  readonly id: string
  readonly name: string
  readonly nameKey: string
  readonly sortKey: string
  readonly createdAt: number
  readonly updatedAt: string
  readonly deleted: boolean
}

export interface BundleItem {
  readonly id: string
  readonly bundleId: string
  readonly name: string
  readonly nameKey: string
  readonly notes: string
  readonly amount: number | null
  readonly unit: string
  readonly sortKey: string
  readonly addedAt: number
  readonly createdAt: number
  readonly updatedAt: string
  readonly deleted: boolean
}

/** A row the sync server has (SYNC.md): which account it's in and, for items, the last state the server confirmed. */
export interface SyncRow {
  readonly entity: string
  readonly id: string
  readonly accountId: string
  readonly baseState: string | null
}

/** The JMAP state string last synced for each account and type. */
export interface SyncState {
  readonly accountId: string
  readonly type: string
  readonly state: string
}

/** Field-level outbox for sync. Compacted to the latest entry per field. */
export interface ChangeLogEntry {
  readonly seq: number
  readonly entity: string
  readonly rowId: string
  readonly field: string
  readonly value: string | null
  readonly hlc: string
}

/** Kotlin `ListCount` (from `ItemDao.observeBuyCounts`). */
export interface ListCount {
  readonly listId: string
  readonly n: number
}

/** Each entity's fields in declaration order: what the change log compares (Kotlin uses reflection). */
export const FIELDS = {
  list: ['id', 'name', 'nameKey', 'sortKey', 'sideActivityAt', 'createdAt', 'updatedAt', 'deleted', 'accountId',
    'remoteId', 'ownerName', 'canWrite'],
  category: ['id', 'name', 'nameKey', 'colorIndex', 'sortKey', 'createdAt', 'updatedAt', 'deleted'],
  catalog: ['id', 'name', 'nameKey', 'categoryId', 'lastBoughtAt', 'timesUsed', 'createdAt', 'updatedAt', 'deleted'],
  barcode: ['id', 'code', 'format', 'catalogItemId', 'createdAt', 'updatedAt', 'deleted'],
  item: ['id', 'listId', 'state', 'name', 'nameKey', 'bundleName', 'notes', 'amount', 'unit', 'sortKey', 'addedAt',
    'stateChangedAt', 'createdAt', 'updatedAt', 'deleted'],
  bundle: ['id', 'name', 'nameKey', 'sortKey', 'createdAt', 'updatedAt', 'deleted'],
  combined: ['id', 'name', 'nameKey', 'sortKey', 'lists', 'createdAt', 'updatedAt', 'deleted'],
  bundleItem: ['id', 'bundleId', 'name', 'nameKey', 'notes', 'amount', 'unit', 'sortKey', 'addedAt', 'createdAt',
    'updatedAt', 'deleted'],
} as const satisfies Record<string, readonly string[]>

export type EntityName = keyof typeof FIELDS

/** Data-class equality: every declared field equal. */
export function sameRow(entity: EntityName, a: object, b: object): boolean {
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>
  return FIELDS[entity].every((f) => Object.is(x[f] ?? null, y[f] ?? null))
}

// ---------------------------------------------------------------- units

export type UnitKind = 'COUNT' | 'WEIGHT' | 'VOLUME'

/** Kotlin `Units.Unit`. */
export interface Unit {
  readonly code: string
  readonly label: string
  readonly pickerLabel: string
  readonly kind: UnitKind
  readonly factor: number
}

const UNIT = 'unit'
const allUnits: readonly Unit[] = [
  { code: UNIT, label: '×', pickerLabel: 'Each', kind: 'COUNT', factor: 1.0 },
  { code: 'g', label: 'g', pickerLabel: 'Grams (g)', kind: 'WEIGHT', factor: 1.0 },
  { code: 'kg', label: 'kg', pickerLabel: 'Kilograms (kg)', kind: 'WEIGHT', factor: 1000.0 },
  { code: 'ml', label: 'mL', pickerLabel: 'Millilitres (mL)', kind: 'VOLUME', factor: 0.001 },
  { code: 'l', label: 'L', pickerLabel: 'Litres (L)', kind: 'VOLUME', factor: 1.0 },
  // Imperial units: never offered, but kept so items that already use them (or arrive by sync) still read.
  { code: 'oz', label: 'oz', pickerLabel: 'Ounces (oz)', kind: 'WEIGHT', factor: 28.3495 },
  { code: 'lb', label: 'lb', pickerLabel: 'Pounds (lb)', kind: 'WEIGHT', factor: 453.592 },
  { code: 'floz', label: 'fl oz', pickerLabel: 'Fluid ounces (fl oz)', kind: 'VOLUME', factor: 0.0295735 },
  { code: 'gal', label: 'gal', pickerLabel: 'Gallons (gal)', kind: 'VOLUME', factor: 3.78541 },
]
const imperial = new Set(['oz', 'lb', 'floz', 'gal'])
const byCode = new Map(allUnits.map((u) => [u.code, u]))

function of(code: string): Unit {
  return byCode.get(code) ?? allUnits[0]
}

function formatAmount(v: number): string {
  const r = Math.round(v * 100) / 100
  if (Number.isInteger(r)) return String(r)
  return String(r).replace(/0+$/, '').replace(/\.$/, '')
}

export const Units = {
  UNIT,
  all: allUnits,

  /** What the unit picker offers: metric, plus the item's current unit if it's an old imperial one. */
  choices(current: string): Unit[] {
    return allUnits.filter((u) => !imperial.has(u.code) || u.code === current)
  },

  /** The unit as a word beside an amount on the edit screen: "2 each", "500 g". */
  word(code: string): string {
    return code === UNIT ? 'each' : of(code).label
  },

  of,

  /** Merge b's quantity into a's unit. Returns null if kinds differ. */
  mergeInto(aAmount: number | null, aUnit: string, bAmount: number | null, bUnit: string): number | null {
    const ua = of(aUnit), ub = of(bUnit)
    if (ua.kind !== ub.kind) return null
    const a = aAmount ?? 1.0
    const b = bAmount ?? 1.0
    return a + (b * ub.factor) / ua.factor
  },

  formatAmount,

  /** "<amt> <unit>" or "" when unspecified. */
  describe(amount: number | null, unit: string): string {
    if (amount == null && unit === UNIT) return ''
    const a = formatAmount(amount ?? 1.0)
    return unit === UNIT ? `×${a}` : `${a} ${of(unit).label}`
  },
}
