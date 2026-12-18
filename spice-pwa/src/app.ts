// Port of SpiceApp.kt (the app container) plus the lifecycle hooks MainActivity has on Android.
import { SpiceDatabase } from './data/database'
import { Hlc } from './data/hlc'
import { Repository } from './data/repository'
import { SettingsStore, type KeyValueStorage } from './data/settings'
import { Invite } from './sync/invite'
import { SyncManager } from './sync/syncManager'
import { SweepScheduler } from './work/sweep'

export interface AppOptions {
  /** IndexedDB database name (default "spice"). */
  dbName?: string
  /** IndexedDB to use (default the global one). Tests pass a separate one per "device". */
  indexedDB?: IDBFactory
  /** Where settings live (default localStorage), and their key prefix (default "spice."). */
  storage?: KeyValueStorage
  storagePrefix?: string
  /**
   * Start background work: sync triggers, the sweep timer, page visibility and invite-link handling. Default true.
   * Tests turn it off and call `sync.syncNow()` themselves.
   */
  background?: boolean
  /** The clock for HLC stamps and the repository (tests move time on). */
  clock?: () => number
}

export class SpiceApp {
  /** Set by close(); stops timers being rescheduled. */
  closed = false
  private offs: (() => void)[] = []

  constructor(
    readonly settings: SettingsStore,
    readonly db: SpiceDatabase,
    readonly hlc: Hlc,
    readonly repo: Repository,
  ) {
    this.sync = new SyncManager(this, db, hlc)
  }

  readonly sync: SyncManager

  /** MainActivity.onResume / onPause: the end-of-trip check and sync on coming back; push only while visible. */
  private watchVisibility() {
    if (typeof document === 'undefined') return
    const changed = () => {
      if (document.visibilityState === 'visible') {
        SweepScheduler.reschedule(this)
        this.sync.onForeground()
      } else {
        this.sync.onBackground()
      }
    }
    document.addEventListener('visibilitychange', changed)
    this.offs.push(() => document.removeEventListener('visibilitychange', changed))
    if (document.visibilityState === 'visible') this.sync.onForeground()
  }

  /** MainActivity.takeInvite: an invite link the page was opened with waits in Settings → Sync. */
  private takeInvite() {
    const loc = (globalThis as { location?: Location }).location
    if (!loc) return
    const invite = Invite.fromUri(loc.href)
    if (invite) this.sync.pendingInvite.set(invite)
  }

  /** Start the background work (what SpiceApp.onCreate and MainActivity do on Android). */
  start() {
    this.sync.start()
    SweepScheduler.reschedule(this)
    this.watchVisibility()
    this.takeInvite()
  }

  /** Stop everything and close the database (tests; a page normally just goes away). */
  close() {
    this.closed = true
    this.offs.forEach((off) => off())
    this.offs = []
    this.sync.stop()
    SweepScheduler.cancel(this)
    this.db.close()
  }
}

/** Open the database, seed it, and start sync and the sweep. */
export async function createApp(options: AppOptions = {}): Promise<SpiceApp> {
  const settings = new SettingsStore(options.storage, options.storagePrefix)
  const deviceId = await settings.deviceId()
  const db = await SpiceDatabase.open(options.dbName ?? 'spice', options.indexedDB)
  const clock = options.clock ?? Date.now
  const hlc = new Hlc(deviceId, clock)
  const repo = new Repository(db, hlc, clock)
  const app = new SpiceApp(settings, db, hlc, repo)
  settings.setCatalogVersion(await repo.ensureSeeded(settings.catalogVersion()))
  if (options.background ?? true) app.start()
  return app
}
