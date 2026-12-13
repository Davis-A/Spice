// The app root: theme, navigation and screens (MainActivity.kt + ui/Routes.kt).
import type { ComponentChildren } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import type { SpiceApp } from '../app'
import { ThemeContext, colorsFor, FONT } from './theme'
import { useObservable } from './common/hooks'
import { useBackHandler } from './common/back'
import { Navigator, type Route } from './nav'
import { MainModel } from './main/mainModel'
import { MainScreen } from './main/MainScreen'
import type { PendingBarcode } from './main/AddBox'
import { ItemEditRoute } from './edit/ItemEditScreen'
import { BundlesRoute } from './bundles/BundlesScreen'
import { BundleDetailRoute } from './bundles/BundleDetailScreen'
import { ListsRoute } from './lists/ListsScreen'
import { SettingsRoute } from './settings/SettingsScreen'
import { CategoriesRoute } from './categories/CategoriesScreen'
import { ScannerRoute } from './scanner/ScannerScreen'

function useSystemDark(): boolean {
  const q = useMemo(() => window.matchMedia('(prefers-color-scheme: dark)'), [])
  const [dark, setDark] = useState(q.matches)
  useEffect(() => {
    const f = () => setDark(q.matches)
    q.addEventListener('change', f)
    return () => q.removeEventListener('change', f)
  }, [q])
  return dark
}

export function App({ app }: { app: SpiceApp }) {
  const settings = useObservable(app.settings.settings)
  const systemDark = useSystemDark()
  const colors = colorsFor(settings.theme, systemDark)
  const theme = useMemo(() => ({ colors, bump: settings.largerText ? 2 : 0 }), [colors, settings.largerText])
  const nav = useMemo(() => new Navigator(), [])
  const vm = useMemo(() => new MainModel(app), [app])
  const stack = useObservable(nav.stack)
  const [scan, setScan] = useState<PendingBarcode | null>(null)

  // A sync invite (scanned QR code or opened link) is confirmed in Settings → Sync.
  const invite = useObservable(app.sync.pendingInvite)
  useEffect(() => {
    if (invite && nav.current.kind !== 'settings') nav.navigate({ kind: 'settings' })
  }, [invite])

  useEffect(() => {
    document.documentElement.style.background = colors.listBg
    document.documentElement.style.colorScheme = colors.dark ? 'dark' : 'light'
  }, [colors])

  return (
    <ThemeContext.Provider value={theme}>
      <div style={{ position: 'fixed', inset: 0, fontFamily: FONT, background: colors.listBg, overflow: 'hidden' }}>
        <MainScreen vm={vm} active={stack.length === 1} scanResult={scan} onScanConsumed={() => setScan(null)}
          onNavigate={(d) => {
            if (d.kind === 'editItem') nav.navigate({ kind: 'editItem', id: d.id, bundleItem: false })
            else nav.navigate({ kind: d.kind })
          }}
          onScan={() => nav.navigate({ kind: 'scanner', mode: 'add' })} />
        {stack.slice(1).map((r, i) => (
          <Screen key={i + ':' + r.kind} route={r} top={i === stack.length - 2} nav={nav} overlay={isOverlay(r)}>
            {renderRoute(r, nav, app, (code, format) => setScan({ code, format }))}
          </Screen>
        ))}
      </div>
    </ThemeContext.Provider>
  )
}

/** Item Edit (and what it opens) draws over the list without hiding it, like the Android dialog destinations. */
function isOverlay(r: Route): boolean {
  return r.kind === 'editItem' || (r.kind === 'categories' && !!r.over) || (r.kind === 'scanner' && r.mode === 'link')
}

function renderRoute(r: Route, nav: Navigator, app: SpiceApp, onScanned: (code: string, format: string) => void) {
  switch (r.kind) {
    case 'editItem': return <ItemEditRoute nav={nav} app={app} isBundleItem={r.bundleItem} id={r.id} />
    case 'bundles': return <BundlesRoute nav={nav} app={app} />
    case 'bundle': return <BundleDetailRoute nav={nav} app={app} id={r.id} />
    case 'lists': return <ListsRoute nav={nav} app={app} />
    case 'settings': return <SettingsRoute nav={nav} app={app} />
    case 'categories': return <CategoriesRoute nav={nav} app={app} />
    case 'scanner': return <ScannerRoute nav={nav} app={app} linkToName={r.catalogName ?? null} inviteMode={r.mode === 'invite'} onScanned={onScanned} />
    default: return null
  }
}

/** A screen on the back stack: Back pops it; it fades in over what's below (Navigation Compose's default). */
function Screen({ route, top, nav, overlay, children }: { route: Route; top: boolean; nav: Navigator; overlay: boolean; children: ComponentChildren }) {
  useBackHandler(top && route.kind !== 'editItem', () => nav.popBackStack())
  return (
    <div class={overlay ? undefined : 'screen-in'} style={{ position: 'absolute', inset: 0, zIndex: 10 }}>
      {children}
    </div>
  )
}
