// Settings → Sync (ui/settings/SyncSettings.kt, SYNC.md): sign in with an invite, see status, sync now, disconnect.
import { useEffect, useState } from 'preact/hooks'
import type { SpiceApp } from '../../app'
import { Invite, type JoinResult } from '../../sync/invite'
import { storageKeep } from '../../data/storageKeep'
import { Brand } from '../theme'
import { AlertDialog, ConfirmDialog, OutlinedTextField, TextButton } from '../common/dialogs'
import { useNow, useObservable } from '../common/hooks'
import { relativeTime } from '../common/sections'
import { Group, Pref } from './SettingsScreen'
import { AddDeviceDialog, InviteQrDialog } from './InviteDialogs'

export function SyncSection({ app, onScanInvite }: { app: SpiceApp; onScanInvite: () => void }) {
  const status = useObservable(app.sync.status)
  const config = useObservable(app.settings.syncConfig)
  const pending = useObservable(app.sync.pendingInvite)
  const keep = useObservable(storageKeep)
  // Web only: whether the browser has agreed to keep Spice's data (Android apps' data is always kept).
  const keepRow = keep === 'unknown' ? null : (
    <Pref title="Storage on this phone" divider={false} onClick={null}
      summary={keep === 'kept'
        ? "Kept: the browser won't clear Spice's data to free up space."
        : 'The browser may clear Spice\'s data if the phone runs low on space, and signing in again needs a new invite. Adding Spice to your home screen usually lets the browser keep it.'} />
  )
  const [signInDialog, setSignInDialog] = useState(false)
  const [detailsDialog, setDetailsDialog] = useState(false)
  const [disconnectDialog, setDisconnectDialog] = useState(false)
  const [addDeviceDialog, setAddDeviceDialog] = useState(false)
  // (people, signOutOthers) for the QR code being shown.
  const [qr, setQr] = useState<[boolean, boolean] | null>(null)
  const now = useNow(15_000)

  const c = config
  let summary = 'Tap to sync now'
  if (status.running) summary = 'Syncing…'
  else if (status.error != null) summary = `Couldn't sync: ${status.error}`
  else if (status.lastSyncAt != null && now - status.lastSyncAt < 60_000) summary = 'Synced just now'
  else if (status.lastSyncAt != null) summary = `Synced ${relativeTime(status.lastSyncAt, now)} ago. Tap to sync now.`

  return (
    <>
      <Group title="Sync" />
      {c == null ? (
        <>
          <Pref title="Sign in to sync" summary="Off. Your lists stay on this phone." divider={keepRow != null} onClick={() => setSignInDialog(true)} />
          {keepRow}
        </>
      ) : (
        <>
          <Pref title="Server" summary={[c.url, status.username != null ? `Signed in as ${status.username}` : null].filter((x) => x != null).join('\n')}
            onClick={null} />
          <Pref title="Sync now" summary={summary} onClick={() => app.sync.request(0)} />
          {status.sharedBy.length > 0 && (
            <Pref title="Shared with you" summary={`Lists from ${status.sharedBy.join(', ')}`} onClick={null} />
          )}
          {status.canInviteDevices && (
            <Pref title="Add a device" summary="Sign in a tablet or another phone as you, or move to a new phone, with a QR code."
              onClick={() => setAddDeviceDialog(true)} />
          )}
          {/* Only admins (`spice-server admin`) see this; the server refuses everyone else anyway. */}
          {status.canInvitePeople && (
            <Pref title="Invite people" summary="A QR code or link that lets people you know join this server." onClick={() => setQr([true, false])} />
          )}
          <Pref title="Disconnect" summary="Stop syncing. Your own lists stay on this phone." divider={keepRow != null} onClick={() => setDisconnectDialog(true)} />
          {keepRow}
        </>
      )}

      {signInDialog && (
        <AlertDialog onDismiss={() => setSignInDialog(false)} title="Sign in to sync"
          confirm={<>
            <TextButton onClick={() => { setSignInDialog(false); setDetailsDialog(true) }}>Enter details</TextButton>
            <TextButton onClick={() => { setSignInDialog(false); onScanInvite() }}>Scan QR code</TextButton>
          </>}
          dismiss={<TextButton onClick={() => setSignInDialog(false)}>Cancel</TextButton>}>
          Spice syncs with a server run by someone you know. Ask them for an invite, then scan its QR code or type in the server address and code. Tapping an invite link also works.
        </AlertDialog>
      )}
      {detailsDialog && (
        <DetailsDialog
          onDismiss={() => setDetailsDialog(false)}
          useToken={(url, token) => app.sync.connect(url, token)}
          onInvite={(inv) => { setDetailsDialog(false); app.sync.pendingInvite.set(inv) }}
          onConnected={() => setDetailsDialog(false)} />
      )}
      {pending && (
        <JoinDialog key={`${pending.server}|${pending.code}`} invite={pending} replacing={c?.url ?? null}
          onDismiss={() => app.sync.pendingInvite.set(null)}
          join={(name) => app.sync.join(pending, name)} />
      )}
      {addDeviceDialog && (
        <AddDeviceDialog onDismiss={() => setAddDeviceDialog(false)}
          onCreate={(signOut) => { setAddDeviceDialog(false); setQr([false, signOut]) }} />
      )}
      {qr && <InviteQrDialog app={app} people={qr[0]} signOutOthers={qr[1]} onDismiss={() => setQr(null)} />}
      {disconnectDialog && (
        <ConfirmDialog title="Disconnect from server?"
          text="Your own lists and catalogue stay on this phone. Lists other people share with you are removed from it."
          confirmLabel="Disconnect" destructive
          onDismiss={() => setDisconnectDialog(false)}
          onConfirm={() => { setDisconnectDialog(false); void app.sync.disconnect() }} />
      )}
    </>
  )
}

