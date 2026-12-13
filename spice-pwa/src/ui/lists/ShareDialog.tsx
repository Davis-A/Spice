// ShareDialog.kt: share one of your lists with other people on your server: Off / View / Edit for each person.
import { useEffect, useRef, useState } from 'preact/hooks'
import type { SpiceApp } from '../../app'
import type { ShoppingList } from '../../data/entities'
import type { ListSharing, Sharing, ShareLevel } from '../../sync/sharing'
import { shareLevels } from '../../sync/sharing'
import { Brand, useSp, useTheme } from '../theme'
import { text } from '../common/components'
import { AlertDialog, TextButton } from '../common/dialogs'
import { CircularProgress } from '../common/Progress'
import { SegmentedButtonRow } from '../common/SegmentedButton'

const SHORT: Record<ShareLevel, string> = { NONE: 'Off', VIEW: 'View', EDIT: 'Edit' }

/** Kotlin's `e.message ?: e.javaClass.simpleName`. */
export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message || e.name
  return String(e)
}

export function ShareDialog({ app, list, onDismiss }: { app: SpiceApp; list: ShoppingList; onDismiss: () => void }) {
  const { colors } = useTheme()
  const sp = useSp()
  const sharing = useRef<Sharing | null>(null)
  const [state, setState] = useState<ListSharing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const s = await app.sync.sharing()
        if (!live) return
        if (s == null) {
          setError('Sign in to sync (Settings → Sync) to share lists with other people.')
        } else {
          sharing.current = s
          const st = await s.load(list)
          if (live) setState(st)
        }
      } catch (e) {
        if (live) setError(`Couldn't reach the server: ${errorText(e)}`)
      }
    })()
    return () => { live = false }
  }, [list.id])

  const st = state
  return (
    <AlertDialog onDismiss={onDismiss} title={`Share ${list.name}`}
      confirm={<TextButton onClick={onDismiss}>Done</TextButton>}>
      <div style={{ maxHeight: '420px', overflowY: 'auto' }}>
        {st == null && error == null && (
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <CircularProgress size={20} stroke={2} />
            <div style={{ width: '12px' }} />
            <span>Checking the server…</span>
          </div>
        )}
        {st != null && st.people.length === 0 && (
          <div>No one else is on your server yet. Invite someone first, then share with them here.</div>
        )}
        {st != null && st.people.length > 0 && (
          <>
            <div style={text(sp(13), 400, colors.text2)}>
              View: they see the list and its changes. Edit: they can also add, tick off and remove items.
            </div>
            {st.people.map((p) => {
              const level = st.levels.get(p.id) ?? 'NONE'
              return (
                <div key={p.id} style={{ paddingTop: '16px' }}>
                  <div style={text(sp(16), 500, colors.text0)}>{p.name}</div>
                  <div style={{ height: '6px' }} />
                  <SegmentedButtonRow options={shareLevels} selected={level} label={(l) => SHORT[l]} enabled={busy == null}
                    onSelect={(l) => {
                      if (level === l) return
                      setBusy(p.id)
                      setError(null)
                      void (async () => {
                        try {
                          await sharing.current?.set(list, p, l)
                          setState((cur) => {
                            const base = cur ?? st
                            const levels = new Map(base.levels)
                            levels.set(p.id, l)
                            return { ...base, levels }
                          })
                          app.sync.request(0)
                        } catch (e) {
                          setError(`Couldn't change sharing: ${errorText(e)}`)
                        }
                        setBusy(null)
                      })()
                    }} />
                </div>
              )
            })}
          </>
        )}
        {error != null && <div style={{ color: Brand.Delete, paddingTop: '12px' }}>{error}</div>}
      </div>
    </AlertDialog>
  )
}
