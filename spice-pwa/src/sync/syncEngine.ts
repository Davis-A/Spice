// Port of SyncEngine.kt.
import type { Daos, SpiceDatabase } from '../data/database'
import type { Item, ShoppingList } from '../data/entities'
import { Hlc, Ids } from '../data/hlc'
import { Adapters, withDeleted, type AnyAdapter } from './adapters'
import { arr, obj, str, strings, type Account, type Call, type JmapClient, type JsonObject, type Reply, type Session } from './jmap'

type Row = { id: string; deleted: boolean }

export interface Report {
  readonly pulled: number
  readonly pushed: number
  readonly problems: readonly string[]
  readonly session: Session
  /** Lists shared with you that this sync removed (their owner stopped sharing them, or deleted them). */
  readonly lost: readonly ShoppingList[]
}

type Kind = 'CREATE' | 'UPDATE' | 'DESTROY'

interface Op {
  readonly a: AnyAdapter
  readonly localId: string
  readonly row: Row
  readonly upTo: number
  readonly fields: ReadonlySet<string>
  readonly kind: Kind
  readonly account: string
  readonly rid: string
  readonly json?: JsonObject
  readonly expected?: string | null
  readonly sentState?: string | null
}

/**
 * One sync pass (SYNC.md, "Client"): pull every account's changes, push the outbox, then pull again if
 * anything was pushed. Local writes always go through the Repository, which logs them; this class writes
 * through the DAOs directly so that what it applies isn't logged back out.
 *
 * Network calls happen outside database transactions (an IndexedDB transaction can't stay open across a fetch);
 * applying each reply happens inside one.
 */
export class SyncEngine {
  private readonly ad = new Adapters()
  private primary = ''
  private accounts = new Map<string, Account>()
  private problems: string[] = []
  private lost: ShoppingList[] = []

  constructor(private readonly db: SpiceDatabase, private readonly client: JmapClient, private readonly hlc: Hlc) {}

  async sync(): Promise<Report> {
    this.problems = []
    this.lost = []
    const s = await this.client.session(true)
    this.primary = s.primary
    this.accounts = new Map(s.accounts.map((a) => [a.id, a]))
    await this.dropLostAccounts()
    if ((await this.db.sync().state(this.primary, this.ad.lists.type)) == null) await this.queueInitialUpload()
    let pulled = 0
    for (const acct of s.accounts) pulled += await this.pull(acct)
    const pushed = await this.push()
    if (pushed > 0) for (const acct of s.accounts) pulled += await this.pull(acct)
    return { pulled, pushed, problems: [...this.problems], session: s, lost: [...this.lost] }
  }

  /**
   * Send local changes and nothing else: one request (plus the session, if not already known). For when the app is
   * going away and may be frozen or closed any moment; the next full sync fetches whatever others changed. Safe
   * without a fetch first: edits are field patches, and stale state changes are caught by expectedStates as usual.
   * Does nothing before the first full sync (that uploads everything, and goes the normal way).
   */
  async flush(): Promise<number> {
    this.problems = []
    this.lost = []
    const s = await this.client.session(false)
    this.primary = s.primary
    this.accounts = new Map(s.accounts.map((a) => [a.id, a]))
    if ((await this.db.sync().state(this.primary, this.ad.lists.type)) == null) return 0
    return this.push()
  }

  private shared(accountId: string): Account | null {
    const a = this.accounts.get(accountId)
    return a && a.id !== this.primary ? a : null
  }

  // ------------------------------------------------------------------ accounts

  /** Lists whose owner stopped sharing them disappear, with their items. */
  private dropLostAccounts() {
    return this.db.withTransaction(async (t) => {
      for (const l of await t.lists.shared()) {
        const acct = l.accountId
        if (acct == null || this.accounts.has(acct)) continue
        if (!l.deleted) this.lost.push(l)
        for (const id of await t.items.idsInListIncludingDeleted(l.id)) {
          await t.changeLog.clear('item', id)
          await t.sync.deleteRow('item', id)
        }
        await t.items.purgeList(l.id)
        await t.changeLog.clear('list', l.id)
        await t.sync.deleteRow('list', l.id)
        await t.lists.purge(l.id)
        await t.sync.deleteStatesFor(acct)
        await t.sync.deleteRowsFor(acct)
      }
    })
  }