function withScheme(url: string): string {
  const u = url.trim().replace(/\/+$/, '')
  return u.includes('://') ? u : `https://${u}`
}

/** Server + code by hand. A pasted invite link in either box works too; so does a raw token, for admins. */
function DetailsDialog({ onDismiss, useToken, onInvite, onConnected }: {
  onDismiss: () => void
  useToken: (url: string, token: string) => Promise<string | null>
  onInvite: (inv: Invite) => void
  onConnected: () => void
}) {
  const [url, setUrl] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    // Pasted a whole invite message? Take it straight to the join step.
    const inv = Invite.parse(url) ?? Invite.parse(code)
    if (inv) onInvite(inv)
  }, [url, code])
  return (
    <AlertDialog onDismiss={onDismiss} title="Enter invite details"
      confirm={
        <TextButton disabled={busy || !url.trim() || !code.trim()} onClick={() => {
          if (code.trim().startsWith('spice_')) {
            setBusy(true)
            void (async () => {
              const e = await useToken(url, code)
              setError(e)
              setBusy(false)
              if (e == null) onConnected()
            })()
          } else {
            onInvite(new Invite(withScheme(url), code.trim()))
          }
        }}>{busy ? 'Connecting…' : 'Next'}</TextButton>
      }
      dismiss={<TextButton onClick={onDismiss}>Cancel</TextButton>}>
      <div style={{ paddingTop: '8px' }}>
        <OutlinedTextField value={url} onChange={(v) => { setUrl(v); setError(null) }} label="Server address"
          placeholder="https://spice.example.net" inputMode="url" autoCapitalize="off" />
        <OutlinedTextField value={code} onChange={(v) => { setCode(v); setError(null) }} label="Invite code"
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" autoCapitalize="characters" error={error != null}
          style={{ paddingTop: '8px' }}
          supporting={error != null ? <span style={{ color: Brand.Delete }}>{error}</span> : ' '} />
      </div>
    </AlertDialog>
  )
}

/** The one confirmation every route ends at: scanned QR, tapped link or typed details. */
function JoinDialog({ invite, replacing, onDismiss, join }: {
  invite: Invite
  replacing: string | null
  onDismiss: () => void
  join: (name: string | null) => Promise<JoinResult>
}) {
  const [needName, setNeedName] = useState(invite.group)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <AlertDialog onDismiss={() => { if (!busy) onDismiss() }} title={`Join ${invite.host}?`}
      confirm={
        <TextButton disabled={busy || (needName && !name.trim())} onClick={() => {
          setBusy(true)
          void (async () => {
            const r = await join(needName ? name : null)
            if (r.kind === 'NameRequired') setNeedName(true)
            else if (r.kind === 'Failed') setError(r.message)
            setBusy(false)
          })()
        }}>{busy ? 'Joining…' : 'Join'}</TextButton>
      }
      dismiss={<TextButton disabled={busy} onClick={onDismiss}>Cancel</TextButton>}>
      <div>This phone will sync your lists with the Spice server at {invite.server}.</div>
      {replacing != null && replacing !== invite.server && (
        <div style={{ paddingTop: '8px' }}>It replaces your current server, {replacing}.</div>
      )}
      {needName && (
        <OutlinedTextField value={name} onChange={(v) => { setName(v); setError(null) }} label="Your name"
          supporting="Shown to people you share lists with" autoCapitalize="words" style={{ paddingTop: '20px' }} />
      )}
      {error != null && <div style={{ color: Brand.Delete, paddingTop: '8px' }}>{error}</div>}
    </AlertDialog>
  )
}
