// Port of SyncManager.kt. Android's 15-minute WorkManager job becomes: sync on start, when the page becomes
// visible again (SpiceApp calls onForeground), when the browser comes back online, and every 15 minutes while open.
import { displayName, listRefOf } from '../data/entities'
import type { SpiceApp } from '../app'
import type { SpiceDatabase } from '../data/database'
import type { Hlc } from '../data/hlc'
import { State, type Observable } from '../data/observable'
import type { SyncConfig } from '../data/settings'
import { SweepScheduler } from '../work/sweep'
import { Invite, redeemInvite, type JoinResult } from './invite'
import { JmapClient, JmapException, type EventSourceHandle, type MadeInvite } from './jmap'
import { Sharing } from './sharing'
import { SyncEngine } from './syncEngine'

export interface SyncStatus {
  readonly configured: boolean
  readonly running: boolean
  readonly lastSyncAt: number | null
  readonly error: string | null
  readonly username: string | null
  /** Names of people who share lists with you. */
  readonly sharedBy: readonly string[]
  /** Settings → Sync can show "Add a device" (the server supports it) and "Invite people" (you're an admin). */
  readonly canInviteDevices: boolean
  readonly canInvitePeople: boolean
  readonly problems: readonly string[]
}

export const initialSyncStatus: SyncStatus = {
  configured: false, running: false, lastSyncAt: null, error: null, username: null, sharedBy: [],
  canInviteDevices: false, canInvitePeople: false, problems: [],
}

/** Kotlin's coroutine Mutex: callers run one at a time, in order. */
export class Mutex {
  private tail: Promise<void> = Promise.resolve()
  async withLock<T>(f: () => Promise<T>): Promise<T> {
    const prev = this.tail
    let release!: () => void
    this.tail = new Promise((r) => (release = r))
    await prev
    try {
      return await f()
    } finally {
      release()
    }
  }
}

/**
 * When to sync (SYNC.md, "Client"): soon after a local change (after the undo window), when the server pushes
 * a change while the app is open, when it comes back to the foreground, and every 15 minutes while open.
 */
