// Settings (ui/settings/SettingsScreen.kt): white bar, teal group headers, M3 switches.
import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import type { SpiceApp } from '../../app'
import { ThemeModeLabels, themeModes } from '../../data/settings'
import type { Navigator } from '../nav'
import { Brand, useSp, useTheme, withAlpha } from '../theme'
import { IconButton, text, useStatusBar } from '../common/components'
import { SingleChoiceDialog } from '../common/dialogs'
import { useObservable } from '../common/hooks'
import { SyncSection } from './SyncSettings'
import { version } from '../../../package.json'
import { APP_VERSION } from '../../update'

/** The web app's version (Android shows the package's versionName). */
const VERSION: string = `${version} (${APP_VERSION})`

export function SettingsRoute({ nav, app }: { nav: Navigator; app: SpiceApp }) {
  const st = app.settings
  const s = useObservable(st.settings)
  const { colors: c } = useTheme()
  const [themeDialog, setThemeDialog] = useState(false)
  useStatusBar(c.oled ? '#000000' : c.dark ? '#24313A' : '#727B7B')

  return (
    <div style={{ position: 'absolute', inset: 0, background: c.row, display: 'flex', flexDirection: 'column' }}>
      {/* White top bar (dark: row colour), 6dp shadow. */}
      <div style={{
        background: c.row, flex: 'none', position: 'relative', zIndex: 2, boxShadow: '0 3px 6px rgba(0,0,0,0.22)',
        paddingTop: 'env(safe-area-inset-top)',
      }}>
        <div style={{ height: '56px', display: 'flex', alignItems: 'center' }}>
          <IconButton icon="ArrowBack" label="Back" color={c.text0} onClick={() => nav.popBackStack()} />
          <div style={text(20, 500, c.text0, { paddingLeft: '8px' })}>Settings</div>
        </div>
      </div>
      <div class="v-scroll" style={{ flex: 1, minHeight: 0 }}>
        <Group title="Organise" />
        <Pref title="Categories" summary="Add, rename, rearrange and colour your categories" divider={false}
          onClick={() => nav.navigate({ kind: 'categories' })} />

        <Group title="Bundles" />
        <SwitchPref title="Show bundle names" summary="Show which bundle an item came from, after its name"
          checked={s.showBundleName} onChange={(v) => void st.setShowBundleName(v)} />
        <SwitchPref title="Suggest bundles" summary="Suggest a bundle of your recent purchases when adding items"
          checked={s.generateBundles} divider={false} onChange={(v) => void st.setGenerateBundles(v)} />

        <Group title="Shopping" />
        <SwitchPref title="Keep suggestions open"
          summary="Keep the suggestions open after adding an item, to add several in a row. The + on a suggestion (or a swipe) always keeps them open."
          checked={s.keepDropdownOpen} onChange={(v) => void st.setKeepDropdownOpen(v)} />
        <SwitchPref title="Show when you last bought things"
          summary="In the suggestions, show how long ago you last bought each item."
          checked={s.showLastBought} onChange={(v) => void st.setShowLastBought(v)} />
        <SwitchPref title="Later tab"
          summary="While shopping, swipe an item left to save it for later. It returns to the list on your next shop."
          checked={s.nextTimeEnabled} onChange={(v) => void st.setNextTimeEnabled(v)} />
        <SwitchPref title="Keep the trolley full"
          summary="Leave items in the trolley when you stop shopping, instead of taking them off the list. Swipe one right to mark it bought."
          checked={s.dontAutoClearCart} onChange={(v) => void st.setDontAutoClearCart(v)} />
        <SwitchPref title="Combine duplicates"
          summary="Adding an item that is already on the list increases its amount instead of adding it twice."
          checked={s.mergeExisting} onChange={(v) => void st.setMergeExisting(v)} />
        <SwitchPref title="Hide the tick button" summary="Swipe right to move items to the trolley instead."
          checked={s.hideCheckButton} divider={false} onChange={(v) => void st.setHideCheckButton(v)} />

        <SyncSection app={app} onScanInvite={() => nav.navigate({ kind: 'scanner', mode: 'invite' })} />

        <Group title="Appearance" />
        <Pref title="Theme" summary={ThemeModeLabels[s.theme]} onClick={() => setThemeDialog(true)} />
        <SwitchPref title="Larger text" summary={null} checked={s.largerText} divider={false}
          onChange={(v) => void st.setLargerText(v)} />

        <Group title="About" />
        <Pref title="Version" summary={VERSION} divider={false} onClick={null} />
        <div style={{ height: '16px' }} />
        <div style={{ height: 'env(safe-area-inset-bottom)' }} />
      </div>

      {themeDialog && (
        <SingleChoiceDialog title="Theme" options={[...themeModes]} selected={s.theme} label={(m) => ThemeModeLabels[m]}
          onDismiss={() => setThemeDialog(false)}
          onSelect={(m) => { setThemeDialog(false); void st.setTheme(m) }} />
      )}
    </div>
  )
}

