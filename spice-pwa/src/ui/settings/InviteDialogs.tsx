// ui/settings/InviteDialogs.kt: "Add a device" and the invite QR code.
import { useEffect, useMemo, useState } from 'preact/hooks'
import qrcode from 'qrcode-generator'
import type { SpiceApp } from '../../app'
import type { MadeInvite } from '../../sync/jmap'
import { Brand, useSp, useTheme } from '../theme'
import { text } from '../common/components'
import { AlertDialog, Checkbox, TextButton } from '../common/dialogs'
import { CircularProgress } from '../common/Progress'
import { errorText } from '../lists/ShareDialog'
import { share } from '../main/MainScreen'

/** Settings → Sync → Add a device: choose whether it replaces this phone, then show the QR code. */
export function AddDeviceDialog({ onDismiss, onCreate }: { onDismiss: () => void; onCreate: (signOutOthers: boolean) => void }) {
  const { colors } = useTheme()
  const sp = useSp()
  const [signOut, setSignOut] = useState(false)
  return (
    <AlertDialog onDismiss={onDismiss} title="Add a device"
      confirm={<TextButton onClick={() => onCreate(signOut)}>Show QR code</TextButton>}
      dismiss={<TextButton onClick={onDismiss}>Cancel</TextButton>}>
      <div>
        Shows a QR code to scan in Spice on your other device (Settings → Sync → Sign in → Scan QR code). It signs that device in as you. It works once, within the next hour.
      </div>
      <div class="rp" onClick={() => setSignOut((v) => !v)} style={{
        display: 'flex', alignItems: 'center', marginTop: '12px', borderRadius: '8px', cursor: 'pointer',
      }}>
        <Checkbox checked={signOut} onChange={setSignOut} />
        <div style={{ paddingLeft: '4px' }}>
          <div>Sign out my other devices when it's used</div>
          <div style={text(sp(13), 400, colors.text2)}>
            For moving to a new phone. This phone and any others stop syncing once the new one signs in. Leave it off to add a tablet or second phone.
          </div>
        </div>
      </div>
    </AlertDialog>
  )
}

/**
 * Makes an invite and shows it as a QR code, with a share button for the link. `people` is the admin's invite for
 * new people; otherwise it's for another of your own devices.
 */
export function InviteQrDialog({ app, people, signOutOthers, onDismiss }: {
  app: SpiceApp
  people: boolean
  signOutOthers: boolean
  onDismiss: () => void
}) {
  const { colors } = useTheme()
  const sp = useSp()
  const [made, setMade] = useState<[string, MadeInvite] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    app.sync.makeInvite(people, signOutOthers).then(
      (m) => { if (live) setMade(m) },
      (e) => { if (live) setError(`Couldn't make the invite: ${errorText(e)}`) },
    )
    return () => { live = false }
  }, [])
  // Android keeps a device code out of screenshots (FLAG_SECURE); a web page can't, so that part has no equivalent.
  return (
    <AlertDialog onDismiss={onDismiss} title={people ? 'Invite people' : 'Add a device'}
      confirm={<TextButton onClick={onDismiss}>Done</TextButton>}
      // Only people invites get a Share button: a device code signs someone in as you, so it should go straight
      // from this screen to your other device, not through a messaging app.
      dismiss={made != null && people ? (
        <TextButton onClick={() => {
          const body = `Join me on Spice, a shared shopping list app. Open this on your phone after installing Spice: ${made[0]}`
          void share('', body)
        }}>Share link</TextButton>
      ) : undefined}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        {error != null ? (
          <div style={{ color: Brand.Delete, alignSelf: 'stretch' }}>{error}</div>
        ) : made == null ? (
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <CircularProgress size={20} stroke={2} />
            <div style={{ width: '12px' }} />
            <span>Asking the server…</span>
          </div>
        ) : (
          <>
            {/* Always dark on white, with a quiet zone, so it scans in dark themes too. */}
            <div style={{ background: '#FFFFFF', borderRadius: '8px', padding: '8px' }}>
              <QrCode text={made[0]} size={240} />
            </div>
            <div style={text(sp(15), 500, colors.text0, { fontFamily: 'ui-monospace, "Roboto Mono", "Droid Sans Mono", monospace', textAlign: 'center', paddingTop: '12px' })}>
              {made[1].code}
            </div>
            <div style={text(sp(13), 400, colors.text2, { paddingTop: '12px', alignSelf: 'stretch' })}>
              {explain(people, signOutOthers, made[1].expiresAt)}
            </div>
          </>
        )}
      </div>
    </AlertDialog>
  )
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function explain(people: boolean, signOutOthers: boolean, expiresAt: string): string {
  const t = Date.parse(expiresAt)
  const until = Number.isNaN(t) ? null : t
  if (people) {
    // DateTimeFormatter "EEEE d MMMM", in local time.
    const date = until != null ? (() => { const d = new Date(until); return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}` })() : null
    return 'Anyone with this code can join your server and pick their own name, up to 100 people' +
      (date != null ? `, until ${date}` : '') + '. Only share it with people you know. ' +
      'Whoever runs the server can see who used it, and cancel it.'
  }
  if (signOutOthers) {
    return 'Scan it on your new phone within ' + minutesLeft(until) + '. When it signs in, this phone ' +
      'and your other devices are signed out. Making another code cancels this one.'
  }
  return 'Scan it on your other device within ' + minutesLeft(until) + '. This phone stays signed in. ' +
    'Making another code cancels this one.'
}

function minutesLeft(until: number | null): string {
  if (until == null) return 'the hour'
  const mins = Math.max(1, Math.trunc((until - Date.now()) / 60_000))
  return mins >= 59 ? 'the hour' : `${mins} minutes`
}

/** A QR code as black-on-white SVG modules with a one-module quiet zone (ZXing's MARGIN 1), `size` dp square. */
function QrCode({ text: value, size }: { text: string; size: number }) {
  const path = useMemo(() => {
    const qr = qrcode(0, 'L')
    qr.addData(value, 'Byte')
    qr.make()
    const n = qr.getModuleCount()
    let d = ''
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 1} ${r + 1}h1v1h-1z`
    }
    return { d, n: n + 2 }
  }, [value])
  return (
    <svg width={size} height={size} viewBox={`0 0 ${path.n} ${path.n}`} shape-rendering="crispEdges" role="img"
      aria-label="Invite QR code" style={{ display: 'block', background: '#FFFFFF' }}>
      <path d={path.d} fill="#000000" />
    </svg>
  )
}
