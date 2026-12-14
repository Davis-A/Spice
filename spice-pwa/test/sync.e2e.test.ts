// End-to-end sync against a real spice-server: the web counterpart of SyncEndToEndTest.kt and
// spice-server/run-android-sync-test.sh. Each "device" is a SpiceApp with its own fake IndexedDB and settings.
//
// Skipped unless SPICE_E2E=1 or SPICE_SERVER_BIN (a spice-server binary) is set. Without SPICE_SERVER_BIN it uses
// ../spice-server/target/release/spice-server, building it with cargo if it's missing.
//   SPICE_E2E=1 npx vitest run test/sync.e2e.test.ts
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { IDBFactory } from 'fake-indexeddb'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp, type SpiceApp } from '../src/app'
import { decodeRefs, displayName, isShared, listRefOf, type Item } from '../src/data/entities'
import { Seed } from '../src/data/seed'
import { memoryStorage } from '../src/data/settings'
import { Invite } from '../src/sync/invite'
import { JmapClient, type JsonObject } from '../src/sync/jmap'
import { first } from './helpers'

const enabled = !!process.env.SPICE_E2E || !!process.env.SPICE_SERVER_BIN
const serverDir = resolve(__dirname, '../../spice-server')

function serverBinary(): string {
  if (process.env.SPICE_SERVER_BIN) return process.env.SPICE_SERVER_BIN
  const bin = join(serverDir, 'target/release/spice-server')
  if (!existsSync(bin)) execFileSync('cargo', ['build', '--release'], { cwd: serverDir, stdio: 'inherit' })
  return bin
}

