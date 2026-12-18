// Port of Settings.kt: per-device preferences, never synced. DataStore becomes localStorage (namespaced keys).
import { State, type Observable } from './observable'

export type ThemeMode = 'SYSTEM' | 'LIGHT' | 'DARK' | 'OLED'
export const themeModes: readonly ThemeMode[] = ['SYSTEM', 'LIGHT', 'DARK', 'OLED']
export const ThemeModeLabels: Readonly<Record<ThemeMode, string>> = {
  SYSTEM: 'System default',
  LIGHT: 'Light',
  DARK: 'Dark',
  /** Pure black backgrounds, so an OLED screen leaves those pixels off. */
  OLED: 'OLED dark (pure black)',
}

export type SortMethod = 'CATEGORY' | 'NEWER' | 'OLDER' | 'ALPHA' | 'MANUAL'
export const sortMethods: readonly SortMethod[] = ['CATEGORY', 'NEWER', 'OLDER', 'ALPHA', 'MANUAL']
export const SortMethodLabels: Readonly<Record<SortMethod, string>> = {
  CATEGORY: 'Category',
  NEWER: 'Newest first',
  OLDER: 'Oldest first',
  ALPHA: 'A to Z',
  MANUAL: 'My own order',
}

/** Per-device preferences. Never synced. */
export interface Settings {
  readonly theme: ThemeMode
  readonly largerText: boolean
  readonly nextTimeEnabled: boolean
  readonly dontAutoClearCart: boolean
  readonly keepDropdownOpen: boolean
  readonly showLastBought: boolean
  readonly mergeExisting: boolean
  readonly hideCheckButton: boolean
  readonly showBundleName: boolean
  readonly generateBundles: boolean
  readonly sort: SortMethod
  readonly bundleSort: SortMethod
  readonly currentListId: string | null
  readonly autoBundleSize: number
  readonly inactiveMinutes: number
  readonly seenManualSortHint: boolean
}

export const defaultSettings: Settings = {
  theme: 'SYSTEM',
  largerText: false,
  nextTimeEnabled: true,
  dontAutoClearCart: false,
  keepDropdownOpen: false,
  showLastBought: true,
  mergeExisting: true,
  hideCheckButton: false,
  showBundleName: true,
  generateBundles: true,
  sort: 'CATEGORY',
  bundleSort: 'CATEGORY',
  currentListId: null,
  autoBundleSize: 10,
  inactiveMinutes: 60,
  seenManualSortHint: false,
}

/** `Settings.currentListId` for the All lists view: every list, yours and shared with you, together. */
export const ALL_LISTS = 'all'

/** Settings.currentListId for a combined list: this prefix, then its id. */
export const COMBINED_PREFIX = 'combined:'

export interface SyncConfig {
  readonly url: string
  readonly token: string
}

/** The bits of the Web Storage API used here, so tests can pass an in-memory store. */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** An in-memory stand-in for localStorage (tests, or when storage is blocked). */
export function memoryStorage(): KeyValueStorage {
  const m = new Map<string, string>()
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
  }
}

function defaultStorage(): KeyValueStorage {
  try {
    const s = (globalThis as { localStorage?: Storage }).localStorage
    if (s) {
      s.getItem('spice.probe')
      return s
    }
  } catch { /* blocked (private mode, sandboxed iframe) */ }
  return memoryStorage()
}

const THEMES = new Set<string>(themeModes)
const SORTS = new Set<string>(sortMethods)

/**
 * Settings in localStorage under `<prefix><key>` (default "spice."), with the same key names as the Android
 * DataStore. Values are JSON. Changes made in another tab arrive through the `storage` event.
 */
export class SettingsStore {
  private readonly _settings: State<Settings>
  private readonly _syncConfig: State<SyncConfig | null>

  /** Kotlin's `flow`. */
  readonly settings: Observable<Settings>
  /** The sync server, if one is connected (SYNC.md). The token sits in this origin's localStorage. */
  readonly syncConfig: Observable<SyncConfig | null>

  private readonly storage: KeyValueStorage

  /** `storage` defaults to localStorage (or memory if that's blocked). */
  constructor(storage?: KeyValueStorage, private readonly prefix = 'spice.') {
    this.storage = storage ?? defaultStorage()
    this._settings = new State(this.read())
    this._syncConfig = new State(this.readSync())
    this.settings = this._settings
    this.syncConfig = this._syncConfig
    if (storage == null && typeof addEventListener === 'function') {
      addEventListener('storage', (e: StorageEvent) => {
        if (e.key == null || e.key.startsWith(prefix)) this.reload()
      })
    }
  }

  private raw(key: string): unknown {
    const v = this.storage.getItem(this.prefix + key)
    if (v == null) return undefined
    try {
      return JSON.parse(v)
    } catch {
      return undefined
    }
  }

  private put(key: string, v: unknown) {
    if (v === undefined || v === null) this.storage.removeItem(this.prefix + key)
    else this.storage.setItem(this.prefix + key, JSON.stringify(v))
  }