/** "Family (Bob) is no longer shared with you", or "A and B are …". */
export function noLongerShared(names: readonly string[]): string {
  const who = names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${who} ${names.length <= 1 ? 'is' : 'are'} no longer shared with you`
}

export class SyncManager {
  static readonly LOCAL_DELAY_MS = 5_000
  static readonly PERIOD_MS = 15 * 60_000
  /** How long to wait before reopening a push connection that closed. */
  static readonly RELISTEN_MS = 30_000
  /** After a failed sync with changes still to send: retry after this, doubling each time up to RETRY_MAX_MS. */
  static readonly RETRY_MS = 15_000
  static readonly RETRY_MAX_MS = 5 * 60_000

  private readonly _status = new State<SyncStatus>(initialSyncStatus)
  readonly status: Observable<SyncStatus> = this._status

  /** An invite waiting for the user to confirm (from a scanned QR code, an opened link or typed details). */
  readonly pendingInvite = new State<Invite | null>(null)

  /** Things to tell the person about after a sync (e.g. a list no longer shared with them). */
  readonly notices = new State<{ message: string } | null>(null)

  /**
   * Local changes the server hasn't confirmed yet: not sent, or sent and waiting for the reply (entries leave the
   * change log only once the server has answered). The main screen shows a small indicator while it's true.
   */
  readonly pending = new State<boolean>(false)
  private retryMs = SyncManager.RETRY_MS

  private readonly mutex = new Mutex()
  private engine: [SyncConfig, SyncEngine] | null = null
  private push: EventSourceHandle | null = null
  private foreground = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private relisten: ReturnType<typeof setTimeout> | undefined
  private periodic: ReturnType<typeof setInterval> | undefined
  private offs: (() => void)[] = []
  private stopped = false

  constructor(private readonly app: SpiceApp, private readonly db: SpiceDatabase, private readonly hlc: Hlc) {}

  start(): void {
    this.stopped = false
    let last: SyncConfig | null | undefined = undefined
    this.offs.push(this.app.settings.syncConfig.subscribe((c) => {
      if (last !== undefined && c?.url === last?.url && c?.token === last?.token) return
      last = c
      this._status.update((s) => ({ ...s, configured: c != null }))
      void this.refreshPending()
      clearInterval(this.periodic)
      this.periodic = undefined
      if (c != null) {
        this.periodic = setInterval(() => this.request(0), SyncManager.PERIOD_MS)
        this.request(0)
      }
    }))
    // Local edits: wait out the undo snackbar so a quick undo never reaches the server.
    // Sequence numbers only grow, so a higher MAX(seq) than last time means a new local change.
    let latest: number | null | undefined = undefined
    this.offs.push(this.db.changes.change_log.subscribe(() => {
      void this.db.changeLog().latest().then((n) => {
        const prev = latest
        latest = n
        if (prev !== undefined && n != null && n > (prev ?? 0)) this.request(SyncManager.LOCAL_DELAY_MS)
      }, () => {})
      void this.refreshPending()
    }))
    void this.refreshPending()
    if (typeof addEventListener === 'function') {
      const online = () => this.request(0)
      addEventListener('online', online)
      this.offs.push(() => removeEventListener('online', online))
    }
  }

  /** Stop every timer, listener and push connection (not in Kotlin, where the app scope never ends). */
  stop(): void {
    this.stopped = true
    this.offs.forEach((off) => off())
    this.offs = []
    clearTimeout(this.timer)
    clearTimeout(this.relisten)
    clearInterval(this.periodic)
    this.push?.cancel()
    this.push = null
    this.foreground = false
  }

  private async hasPending(): Promise<boolean> {
    if (this.app.settings.syncConfig.get() == null) return false
    return (await this.db.changeLog().count().catch(() => 0)) > 0
  }

  private async refreshPending() {
    this.pending.set(await this.hasPending())
  }

  /** Sync after `delayMs`; a later request replaces an earlier one that hasn't started yet. */
  request(delayMs = 0): void {
    if (this.stopped) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.syncNow(), delayMs)
  }

  private engineFor(c: SyncConfig): SyncEngine {
    let eng = this.engine && this.engine[0].url === c.url && this.engine[0].token === c.token ? this.engine[1] : null
    if (eng == null) {
      eng = new SyncEngine(this.db, new JmapClient(c.url, c.token), this.hlc)
      this.engine = [c, eng]
    }
    return eng
  }

  /** Send local changes now, without fetching (see SyncEngine.flush). Failures wait for the next sync. */
  async flushNow(): Promise<void> {
    await this.mutex.withLock(async () => {
      const c = this.app.settings.syncConfig.get()
      if (c == null) return
      try {
        await this.engineFor(c).flush()
      } catch {
        // Offline or the like: the changes stay queued for the next sync (and the retry timer, if one's set).
      }
    })
    void this.refreshPending()
  }

  async syncNow(): Promise<boolean> {
    return this.mutex.withLock(async () => {
      const c = this.app.settings.syncConfig.get()
      if (c == null) return false
      const eng = this.engineFor(c)
      this._status.update((s) => ({ ...s, running: true }))
      try {
        const r = await eng.sync()
        if (r.lost.length) {
          // Lists no longer shared with you leave your combined lists, and you hear about it.
          await this.app.repo.dropFromCombined(r.lost.map(listRefOf))
          this.notices.set({ message: noLongerShared(r.lost.map(displayName)) })
        }
        this._status.update((s) => ({
          ...s, running: false, lastSyncAt: Date.now(), error: null, username: r.session.username,
          sharedBy: r.session.accounts.filter((a) => !a.isPersonal).map((a) => a.name), problems: r.problems,
          canInviteDevices: r.session.canInviteDevices, canInvitePeople: r.session.canInvitePeople,
        }))
        if (r.pulled > 0) SweepScheduler.reschedule(this.app)
        if (this.foreground && this.push == null) this.listen()
        this.retryMs = SyncManager.RETRY_MS
        return true
      } catch (e) {
        this._status.update((s) => ({ ...s, running: false, error: errorMessage(e) }))
        // Changes still waiting (offline, a dropped connection, the server restarting): try again soon, backing
        // off, rather than leaving them until the next 15-minute sync or the next time the app is opened.
        if (await this.hasPending()) {
          this.request(this.retryMs)
          this.retryMs = Math.min(this.retryMs * 2, SyncManager.RETRY_MAX_MS)
        }
        return false
      }
    })
  }

  /**
   * Sharing for one of your own lists, or null when not signed in. Syncs first, so a list made on this device
   * exists on the server before it's shared.
   */
  async sharing(): Promise<Sharing | null> {
    const c = this.app.settings.syncConfig.get()
    if (c == null) return null
    await this.syncNow()
    return new Sharing(new JmapClient(c.url, c.token))
  }

  /**
   * Make an invite link to show as a QR code: for another of your devices (`signOutOthers` when moving to a new
   * phone), or, for admins, for new people (`people`). It names this device's server, so the new device uses the
   * same address. Returns the `spice://join` link and the invite.
   */
  async makeInvite(people: boolean, signOutOthers: boolean): Promise<[string, MadeInvite]> {
    const c = this.app.settings.syncConfig.get()
    if (c == null) throw new JmapException('not signed in')
    const made = await new JmapClient(c.url, c.token).makeInvite(people, signOutOthers)
    return [new Invite(c.url, made.code, people).toShareLink(), made]
  }

  /** Use an invite. If this device was signed in to a server already, that connection is replaced. */
  async join(invite: Invite, name: string | null): Promise<JoinResult> {
    const r = await redeemInvite(invite, deviceName(), name)
    if (r.kind === 'Joined') {
      if (this.app.settings.syncConfig.get() != null) await this.disconnect()
      await this.app.settings.setSyncConfig({ url: invite.server, token: r.token })
      this.pendingInvite.set(null)
    }
    return r
  }

  /** Check the server and token, then save them. Returns an error message, or null on success. */
  async connect(url: string, token: string): Promise<string | null> {
    const trimmed = url.trim().replace(/\/+$/, '')
    const clean = trimmed.includes('://') ? trimmed : `https://${trimmed}`
    try {
      await new JmapClient(clean, token.trim()).session()
      await this.app.settings.setSyncConfig({ url: clean, token: token.trim() })
      return null
    } catch (e) {
      return errorMessage(e)
    }
  }

  /** Stop syncing. Your data stays; lists other people shared with you are removed from this device. */
  async disconnect(): Promise<void> {
    await this.mutex.withLock(async () => {
      this.push?.cancel()
      this.push = null
      this.engine = null
      await this.app.settings.setSyncConfig(null)
      await this.db.withTransaction(async (t) => {
        for (const l of await t.lists.shared()) {
          await t.items.purgeList(l.id)
          await t.lists.purge(l.id)
        }
        await t.sync.clearRows()
        await t.sync.clearStates()
      })
      this._status.set(initialSyncStatus)
    })
  }

  onForeground(): void {
    this.foreground = true
    this.request(0)
  }

  onBackground(): void {
    this.foreground = false
    // Going to the background (switching apps, locking the phone, closing it) with changes not yet sent: send them
    // now, without waiting out the undo snackbar. The browser may freeze or close the page any moment, and a
    // timer wouldn't fire until it's next opened. Start it directly (hidden pages' timers are throttled to once a
    // second or slower), and only send: a full sync's fetches first take several round trips, which can be too long.
    void this.hasPending().then((p) => {
      if (!p || this.stopped) return
      clearTimeout(this.timer)
      void this.flushNow()
    })
    clearTimeout(this.relisten)
    this.push?.cancel()
    this.push = null
  }

  private listen(): void {
    const eng = this.engine
    if (eng == null || this.stopped) return
    const [c] = eng
    // Hold the slot while connecting, so a second sync doesn't open a second stream.
    let handle: EventSourceHandle | null = null
    let cancelled = false
    const mine: EventSourceHandle = { cancel: () => { cancelled = true; handle?.cancel() } }
    this.push = mine
    new JmapClient(c.url, c.token).listen(
      () => this.request(0),
      () => {
        if (this.push === mine) this.push = null
        if (this.foreground && !this.stopped) {
          clearTimeout(this.relisten)
          this.relisten = setTimeout(() => { if (this.foreground && this.push == null) this.listen() }, SyncManager.RELISTEN_MS)
        }
      },
    ).then(
      (h) => { handle = h; if (cancelled) h.cancel() },
      () => { if (this.push === mine) this.push = null },
    )
  }
}