function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer()
    s.once('error', fail)
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => ok(port))
    })
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe.skipIf(!enabled)('sync end to end', () => {
  let bin = ''
  let tmp = ''
  let config = ''
  let url = ''
  let server: ChildProcess | null = null
  let log = ''
  const tokens: Record<string, string> = {}
  const apps: SpiceApp[] = []
  // A clock offset for Alice's first device, so the end-of-trip sweep can be made due.
  let skew = 0

  /** Run a server CLI command against the test database (no SPICE_* overrides from the environment). */
  const cli = (...args: string[]) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('SPICE_')))
    return execFileSync(bin, ['--config', config, ...args], { encoding: 'utf8', env })
  }

  beforeAll(async () => {
    bin = serverBinary()
    tmp = mkdtempSync(join(tmpdir(), 'spice-pwa-e2e-'))
    const port = await freePort()
    url = `http://127.0.0.1:${port}`
    config = join(tmp, 'spice-server.toml')
    writeFileSync(config, `public_url = "${url}"\nlisten = "127.0.0.1:${port}"\ndatabase = "t.db"\n[invites]\nexpire_days = 7\n`)
    for (const [user, name] of [['alice', 'Alice'], ['bob', 'Bob']]) {
      tokens[user] = /token: (\S+)/.exec(cli('adduser', user, name))![1]
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('SPICE_')))
    server = spawn(bin, ['--config', config, 'serve'], { env, stdio: ['ignore', 'ignore', 'pipe'] })
    server.stderr!.on('data', (d) => (log += String(d)))
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(`${url}/health`)).ok) break
      } catch { /* not up yet */ }
      if (i > 100) throw new Error(`server didn't start:\n${log}`)
      await sleep(50)
    }
  }, 300_000)

  afterAll(() => {
    apps.forEach((a) => a.close())
    server?.kill()
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  })

  async function device(token: string | null, clock?: () => number, background = false): Promise<SpiceApp> {
    const app = await createApp({ indexedDB: new IDBFactory(), storage: memoryStorage(), background, clock })
    apps.push(app)
    if (token) await app.settings.setSyncConfig({ url, token })
    return app
  }

  async function sync(app: SpiceApp) {
    const ok = await app.sync.syncNow()
    const s = app.sync.status.get()
    expect(s.error, 'sync error').toBeNull()
    expect(ok).toBe(true)
    expect(s.problems, 'sync problems').toEqual([])
  }

  const items = async (app: SpiceApp, listId: string = Seed.MAIN_LIST_ID) =>
    (await first(app.repo.observeListItems(listId))).map((v) => v.item)

  async function item(app: SpiceApp, name: string, listId: string = Seed.MAIN_LIST_ID): Promise<Item> {
    const all = (await items(app, listId)).filter((i) => i.name === name)
    if (all.length !== 1) throw new Error(`no single ${name} in ${JSON.stringify((await items(app, listId)).map((i) => `${i.name}/${i.state}`))}`)
    return all[0]
  }

  let alice1: SpiceApp, alice2: SpiceApp, bob: SpiceApp

  it('a second device merges into the first instead of duplicating', async () => {
    alice1 = await device(tokens.alice, () => Date.now() + skew)
    alice2 = await device(tokens.alice)
    bob = await device(tokens.bob)
    await alice1.repo.addItem(Seed.MAIN_LIST_ID, 'BUY', 'Milk', true)
    await alice1.repo.addItem(Seed.MAIN_LIST_ID, 'BUY', 'Bananas', true)
    await alice1.repo.addCategory('Party', 5)
    await sync(alice1)
    await alice2.repo.addItem(Seed.MAIN_LIST_ID, 'BUY', 'Coffee', true)
    await sync(alice2)
    await sync(alice1)
    for (const p of [alice1, alice2]) {
      expect(new Set((await items(p)).map((i) => i.name))).toEqual(new Set(['Milk', 'Bananas', 'Coffee']))
      expect((await first(p.repo.observeLists())).length).toBe(1)
      expect((await first(p.repo.observeCategories())).length).toBe(13)
      expect((await first(p.repo.observeCatalog())).length).toBe(Seed.catalog.length + 1) // seeds matched up, plus "Coffee"
    }
    expect(await alice1.db.changeLog().count()).toBe(0)
  })

  it('an item added on one device appears on the other, and edits to different fields both survive', async () => {
    await alice2.repo.addItem(Seed.MAIN_LIST_ID, 'BUY', 'Dragon fruit', true)
    await sync(alice2)
    await sync(alice1)
    expect((await item(alice1, 'Dragon fruit')).state).toBe('BUY')
    // The new catalogue entry came too.
    expect(await alice1.repo.catalogFor('dragon fruit')).not.toBeNull()

    await alice1.repo.updateItem((await item(alice1, 'Milk')).id, (i) => ({ ...i, notes: 'lactose free' }))
    await alice2.repo.updateItem((await item(alice2, 'Milk')).id, (i) => ({ ...i, amount: 2 }))
    await sync(alice1); await sync(alice2); await sync(alice1)
    for (const p of [alice1, alice2]) {
      expect((await item(p, 'Milk')).notes).toBe('lactose free')
      expect((await item(p, 'Milk')).amount).toBe(2)
    }
  })

  it('state conflicts: the cart beats a stale delete, a stale move back is refused', async () => {
    // Phone 1 puts Bananas in the cart; phone 2 (not yet synced) deletes them.
    await alice1.repo.moveItem((await item(alice1, 'Bananas')).id, 'CART')
    await alice2.repo.deleteItem((await item(alice2, 'Bananas')).id)
    await sync(alice1); await sync(alice2)
    for (const p of [alice1, alice2]) expect((await item(p, 'Bananas')).state).toBe('CART')

    // Phone 1 puts Coffee in the cart; phone 2, still seeing it on the list, moves it to Next Time: refused.
    await sync(alice2)
    await alice1.repo.moveItem((await item(alice1, 'Coffee')).id, 'CART')
    await sync(alice1)
    await alice2.repo.moveItem((await item(alice2, 'Coffee')).id, 'NEXT')
    await sync(alice2)
    expect((await item(alice2, 'Coffee')).state).toBe('CART')
    await sync(alice1)
    expect((await item(alice1, 'Coffee')).state).toBe('CART')
  })

  it('push: a change on one device sends a StateChange to the other', async () => {
    const changes: JsonObject[] = []
    const h = await new JmapClient(url, tokens.alice).listen((c) => changes.push(c), () => {})
    try {
      await sleep(200)
      await alice1.repo.addItem(Seed.MAIN_LIST_ID, 'BUY', 'Lemons', true)
      await sync(alice1)
      for (let i = 0; i < 50 && changes.length === 0; i++) await sleep(100)
      expect(changes.length).toBeGreaterThan(0)
      expect(JSON.stringify(changes)).toContain('ListItem')
    } finally {
      h.cancel()
    }
    await sync(alice2)
    expect((await item(alice2, 'Lemons')).state).toBe('BUY')
  })

  it('the end-of-trip sweep: back-dated purchase, and an item taken back out of the trolley stays', async () => {
    await sync(alice1); await sync(alice2)
    // Bananas and Coffee are in the cart on both. Phone 2 takes Coffee back out before phone 1's sweep reaches the server.
    await alice2.repo.moveItem((await item(alice2, 'Coffee')).id, 'BUY')
    await sync(alice2)
    const cartAt = (await item(alice1, 'Bananas')).stateChangedAt
    skew = 2 * 3_600_000
    const inactive = 60 * 60_000
    expect(await alice1.repo.sweep(inactive, true)).toBeNull()
    expect((await items(alice1)).some((i) => i.name === 'Bananas')).toBe(false)
    await sync(alice1)
    // Coffee's destroy expected "cart", but it's back on the list: refused, so phone 1 takes the server's copy.
    expect((await item(alice1, 'Coffee')).state).toBe('BUY')
    await sync(alice2)
    expect((await items(alice2)).some((i) => i.name === 'Bananas')).toBe(false)
    expect((await alice2.repo.catalogFor('bananas'))!.lastBoughtAt).toBe(cartAt + inactive)
    // Phone 2's own sweep, with the trip timer synced from phone 1, has nothing left to do.
    await alice2.repo.sweep(inactive, true)
    await sync(alice2)
    expect((await item(alice2, 'Coffee')).state).toBe('BUY')
    skew = 0
  })

  it('a list shared between two people', async () => {
    cli('share', 'alice', 'Groceries', 'bob', '--yes')
    await sync(bob)
    const bobLists = await first(bob.repo.observeLists())
    expect(bobLists.length).toBe(2)
    const shared = bobLists.find(isShared)!
    expect(displayName(shared)).toBe('Groceries (Alice)')
    expect(shared.id).not.toBe(Seed.MAIN_LIST_ID) // shared lists get their own local id
    expect(shared.remoteId).toBe(Seed.MAIN_LIST_ID)
    expect(bob.sync.status.get().sharedBy).toEqual(['Alice'])
    expect(new Set((await items(bob, shared.id)).map((i) => i.name))).toEqual(new Set(['Milk', 'Coffee', 'Dragon fruit', 'Lemons']))

    // Bob adds to and ticks off the shared list; Alice sees it.
    await bob.repo.addItem(shared.id, 'BUY', 'Bread', true)
    await bob.repo.moveItem((await item(bob, 'Coffee', shared.id)).id, 'CART')
    await sync(bob)
    await sync(alice1)
    expect((await item(alice1, 'Bread')).state).toBe('BUY')
    expect((await item(alice1, 'Coffee')).state).toBe('CART')
    expect(await items(bob, Seed.MAIN_LIST_ID)).toEqual([]) // Bob's own list stays his

    // Bob combines his list with Alice's; the combined list is his alone, on his server account.
    await bob.repo.createCombinedList('Everything', [listRefOf(bobLists.find((l) => !isShared(l))!), listRefOf(shared)])
    await sync(bob)
    const bob2 = await device(tokens.bob)
    await sync(bob2)
    const onBob2 = (await first(bob2.repo.observeCombinedLists()))[0]
    expect(onBob2.name).toBe('Everything')
    expect(decodeRefs(onBob2.lists)).toEqual([{ accountId: 'self', listId: Seed.MAIN_LIST_ID }, listRefOf(shared)])
    expect(await first(alice1.repo.observeCombinedLists())).toEqual([])

    // Alice checks and stops sharing from her device (Sharing over JMAP); the list leaves Bob's.
    const sharing = (await alice1.sync.sharing())!
    const aliceList = (await first(alice1.repo.observeLists()))[0]
    const who = await sharing.load(aliceList)
    const bobPerson = who.people.find((p) => p.name === 'Bob')!
    expect(who.levels.get(bobPerson.id)).toBe('EDIT')
    await sharing.set(aliceList, bobPerson, 'NONE')
    expect((await sharing.load(aliceList)).levels.size).toBe(0)
    const notices: string[] = []
    bob.sync.notices.subscribe((n) => { if (n) notices.push(n.message) })
    await sync(bob)
    expect((await first(bob.repo.observeLists())).length).toBe(1)
    expect(bob.sync.status.get().sharedBy).toEqual([])
    // Bob hears about it, and the list leaves his combined list (on his other device too, once synced).
    expect(notices).toEqual(['Groceries (Alice) is no longer shared with you'])
    expect(decodeRefs((await first(bob.repo.observeCombinedLists()))[0].lists)).toEqual([{ accountId: 'self', listId: Seed.MAIN_LIST_ID }])
    await sync(bob)
    await sync(bob2)
    expect(decodeRefs((await first(bob2.repo.observeCombinedLists()))[0].lists)).toEqual([{ accountId: 'self', listId: Seed.MAIN_LIST_ID }])
  })

  it('leaving the app sends changes at once; a delete elsewhere still reaches a device that only sent', async () => {
    await alice1.repo.addItem(Seed.MAIN_LIST_ID, 'BUY', 'Flushed', true)
    expect(await alice1.db.changeLog().count()).toBeGreaterThan(0)
    // What going to the background does: send only, no fetch.
    await alice1.sync.flushNow()
    expect(await alice1.db.changeLog().count()).toBe(0)
    expect(alice1.sync.pending.get()).toBe(false)
    // The other device sees it and deletes it; the first one, which never fetched after its send, must hear of it.
    await sync(alice2)
    await alice2.repo.deleteItem((await item(alice2, 'Flushed')).id)
    await sync(alice2)
    await sync(alice1)
    expect((await items(alice1)).map((i) => i.name)).not.toContain('Flushed')
  })

  it('a device invite made in the app signs in another device', async () => {
    const [link, made] = await alice1.sync.makeInvite(false, false)
    expect(made.code.length).toBeGreaterThan(0)
    const invite = Invite.parse(`Scan this: ${link}`)!
    expect(invite.server).toBe(url)
    const alice3 = await device(null)
    alice3.sync.pendingInvite.set(invite)
    const r = await alice3.sync.join(invite, null)
    expect(r.kind).toBe('Joined')
    expect(alice3.sync.pendingInvite.get()).toBeNull()
    expect(alice3.settings.syncConfig.get()?.url).toBe(url)
    await sync(alice3)
    expect(alice3.sync.status.get().username).toBe('alice')
    expect(new Set((await items(alice3)).map((i) => i.name))).toEqual(new Set((await items(alice1)).map((i) => i.name)))
    // The invite was one use.
    expect((await (await device(null)).sync.join(invite, null)).kind).toBe('Failed')
  })

  it('in the background: syncs on sign-in, listens while in the foreground, syncs on a push', async () => {
    const until = async (what: string, f: () => Promise<boolean> | boolean) => {
      for (let i = 0; i < 100; i++) {
        if (await f()) return
        await sleep(100)
      }
      throw new Error(`timed out waiting for ${what}`)
    }
    const alice4 = await device(tokens.alice, undefined, true)
    await until('the first sync', () => alice4.sync.status.get().lastSyncAt != null)
    expect((await items(alice4)).some((i) => i.name === 'Milk')).toBe(true)
    alice4.sync.onForeground()
    await until('the stream to open', async () => { await sleep(300); return true })
    await alice1.repo.addItem(Seed.MAIN_LIST_ID, 'BUY', 'Limes', true)
    await sync(alice1)
    await until('the pushed change', async () => (await items(alice4)).some((i) => i.name === 'Limes'))
    alice4.sync.onBackground()
  })

  it('disconnecting keeps your own data', async () => {
    await alice2.sync.disconnect()
    expect(alice2.settings.syncConfig.get()).toBeNull()
    expect(alice2.sync.status.get().configured).toBe(false)
    expect((await items(alice2)).length).toBeGreaterThan(0)
    expect(await alice2.sync.syncNow()).toBe(false)
  })
})