  private read(): Settings {
    const d = defaultSettings
    const bool = (k: string, def: boolean) => { const v = this.raw(k); return typeof v === 'boolean' ? v : def }
    const int = (k: string, def: number) => { const v = this.raw(k); return typeof v === 'number' && Number.isInteger(v) ? v : def }
    const str = (k: string) => { const v = this.raw(k); return typeof v === 'string' ? v : null }
    const theme = str('theme')
    const sort = str('sort'), bundleSort = str('bundleSort')
    return {
      theme: theme != null && THEMES.has(theme) ? (theme as ThemeMode) : d.theme,
      largerText: bool('largerText', d.largerText),
      nextTimeEnabled: bool('nextTimeEnabled', d.nextTimeEnabled),
      dontAutoClearCart: bool('dontAutoClearCart', d.dontAutoClearCart),
      keepDropdownOpen: bool('keepDropdownOpen', d.keepDropdownOpen),
      showLastBought: bool('showLastBought', d.showLastBought),
      mergeExisting: bool('mergeExisting', d.mergeExisting),
      hideCheckButton: bool('hideCheckButton', d.hideCheckButton),
      showBundleName: bool('showBundleName', d.showBundleName),
      generateBundles: bool('generateBundles', d.generateBundles),
      sort: sort != null && SORTS.has(sort) ? (sort as SortMethod) : d.sort,
      bundleSort: bundleSort != null && SORTS.has(bundleSort) ? (bundleSort as SortMethod) : d.bundleSort,
      currentListId: str('currentListId'),
      autoBundleSize: int('autoBundleSize', d.autoBundleSize),
      inactiveMinutes: int('inactiveMinutes', d.inactiveMinutes),
      seenManualSortHint: bool('seenManualSortHint', d.seenManualSortHint),
    }
  }

  private readSync(): SyncConfig | null {
    const url = this.raw('syncUrl'), token = this.raw('syncToken')
    return typeof url === 'string' && typeof token === 'string' ? { url, token } : null
  }

  /** Re-read everything (after a write, or another tab's). Only changed values notify. */
  private reload() {
    const s = this.read()
    if (!shallowEqual(s, this._settings.get())) this._settings.set(s)
    const c = this.readSync()
    const old = this._syncConfig.get()
    if (c?.url !== old?.url || c?.token !== old?.token) this._syncConfig.set(c)
  }

  private async edit(block: () => void): Promise<void> {
    block()
    this.reload()
  }

  /** The starter catalogue version this device last seeded (see Seed.CATALOG_VERSION). Installs from before it are 1. */
  catalogVersion(): number {
    const v = this.raw('catalogVersion')
    return typeof v === 'number' && Number.isInteger(v) ? v : 1
  }

  setCatalogVersion(v: number) {
    this.put('catalogVersion', v)
  }

  async setSyncConfig(c: SyncConfig | null): Promise<void> {
    return this.edit(() => {
      this.put('syncUrl', c?.url)
      this.put('syncToken', c?.token)
    })
  }

  async current(): Promise<Settings> {
    return this._settings.get()
  }

  setTheme(v: ThemeMode) { return this.edit(() => this.put('theme', v)) }
  setLargerText(v: boolean) { return this.edit(() => this.put('largerText', v)) }
  setNextTimeEnabled(v: boolean) { return this.edit(() => this.put('nextTimeEnabled', v)) }
  setDontAutoClearCart(v: boolean) { return this.edit(() => this.put('dontAutoClearCart', v)) }
  setKeepDropdownOpen(v: boolean) { return this.edit(() => this.put('keepDropdownOpen', v)) }
  setShowLastBought(v: boolean) { return this.edit(() => this.put('showLastBought', v)) }
  setMergeExisting(v: boolean) { return this.edit(() => this.put('mergeExisting', v)) }
  setHideCheckButton(v: boolean) { return this.edit(() => this.put('hideCheckButton', v)) }
  setShowBundleName(v: boolean) { return this.edit(() => this.put('showBundleName', v)) }
  setGenerateBundles(v: boolean) { return this.edit(() => this.put('generateBundles', v)) }
  setSort(v: SortMethod) { return this.edit(() => this.put('sort', v)) }
  setBundleSort(v: SortMethod) { return this.edit(() => this.put('bundleSort', v)) }
  setCurrentList(id: string) { return this.edit(() => this.put('currentListId', id)) }
  setAutoBundleSize(v: number) { return this.edit(() => this.put('autoBundleSize', v)) }
  setSeenManualSortHint() { return this.edit(() => this.put('seenManualSortHint', true)) }
  /** Not in Settings.kt (which has no setter for it yet); here so the trip timer can be changed. */
  setInactiveMinutes(v: number) { return this.edit(() => this.put('inactiveMinutes', v)) }

  /** This device's id for the HLC, made once and kept. */
  async deviceId(): Promise<string> {
    const id = this.raw('deviceId')
    if (typeof id === 'string') return id
    const fresh = randomUuid()
    this.put('deviceId', fresh)
    return fresh
  }
}

/** A random (v4) UUID. Not `crypto.randomUUID`, which only exists on https pages. */
function randomUuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

function shallowEqual(a: object, b: object): boolean {
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>
  return Object.keys(x).every((k) => Object.is(x[k], y[k]))
}