export function Group({ title }: { title: string }) {
  const { colors } = useTheme()
  const sp = useSp()
  const tint = colors.dark ? '#56B8AD' : Brand.Teal
  return <div style={text(sp(14), 500, tint, { padding: '24px 0 8px 16px' })}>{title}</div>
}

function Divider() {
  const { colors } = useTheme()
  return <div style={{ height: '1px', background: withAlpha(colors.divider, 0.7) }} />
}

function Clickable({ onClick, children }: { onClick: (() => void) | null; children: ComponentChildren }) {
  return onClick
    ? <div class="rp" onClick={onClick} style={{ cursor: 'pointer', userSelect: 'none' }}>{children}</div>
    : <div>{children}</div>
}

export function Pref({ title, summary, divider = true, onClick }: {
  title: string
  summary: string | null
  divider?: boolean
  onClick: (() => void) | null
}) {
  const { colors } = useTheme()
  const sp = useSp()
  return (
    <Clickable onClick={onClick}>
      <div style={{ padding: '14px 16px' }}>
        <div style={text(sp(16), 400, colors.text0)}>{title}</div>
        {summary != null && <div style={text(sp(14), 400, colors.text2, { whiteSpace: 'pre-line' })}>{summary}</div>}
      </div>
      {divider && <Divider />}
    </Clickable>
  )
}

function SwitchPref({ title, summary, checked, divider = true, onChange }: {
  title: string
  summary: string | null
  checked: boolean
  divider?: boolean
  onChange: (v: boolean) => void
}) {
  const { colors } = useTheme()
  const sp = useSp()
  return (
    <Clickable onClick={() => onChange(!checked)}>
      <div style={{ display: 'flex', alignItems: 'center', padding: '14px 16px' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={text(sp(16), 400, colors.text0)}>{title}</div>
          {summary != null && <div style={text(sp(14), 400, colors.text2)}>{summary}</div>}
        </div>
        <div style={{ width: '16px', flex: 'none' }} />
        <TealSwitch checked={checked} onChange={onChange} />
      </div>
      {divider && <Divider />}
    </Clickable>
  )
}

/**
 * M3 Switch with the Settings screen's colours: checked track Brand.Teal and a white thumb (in every theme);
 * unchecked uses the theme's roles, where Theme.kt sets outline = divider and surfaceContainerHighest = header.
 */
function TealSwitch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const { colors } = useTheme()
  const outline = colors.divider
  return (
    <div role="switch" aria-checked={checked} onClick={(e) => { e.stopPropagation(); onChange(!checked) }}
      style={{
        width: '52px', height: '32px', borderRadius: '16px', boxSizing: 'border-box', flex: 'none', cursor: 'pointer',
        background: checked ? Brand.Teal : colors.surfaceHighest, border: `2px solid ${checked ? 'transparent' : outline}`,
        position: 'relative', transition: 'background-color 150ms, border-color 150ms',
      }}>
      <div style={{
        position: 'absolute', top: '50%', left: checked ? '34px' : '14px',
        width: checked ? '24px' : '16px', height: checked ? '24px' : '16px', borderRadius: '50%',
        transform: 'translate(-50%, -50%)', background: checked ? '#FFFFFF' : outline,
        transition: 'left 150ms, width 150ms, height 150ms, background-color 150ms',
      }} />
    </div>
  )
}