  /** First connection: everything you have is queued for upload ("*" marks it as such). */
  private queueInitialUpload() {
    return this.db.withTransaction(async (t) => {
      const stamp = this.hlc.now()
      for (const a of this.ad.all) {
        for (const id of await a.ownIds(t)) {
          const row = await a.get(t, id)
          if (row == null || row.deleted || (await t.sync.row(a.entity, id)) != null) continue
          await t.changeLog.insert({ entity: a.entity, rowId: id, field: '*', value: null, hlc: stamp })
        }
      }
    })
  }

  // ------------------------------------------------------------------ pull

  private args(accountId: string, kv: JsonObject): JsonObject {
    return { accountId, ...kv }
  }

  private ref(callId: string, name: string, path: string): JsonObject {
    return { resultOf: callId, name, path }
  }

  private async pull(acct: Account): Promise<number> {
    const personal = acct.id === this.primary
    let pending = this.ad.all.filter((a) => personal || a.shareable)
    const fullNeeded = new Set<string>()
    let n = 0
    while (pending.length > 0) {
      const calls: Call[] = []
      const plan: [AnyAdapter, string | null][] = []
      for (const a of pending) {
        const since = fullNeeded.has(a.type) ? null : await this.db.sync().state(acct.id, a.type)
        if (since == null) {
          calls.push({ name: `${a.type}/get`, args: this.args(acct.id, { ids: null }), id: `${a.type}:full` })
        } else {
          calls.push({ name: `${a.type}/changes`, args: this.args(acct.id, { sinceState: since, maxChanges: 1000 }), id: `${a.type}:ch` })
          for (const [suffix, path] of [['cr', '/created'], ['up', '/updated']]) {
            calls.push({
              name: `${a.type}/get`, args: this.args(acct.id, { '#ids': this.ref(`${a.type}:ch`, `${a.type}/changes`, path) }),
              id: `${a.type}:${suffix}`,
            })
          }
        }
        plan.push([a, since])
      }
      const replies = new Map((await this.client.call(calls)).map((r) => [r.id, r]))
      const again: AnyAdapter[] = []
      await this.db.withTransaction(async (t) => {
        for (const [a, since] of plan) {
          if (since == null) {
            const r = replies.get(`${a.type}:full`)
            if (!r) continue
            if (r.errorType != null) { this.problems.push(`${a.type}: ${r.errorType}`); continue }
            const firstContact = !fullNeeded.has(a.type)
            const seen = new Set<string>()
            for (const j of arr(r.args, 'list') ?? []) {
              seen.add(await this.apply(t, acct, a, j as JsonObject, firstContact))
              n++
            }
            // Anything we had from this account that the server no longer has was destroyed.
            for (const id of await t.sync.rowIds(a.entity, acct.id)) if (!seen.has(id)) await this.applyDestroyed(t, a, id)
            const state = str(r.args, 'state')
            if (state != null) await t.sync.putState({ accountId: acct.id, type: a.type, state })
          } else {
            const ch = replies.get(`${a.type}:ch`)
            if (!ch) continue
            const err = ch.errorType
            if (err === 'cannotCalculateChanges') { fullNeeded.add(a.type); again.push(a); continue }
            if (err != null) { this.problems.push(`${a.type}: ${err}`); continue }
            for (const suffix of ['cr', 'up']) {
              const r = replies.get(`${a.type}:${suffix}`)
              for (const j of (r ? arr(r.args, 'list') : null) ?? []) {
                await this.apply(t, acct, a, j as JsonObject, false)
                n++
              }
            }
            for (const rid of strings(ch.args.destroyed)) {
              await this.applyDestroyed(t, a, await a.localId(t, this.shared(acct.id)?.id ?? null, rid))
            }
            const newState = str(ch.args, 'newState')
            if (newState != null) await t.sync.putState({ accountId: acct.id, type: a.type, state: newState })
            if (ch.args.hasMoreChanges === true) again.push(a)
          }
        }
      })
      pending = again
    }
    return n
  }