function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message || e.name
  return String(e)
}

/** "Chrome on Android", "Safari on iPhone": shown by `spice-server devices`. */
export function deviceName(): string {
  const nav = (globalThis as { navigator?: Navigator & { userAgentData?: { brands?: { brand: string }[]; platform?: string; mobile?: boolean } } }).navigator
  const ua = nav?.userAgent ?? ''
  const data = nav?.userAgentData
  let browser: string | null = null
  let platform: string | null = null
  if (data) {
    const brands = (data.brands ?? []).map((b) => b.brand).filter((b) => !/not.?a.?brand|chromium/i.test(b))
    browser = brands.find((b) => /edge/i.test(b)) ? 'Edge' : brands.find((b) => /chrome/i.test(b)) ? 'Chrome' : brands[0] ?? null
    if (browser === 'Microsoft Edge') browser = 'Edge'
    if (browser === 'Google Chrome') browser = 'Chrome'
    platform = data.platform || null
  }
  if (!browser) {
    browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /SamsungBrowser\//.test(ua) ? 'Samsung Internet'
      : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null
  }
  if (!platform) {
    platform = /Android/.test(ua) ? 'Android' : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad'
      : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS'
      : /Linux/.test(ua) ? 'Linux' : null
  }
  if (browser && platform) return `${browser} on ${platform}`
  return browser ?? (platform ? `Web browser on ${platform}` : 'Web browser')
}
