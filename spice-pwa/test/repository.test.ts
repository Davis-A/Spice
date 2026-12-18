// Port of RepositoryTest.kt (an instrumented Room test on Android), plus a few more for the IndexedDB layer.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SpiceDatabase } from '../src/data/database'
import { SELF, decodeRefs, listRefOf, type ItemState } from '../src/data/entities'
import { Hlc, Ids, nameKey } from '../src/data/hlc'
import { Repository } from '../src/data/repository'
import { Seed } from '../src/data/seed'
import { first, memoryDb } from './helpers'

describe('Repository', () => {
  let db: SpiceDatabase
  let repo: Repository
  let now = 1_700_000_000_000
  const list = Seed.MAIN_LIST_ID
  const hour = 3_600_000

  beforeEach(async () => {
    now = 1_700_000_000_000
    db = await memoryDb()
    repo = new Repository(db, new Hlc('test', () => now), () => now)
    await repo.ensureSeeded()
  })

  afterEach(() => db.close())

  const tab = async (state: ItemState) => (await first(repo.observeListItems(list))).filter((v) => v.item.state === state)

  it('seed creates categories, catalogue and main list', async () => {
    expect((await first(repo.observeCategories())).length).toBe(12)
    const lists = await first(repo.observeLists())
    expect(lists.map((l) => l.name)).toEqual(['Groceries'])
    expect((await repo.categoryFor('milk')).name).toBe('Fridge & Freezer')
  })

  it('seeding twice changes nothing', async () => {
    const before = (await first(repo.observeCatalog())).length
    await repo.ensureSeeded()
    expect((await first(repo.observeCatalog())).length).toBe(before)
    expect((await first(repo.observeLists())).length).toBe(1)
  })

  describe('starter items added in a later catalogue version', () => {
    const souvlaki = Ids.seedId(`catalog:${nameKey('Souvlaki bread')}`)
    // An install seeded before Souvlaki bread was in the starter catalogue.
    const oldInstall = () => db.idb.delete('catalog', souvlaki)

    it('a new install has them from the start, uploaded by the first sync rather than logged', async () => {
      expect((await repo.catalogFor('souvlaki bread'))?.categoryId).toBe(Seed.categoryId('bakery'))
      expect((await db.changeLog().all()).some((e) => e.rowId === souvlaki)).toBe(false)
    })

    it('an older install gets them once, through the change log, in their category', async () => {
      await oldInstall()
      expect(await repo.ensureSeeded(1)).toBe(Seed.CATALOG_VERSION)
      const c = await repo.catalogFor('souvlaki bread')
      expect(c?.id).toBe(souvlaki)
      expect(c?.categoryId).toBe(Seed.categoryId('bakery'))
      expect((await db.changeLog().all()).some((e) => e.rowId === souvlaki && e.field === 'name')).toBe(true)
    })

    it('one you deleted stays deleted', async () => {
      await repo.removeFromCatalog(souvlaki)
      await repo.ensureSeeded(1)
      expect(await repo.catalogFor('souvlaki bread')).toBeNull()
    })

    it('one you already have under your own id is not duplicated', async () => {
      await oldInstall()
      await repo.addItem(list, 'BUY', 'souvlaki bread', true)
      const mine = (await repo.catalogFor('souvlaki bread'))!.id
      await repo.ensureSeeded(1)
      const all = (await first(repo.observeCatalog())).filter((c) => c.catalog.nameKey === nameKey('Souvlaki bread'))
      expect(all.map((c) => c.catalog.id)).toEqual([mine])
    })

    it('a deleted starter category falls back to Uncategorised', async () => {
      await oldInstall()
      await repo.deleteCategory(Seed.categoryId('bakery'), null)
      await repo.ensureSeeded(1)
      expect((await repo.catalogFor('souvlaki bread'))?.categoryId).toBe(Seed.UNCATEGORIZED_ID)
    })
  })

  it('a typed name matching the catalogue uses the canonical name and category', async () => {
    await repo.addItem(list, 'BUY', '  mILK ', true)
    const [i] = await tab('BUY')
    expect(i.item.name).toBe('Milk')
    expect(i.category.name).toBe('Fridge & Freezer')
  })

  it('an unknown name becomes an uncategorised catalogue entry', async () => {
    await repo.addItem(list, 'BUY', 'Dragon Fruit', true)
    expect((await tab('BUY'))[0].category.name).toBe('Uncategorised')
    expect(await repo.catalogFor('dragon fruit')).not.toBeNull()
  })

  it('adding the same item merges quantity', async () => {
    await repo.addItem(list, 'BUY', 'Flour', true, null, 1, 'kg')
    await repo.addItem(list, 'BUY', 'Flour', true, null, 500, 'g')
    const items = await tab('BUY')
    expect(items.length).toBe(1)
    expect(items[0].item.amount).toBeCloseTo(1.5, 9)
  })

  it('swipe to cart and undo', async () => {
    const [id] = await repo.addItem(list, 'BUY', 'Eggs', true)
    const undo = await repo.moveItem(id, 'CART')
    expect((await tab('CART')).length).toBe(1)
    await repo.undo(undo)
    expect((await tab('BUY')).length).toBe(1)
    expect((await tab('CART')).length).toBe(0)
  })

  it('undoing an add deletes it', async () => {
    const [, undo] = await repo.addItem(list, 'BUY', 'Eggs', true)
    await repo.undo(undo)
    expect(await tab('BUY')).toEqual([])
  })

  it('sweep after inactivity buys the cart and moves Next Time to Buy', async () => {
    const [a] = await repo.addItem(list, 'BUY', 'Bread', true)
    const [b] = await repo.addItem(list, 'BUY', 'Coffee', true)
    await repo.moveItem(a, 'CART')
    await repo.moveItem(b, 'NEXT')
    const cartAt = now
    now += 30 * 60_000
    expect(await repo.sweep(hour, true)).not.toBeNull() // not yet due
    expect((await tab('CART')).length).toBe(1)
    now += 2 * hour
    expect(await repo.sweep(hour, true)).toBeNull()
    expect((await tab('CART')).length).toBe(0)
    expect((await tab('BUY')).map((v) => v.item.name)).toEqual(['Coffee'])
    expect((await repo.catalogFor('bread'))!.lastBoughtAt).toBe(cartAt + hour) // back-dated
  })

  it('the next due time is the trip timer plus the inactivity time', async () => {
    const [a] = await repo.addItem(list, 'BUY', 'Bread', true)
    await repo.moveItem(a, 'CART')
    const at = now
    now += 10_000
    expect(await repo.sweep(hour, true)).toBe(at + hour)
  })

  it("don't auto-clear disables the sweep", async () => {
    const [a] = await repo.addItem(list, 'BUY', 'Bread', true)
    await repo.moveItem(a, 'CART')
    now += 5 * hour
    await repo.sweep(hour, false)
    expect((await tab('CART')).length).toBe(1)
  })

  it('bought leaves the list and undo brings it back', async () => {
    const [a] = await repo.addItem(list, 'BUY', 'Milk', true)
    await repo.moveItem(a, 'CART')
    const before = (await repo.catalogFor('milk'))!.lastBoughtAt
    now += hour
    const undo = await repo.markBought(a)
    expect((await tab('CART')).length).toBe(0)
    expect((await repo.catalogFor('milk'))!.lastBoughtAt).toBe(now)
    await repo.undo(undo)
    expect((await tab('CART')).length).toBe(1)
    expect((await repo.catalogFor('milk'))!.lastBoughtAt).toBe(before)
  })

  it('deleting a single bundle item persists', async () => {
    const bundle = await repo.createBundle('Pancakes')
    await repo.addBundleItem(bundle, 'Eggs', true)
    const milk = await repo.addBundleItem(bundle, 'Milk', true)
    await repo.deleteBundleItem(milk)
    expect((await repo.bundleItems(bundle)).map((i) => i.name)).toEqual(['Eggs'])
    expect((await db.bundles().getItem(milk))!.deleted).toBe(true)
  })

  it('a category change applies to every item with that name', async () => {
    await repo.addItem(list, 'BUY', 'Tomatoes', true)
    const other = await repo.addCategory('Salad', 14)
    await repo.setCategoryForName('tomatoes', other)
    expect((await tab('BUY'))[0].category.name).toBe('Salad')
  })

  it('barcode link and lookup', async () => {
    await repo.linkBarcode('9300633000000', 'EAN_13', 'Vegemite')
    expect((await repo.lookupBarcode('9300633000000'))!.name).toBe('Vegemite')
    await repo.linkBarcode('9300633000001', 'EAN_13', 'vegemite')
    const c = (await repo.catalogFor('Vegemite'))!
    expect((await first(repo.observeBarcodes(c.id))).length).toBe(2)
  })

  it('every write is logged', async () => {
    const before = await repo.changeLogSize()
    await repo.addItem(list, 'BUY', 'Apples', true)
    expect(await repo.changeLogSize()).toBeGreaterThan(before)
  })

  it('the change log keeps only the latest entry per field', async () => {
    const [id] = await repo.addItem(list, 'BUY', 'Apples', true)
    await repo.updateItem(id, (i) => ({ ...i, notes: 'green' }))
    await repo.updateItem(id, (i) => ({ ...i, notes: 'red' }))
    const notes = (await db.changeLog().all()).filter((e) => e.rowId === id && e.field === 'notes')
    expect(notes.map((e) => e.value)).toEqual(['red'])
    expect((await db.changeLog().all()).some((e) => e.field === 'updatedAt')).toBe(false)
  })

  it('an update that changes nothing is not written', async () => {
    const [id] = await repo.addItem(list, 'BUY', 'Apples', true)
    const before = await repo.changeLogSize()
    const stamp = (await db.items().get(id))!.updatedAt
    await repo.updateItem(id, (i) => ({ ...i }))
    expect(await repo.changeLogSize()).toBe(before)
    expect((await db.items().get(id))!.updatedAt).toBe(stamp)
  })

  /** A shared item spelled differently ("baz") shows in this person's own spelling and category ("BaZ"). */
  it('items show in your own spelling and category', async () => {
    const [mine] = await repo.addItem(list, 'BUY', 'BaZ', true)
    await repo.setCategoryForName('BaZ', Seed.categoryId('drinks'))
    await repo.deleteItem(mine)
    // As if it arrived on a shared list, added by someone who typed it differently.
    const theirs = { ...(await db.items().get(mine))!, id: 'shared-item-1', name: 'baz', nameKey: nameKey(' baz '), deleted: false }
    await db.items().upsert(theirs)
    const [v] = await tab('BUY')
    expect(v.name).toBe('BaZ')
    expect(v.item.name).toBe('baz') // the stored item keeps the spelling it was added with
    expect(v.category.name).toBe('Drinks')
  })

  it('observers update after writes, including direct DAO writes', async () => {
    const q = repo.observeListItems(list)
    const seen: number[] = []
    const off = q.subscribe((v) => seen.push(v.length))
    await q.refresh()
    await repo.addItem(list, 'BUY', 'Apples', true)
    await new Promise((r) => setTimeout(r, 10))
    expect(q.get().length).toBe(1)
    const item = q.get()[0].item
    await db.items().upsert({ ...item, deleted: true }) // as the sync engine writes
    await new Promise((r) => setTimeout(r, 10))
    expect(q.get().length).toBe(0)
    off()
    expect(seen.at(-1)).toBe(0)
  })

  it('concurrent writes do not interleave', async () => {
    await Promise.all(Array.from({ length: 10 }, () => repo.addItem(list, 'BUY', 'Flour', true, null, 1, 'kg')))
    const items = await tab('BUY')
    expect(items.length).toBe(1)
    expect(items[0].item.amount).toBe(10)
  })

  it('a failing write rolls back', async () => {
    const [id] = await repo.addItem(list, 'BUY', 'Apples', true)
    await expect(repo.updateItem(id, () => { throw new Error('nope') })).rejects.toThrow('nope')
    await expect(db.withTransaction(async (t) => {
      await t.items.upsert({ ...(await t.items.get(id))!, notes: 'half-done' })
      throw new Error('boom')
    })).rejects.toThrow('boom')
    expect((await db.items().get(id))!.notes).toBe('')
  })

  it('new items go to the top of their tab', async () => {
    await repo.addItem(list, 'BUY', 'Apples', true)
    await repo.addItem(list, 'BUY', 'Bread', true)
    const sorted = (await tab('BUY')).map((v) => v.item).sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1))
    expect(sorted.map((i) => i.name)).toEqual(['Bread', 'Apples'])
  })

  it('lists: create, rename, reorder, delete moving items', async () => {
    expect(await repo.listNameTaken('groceries')).toBe(true)
    const other = await repo.createList('  Hardware  store ')
    const lists = await first(repo.observeLists())
    expect(lists.map((l) => l.name)).toEqual(['Groceries', 'Hardware store'])
    await repo.reorderList(other, null, lists[0].sortKey)
    expect((await first(repo.observeLists()))[0].id).toBe(other)
    await repo.renameList(other, 'Bunnings')
    const [item] = await repo.addItem(other, 'BUY', 'Nails', true)
    await repo.deleteList(other, list)
    expect((await first(repo.observeLists())).map((l) => l.name)).toEqual(['Groceries'])
    expect((await db.items().get(item))!.listId).toBe(list)
  })

  it('deleting a category moves its catalogue entries to Uncategorised', async () => {
    const c = await repo.addCategory('Party', 5)
    await repo.setCategoryForName('Balloons', c)
    await repo.deleteCategory(c, null)
    expect((await repo.categoryFor('balloons')).id).toBe(Seed.UNCATEGORIZED_ID)
    await repo.deleteCategory(Seed.UNCATEGORIZED_ID, null)
    expect((await first(repo.observeCategories())).some((x) => x.id === Seed.UNCATEGORIZED_ID)).toBe(true)
  })

  it('bundles: to a list with servings, from items, list from bundle, covered', async () => {
    const b = await repo.createBundle('Pancakes')
    await repo.addBundleItem(b, 'Eggs', true, 2)
    await repo.addBundleItem(b, 'Milk', true, 500, 'ml')
    const rows = await repo.bundleRowsFor(b)
    expect(rows.map((r) => r.name)).toEqual(['Milk', 'Eggs'])
    await repo.addBundleToList(list, 'Pancakes', rows, 2, true)
    const items = await tab('BUY')
    expect(items.find((v) => v.item.name === 'Eggs')!.item.amount).toBe(4)
    expect(items.find((v) => v.item.name === 'Milk')!.item.bundleName).toBe('Pancakes')
    expect(await repo.covered(list, { name: 'milk', amount: 1, unit: 'l', notes: '' })).toBe(true)
    expect(await repo.covered(list, { name: 'milk', amount: 2, unit: 'l', notes: '' })).toBe(false)
    expect(await repo.covered(list, { name: 'flour', amount: null, unit: 'unit', notes: '' })).toBe(false)

    expect(await repo.createListFromBundle(b)).toBe('Pancakes')
    expect(await repo.createListFromBundle(b)).toBe('Pancakes (1)')
    const fromItems = await repo.createBundleFromItems('Again', items.map((v) => v.item.id))
    expect((await repo.bundleItems(fromItems)).length).toBe(2)
    expect(await repo.bundleNameTaken('again')).toBe(true)
    await repo.deleteBundle(fromItems)
    expect((await first(repo.observeBundles())).map((x) => x.name)).toEqual(['Pancakes'])
  })

  it('moving items to another list goes to the top of the target tab', async () => {
    const other = await repo.createList('Other')
    const [a] = await repo.addItem(list, 'BUY', 'Apples', true)
    await repo.moveItemsToList([a], other, 'NEXT')
    const moved = (await db.items().get(a))!
    expect([moved.listId, moved.state]).toEqual([other, 'NEXT'])
    expect((await db.lists().get(other))!.sideActivityAt).toBe(now)
  })

  it('buy counts per list', async () => {
    await repo.addItem(list, 'BUY', 'Apples', true)
    await repo.addItem(list, 'BUY', 'Bread', true)
    await repo.addItem(list, 'CART', 'Milk', true)
    expect(await first(repo.observeBuyCounts())).toEqual([{ listId: list, n: 2 }])
  })

  it('recently bought, newest first', async () => {
    for (const name of ['Apples', 'Bread']) {
      const [id] = await repo.addItem(list, 'BUY', name, true)
      now += 1000
      await repo.markBought(id)
    }
    expect((await first(repo.observeRecentlyBought(5))).map((c) => c.name)).toEqual(['Bread', 'Apples'])
  })

  it('renaming an item through updateItem re-links the catalogue', async () => {
    const [id] = await repo.addItem(list, 'BUY', 'Apples', true)
    await repo.updateItem(id, (i) => ({ ...i, name: '  Green   apples ' }))
    const i = (await db.items().get(id))!
    expect([i.name, i.nameKey]).toEqual(['Green apples', 'green apples'])
    expect(await repo.catalogFor('green apples')).not.toBeNull()
  })

  /** A list someone shared read-only, as sync would store it. */
  const sharedReadOnlyList = async () => {
    await db.lists().upsert({ id: 'shared-ro', name: 'Family', nameKey: 'family', sortKey: 'a1', sideActivityAt: null, createdAt: now, updatedAt: '', deleted: false, accountId: 'uBob', remoteId: 'l1', ownerName: 'Bob', canWrite: false })
    return 'shared-ro'
  }

  it('combined lists keep their lists by server reference', async () => {
    const ro = await sharedReadOnlyList()
    const mine = await repo.createList('Hardware')
    const refs = [{ accountId: SELF, listId: list }, { accountId: 'uBob', listId: 'l1' }]
    const id = await repo.createCombinedList('Family groceries', refs)
    const all = async () => first(repo.observeCombinedLists())
    expect((await all()).map((c) => c.id)).toEqual([id])
    expect(decodeRefs((await all())[0].lists)).toEqual(refs)
    expect(listRefOf((await db.lists().get(ro))!)).toEqual({ accountId: 'uBob', listId: 'l1' })
    expect(await repo.combinedNameTaken('family GROCERIES')).toBe(true)
    await repo.updateCombinedList(id, 'Weekend', [...refs, { accountId: SELF, listId: mine }])
    expect(decodeRefs((await all())[0].lists).length).toBe(3)
    // A deleted list, and one no longer shared, come out of it.
    await repo.deleteList(mine, null)
    expect(decodeRefs((await all())[0].lists)).toEqual(refs)
    await repo.dropFromCombined([{ accountId: 'uBob', listId: 'l1' }])
    expect(decodeRefs((await all())[0].lists)).toEqual([{ accountId: SELF, listId: list }])
    await repo.deleteCombinedList(id)
    expect(await all()).toEqual([])
  })

  it('the All lists view shows every live list', async () => {
    const other = await repo.createList('Hardware')
    await repo.addItem(list, 'BUY', 'Milk', true)
    await repo.addItem(other, 'BUY', 'Nails', true)
    const gone = await repo.createList('Old')
    await repo.addItem(gone, 'BUY', 'Glue', true)
    await repo.deleteList(gone, null)
    expect((await first(repo.observeAllListItems())).map((v) => v.item.name).sort()).toEqual(['Milk', 'Nails'])
  })

  it('moving in place keeps each item on its list', async () => {
    const other = await repo.createList('Hardware')
    const [a] = await repo.addItem(list, 'BUY', 'Milk', true)
    const [b] = await repo.addItem(other, 'BUY', 'Nails', true)
    await repo.moveItemsInPlace([a, b], 'CART')
    const moved = new Map((await first(repo.observeAllListItems())).map((v) => [v.item.name, v.item]))
    expect(moved.get('Milk')!.state).toBe('CART')
    expect(moved.get('Milk')!.listId).toBe(list)
    expect(moved.get('Nails')!.listId).toBe(other)
  })

  it('the sweep leaves read-only lists to their owner', async () => {
    const ro = await sharedReadOnlyList()
    await db.items().upsert({ id: 'i1', listId: ro, state: 'CART', name: 'Bread', nameKey: 'bread', bundleName: null, notes: '', amount: null, unit: 'unit', sortKey: 'a', addedAt: now, stateChangedAt: now, createdAt: now, updatedAt: '', deleted: false })
    await db.lists().upsert({ ...(await db.lists().get(ro))!, sideActivityAt: now })
    now += 5 * hour
    await repo.sweep(hour, true)
    const it = (await db.items().get('i1'))!
    expect([it.state, it.deleted]).toEqual(['CART', false])
  })
})

describe('database upgrades', () => {
  it('a version 1 database keeps its data and gains combined lists', async () => {
    const { IDBFactory } = await import('fake-indexeddb')
    const { openDB } = await import('idb')
    const { SpiceDatabase } = await import('../src/data/database')
    const factory = new IDBFactory()
    const g = globalThis as { indexedDB?: IDBFactory }
    const saved = g.indexedDB
    g.indexedDB = factory
    try {
      // The first release's schema (just what this test needs of it).
      const v1 = await openDB('old', 1, { upgrade: (d) => { d.createObjectStore('lists', { keyPath: 'id' }) } })
      await v1.put('lists', { id: 'l1', name: 'Groceries' })
      v1.close()
    } finally {
      g.indexedDB = saved
    }
    const db = await SpiceDatabase.open('old', factory)
    expect((await db.idb.get('lists', 'l1'))?.name).toBe('Groceries')
    expect(await db.combined().all()).toEqual([])
    db.close()
  })
})