  /**
   * Store the server's copy, keeping any field changed locally since the last push (it goes out next).
   * On first contact the server's copy wins outright.
   */
  private async apply(t: Daos, acct: Account, a: AnyAdapter, j: JsonObject, firstContact: boolean): Promise<string> {
    const shared = this.shared(acct.id)
    const id = await a.localId(t, shared?.id ?? null, str(j, 'id')!)
    const existing = await a.get(t, id)
    if (firstContact) await t.changeLog.clear(a.entity, id)
    const pending = new Set(await t.changeLog.pendingFields(a.entity, id))
    const stamp = this.hlc.now()
    let row = await a.fromJson(t, id, shared, j, existing, stamp)
    if (existing != null && pending.size > 0) {
      if (pending.has('*') || pending.has('id')) row = existing
      else {
        const local = await a.toJson(t, existing)
        const merged: JsonObject = { ...j }
        for (const [k, v] of Object.entries(local)) if (pending.has(k)) merged[k] = v
        row = withDeleted(await a.fromJson(t, id, shared, merged, existing, stamp), pending.has('deleted') ? existing.deleted : false)
      }
    }
    await a.upsert(t, row)
    // A pending state change or delete was decided against the old state: keep that as its base so the
    // server can tell it's stale (expectedStates).
    const base = pending.has('state') || pending.has('deleted') ? (await t.sync.row(a.entity, id))?.baseState ?? null : str(j, 'state')
    await t.sync.putRow({ entity: a.entity, id, accountId: acct.id, baseState: base })
    return id
  }

  private async applyDestroyed(t: Daos, a: AnyAdapter, id: string) {
    const existing = await a.get(t, id)
    if (existing == null) { await t.sync.deleteRow(a.entity, id); return }
    if (a.entity === 'list') {
      const l = existing as unknown as ShoppingList
      if (l.accountId != null && !l.deleted) this.lost.push(l)
    }
    // Someone deleted it while you were putting it in the cart: what happened in the shop wins.
    if (a.entity === 'item') {
      const item = existing as unknown as Item
      if (!item.deleted && item.state === 'CART' && (await t.changeLog.pendingFields('item', id)).includes('state')) {
        await this.resurrect(t, item)
        return
      }
    }
    await this.localDelete(t, a, existing)
  }

  private async localDelete(t: Daos, a: AnyAdapter, row: Row) {
    await a.upsert(t, withDeleted(row, true))
    await t.changeLog.clear(a.entity, row.id)
    await t.sync.deleteRow(a.entity, row.id)
  }

  /** Re-add an item the server destroyed, under a new id (the old one is a tombstone there). */
  private async resurrect(t: Daos, item: Item) {
    const copy: Item = { ...item, id: Ids.newId(), deleted: false, updatedAt: this.hlc.now() }
    await t.items.upsert(copy)
    await t.changeLog.insert({ entity: 'item', rowId: copy.id, field: 'id', value: copy.id, hlc: copy.updatedAt })
    await t.items.upsert({ ...item, deleted: true })
    await t.changeLog.clear('item', item.id)
    await t.sync.deleteRow('item', item.id)
  }

  // ------------------------------------------------------------------ push

