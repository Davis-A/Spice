// Keeping an installed app up to date. The app runs entirely from the service worker's cache, so it never fetches
// its own code unless a new version is out. On opening (and on coming back to it), it asks the host for
// version.json:
// * same version as this build: nothing is fetched or changed;
// * a different version: the service worker is updated, which downloads the whole new build, then the page reloads;
// * no answer (offline, host down): carry on as if it were the same version.

declare const __APP_VERSION__: string

/** The commit this build came from ("a1b2c3d", "a1b2c3d-dirty", or "dev"). */
export const APP_VERSION: string = __APP_VERSION__

let checking = false

export async function checkForUpdate(): Promise<void> {
  if (checking || !import.meta.env.PROD || !('serviceWorker' in navigator)) return
  checking = true
  try {
    let remote: string | undefined
    try {
      const r = await fetch('version.json', { cache: 'no-store' })
      if (!r.ok) return
      remote = ((await r.json()) as { version?: string }).version
    } catch {
      return
    }
    if (!remote || remote === APP_VERSION) return
    const reg = await navigator.serviceWorker.getRegistration()
    if (!reg) return
    // Install the new version (the browser may already have, in the background), then switch to it and reload.
    const switched = new Promise<boolean>((resolve) => {
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(true), { once: true })
      setTimeout(() => resolve(false), 60_000)
    })
    await reg.update().catch(() => {})
    const waiting = reg.waiting ?? (await installed(reg))
    if (!waiting) return
    waiting.postMessage('activate')
    if (await switched) location.reload()
  } finally {
    checking = false
  }
}

/** The new service worker once it has finished installing (cached the whole build), or null if it fails. */
function installed(reg: ServiceWorkerRegistration): Promise<ServiceWorker | null> {
  return new Promise((resolve) => {
    const sw = reg.installing
    if (!sw) return resolve(reg.waiting)
    sw.addEventListener('statechange', () => {
      if (sw.state === 'installed') resolve(sw)
      else if (sw.state === 'redundant') resolve(null)
    })
  })
}

/** Register the service worker, check now, and check again whenever the app comes back to the front. */
export function startUpdates() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  // (The browser also re-reads sw.js now and then; an unchanged sw.js changes nothing.)
  void navigator.serviceWorker.register('sw.js').then(() => checkForUpdate())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkForUpdate()
  })
}
