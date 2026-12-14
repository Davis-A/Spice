// Asking the browser to keep Spice's data. A site's storage is "best-effort" by default: when the phone runs low on
// space the browser may delete all of it, unasked. "Persistent" storage is only ever deleted by the person (clearing
// the site's data, uninstalling). The browser decides whether to grant it, without a prompt in Chrome (it looks at
// things like whether the app is installed). Losing the data would mean signing in again, which needs a new invite.
import { State } from './observable'

/** 'kept': persistent storage granted. 'best-effort': not (yet). 'unknown': the browser can't say. */
export type StorageKeep = 'kept' | 'best-effort' | 'unknown'

export const storageKeep = new State<StorageKeep>('unknown')

/** Ask for persistent storage if not already granted, and record the answer. Safe to call again (e.g. after signing in). */
export async function askToKeepStorage(): Promise<void> {
  const s = typeof navigator !== 'undefined' ? navigator.storage : undefined
  if (!s?.persisted) return
  try {
    let kept = await s.persisted()
    if (!kept && s.persist) kept = await s.persist()
    storageKeep.set(kept ? 'kept' : 'best-effort')
  } catch {
    // Some browsers throw in private windows: leave it unknown.
  }
}