  private async push(): Promise<number> {
    const d = this.db.daos
    const entries = await d.changeLog.all()
    if (entries.length === 0) return 0
    const groups = new Map<string, typeof entries>()
    for (const e of entries) {
      const k = `${e.entity}\u0000${e.rowId}`
      const g = groups.get(k)
      if (g) g.push(e)
      else groups.set(k, [e])
    }
    const ops: Op[] = []
    for (const es of groups.values()) {
      const { entity, rowId: id } = es[0]
      const upTo = Math.max(...es.map((e) => e.seq))
      const a = this.ad.byEntity.get(entity)
      const row = a ? await a.get(d, id) : null
      if (a == null || row == null) { await d.changeLog.clear(entity, id, upTo); continue }
      const fields = new Set(es.map((e) => e.field))
      const account = (await a.accountOf(d, row)) ?? this.primary
      const remote = await d.sync.row(entity, id)
      const rid = a.remoteId(row)
      const common = { a, localId: id, row, upTo, fields, rid }
      if (row.deleted) {
        if (remote == null) await d.changeLog.clear(entity, id, upTo)
        else ops.push({ ...common, kind: 'DESTROY', account: remote.accountId, expected: remote.baseState })
      } else if (remote == null) {
        ops.push({ ...common, kind: 'CREATE', account, json: await a.toJson(d, row), sentState: a.state(row) })
      } else if (remote.accountId !== account) {
        // Moved between accounts (e.g. into a list someone shared with you): destroy there, create here.
        ops.push({ ...common, kind: 'DESTROY', account: remote.accountId })
        ops.push({ ...common, kind: 'CREATE', account, json: await a.toJson(d, row), sentState: a.state(row) })
      } else {
        const full = await a.toJson(d, row)
        const patch = fields.has('*') || fields.has('id')
          ? full
          : Object.fromEntries(Object.entries(full).filter(([k]) => fields.has(k)))
        if (Object.keys(patch).length === 0) { await d.changeLog.clear(entity, id, upTo); continue }
        const expected = 'state' in patch ? remote.baseState : null
        ops.push({ ...common, kind: 'UPDATE', account, json: patch, expected, sentState: a.state(row) })
      }
    }
    if (ops.length === 0) return 0

    const calls: Call[] = []
    const opsByCall = new Map<string, Op[]>()
    const accountsInOrder = [...new Set(ops.map((o) => o.account))]
    for (const account of accountsInOrder) {
      const aops = ops.filter((o) => o.account === account)
      for (const a of this.ad.all) {
        const mine = aops.filter((o) => o.a.entity === a.entity)
        if (mine.length === 0) continue
        const callId = `${account}:${a.type}`
        const args: JsonObject = { accountId: account }
        const c = mine.filter((o) => o.kind === 'CREATE')
        if (c.length) args.create = Object.fromEntries(c.map((o) => [o.rid, o.json!]))
        const u = mine.filter((o) => o.kind === 'UPDATE')
        if (u.length) args.update = Object.fromEntries(u.map((o) => [o.rid, o.json!]))
        const x = mine.filter((o) => o.kind === 'DESTROY')
        if (x.length) args.destroy = x.map((o) => o.rid)
        const expected = mine.filter((o) => o.expected != null && o.kind !== 'CREATE')
        if (a === this.ad.items as unknown && expected.length) {
          args.expectedStates = Object.fromEntries(expected.map((o) => [o.rid, o.expected!]))
        }
        calls.push({ name: `${a.type}/set`, args, id: callId })
        opsByCall.set(callId, mine)
      }
    }
    const replies = await this.client.call(calls)
    const refetch: [string, Op][] = []
    await this.db.withTransaction(async (t) => {
      for (const r of replies) {
        const mine = opsByCall.get(r.id)
        if (!mine) continue
        if (r.errorType != null) { this.problems.push(`${r.id}: ${r.errorType}`); continue } // kept for a retry
        await this.applySetReply(t, r, mine, refetch)
      }
    })
    await this.refetch(refetch)
    return ops.length
  }

  private async applySetReply(t: Daos, r: Reply, mine: Op[], refetch: [string, Op][]) {
    const created = obj(r.args, 'created')
    const notCreated = obj(r.args, 'notCreated')
    const updated = obj(r.args, 'updated')
    const notUpdated = obj(r.args, 'notUpdated')
    const destroyed = new Set(strings(r.args.destroyed))
    const notDestroyed = obj(r.args, 'notDestroyed')
    const errType = (o: JsonObject | null, rid: string) => { const e = o ? obj(o, rid) : null; return e ? str(e, 'type') : null }
    // Destroys first (stable sort keeps the rest in order).
    const ordered = [...mine].sort((x, y) => Number(x.kind !== 'DESTROY') - Number(y.kind !== 'DESTROY'))
    for (const op of ordered) {
      const e = op.a.entity
      switch (op.kind) {
        case 'CREATE':
          if (created != null && op.rid in created) {
            await t.sync.putRow({ entity: e, id: op.localId, accountId: op.account, baseState: op.sentState ?? null })
            await t.changeLog.clear(e, op.localId, op.upTo)
          } else {
            const err = errType(notCreated, op.rid)
            if (err === 'alreadyExists') {
              await t.sync.putRow({ entity: e, id: op.localId, accountId: op.account, baseState: op.sentState ?? null })
              await t.changeLog.clear(e, op.localId, op.upTo)
              refetch.push([op.account, op])
            } else if (err === 'idDestroyed') {
              // An undo after the delete was already synced comes back under a new id.
              if (e === 'item' && !op.fields.has('*')) await this.resurrect(t, op.row as unknown as Item)
              else await this.localDelete(t, op.a, op.row)
            } else {
              this.problems.push(`create ${op.a.type} ${op.rid}: ${err}`)
              await t.changeLog.clear(e, op.localId, op.upTo)
            }
          }
          break
        case 'UPDATE':
          if (updated != null && op.rid in updated) {
            await t.changeLog.clear(e, op.localId, op.upTo)
            if (op.sentState != null && 'state' in op.json!) {
              await t.sync.putRow({ entity: e, id: op.localId, accountId: op.account, baseState: op.sentState })
            }
          } else if (errType(notUpdated, op.rid) === 'notFound') {
            await this.applyDestroyed(t, op.a, op.localId)
          } else {
            // A stale move that lost (itemStateConflict) or something we may not change: take the server's copy.
            await t.changeLog.clear(e, op.localId, op.upTo)
            refetch.push([op.account, op])
          }
          break
        case 'DESTROY':
          if (destroyed.has(op.rid) || errType(notDestroyed, op.rid) === 'notFound') {
            if ((await t.sync.row(e, op.localId))?.accountId === op.account) await t.sync.deleteRow(e, op.localId)
            await t.changeLog.clear(e, op.localId, op.upTo)
          } else {
            await t.changeLog.clear(e, op.localId, op.upTo)
            refetch.push([op.account, op])
          }
          break
      }
    }
  }

  private async refetch(what: [string, Op][]) {
    if (what.length === 0) return
    const groups = new Map<string, { acct: string; a: AnyAdapter; rids: string[] }>()
    for (const [acct, op] of what) {
      const k = `${acct}\u0000${op.a.entity}`
      const g = groups.get(k) ?? { acct, a: op.a, rids: [] }
      if (!g.rids.includes(op.rid)) g.rids.push(op.rid)
      groups.set(k, g)
    }
    const list = [...groups.values()]
    const calls = list.map(({ acct, a, rids }, i): Call => ({ name: `${a.type}/get`, args: this.args(acct, { ids: rids }), id: `r${i}` }))
    const replies = new Map((await this.client.call(calls)).map((r) => [r.id, r]))
    await this.db.withTransaction(async (t) => {
      for (const [i, { acct, a }] of list.entries()) {
        const r = replies.get(`r${i}`)
        const account = this.accounts.get(acct)
        if (!r || !account) continue
        for (const j of arr(r.args, 'list') ?? []) await this.apply(t, account, a, j as JsonObject, false)
        for (const rid of strings(r.args.notFound)) await this.applyDestroyed(t, a, await a.localId(t, this.shared(acct)?.id ?? null, rid))
      }
    })
  }
}
