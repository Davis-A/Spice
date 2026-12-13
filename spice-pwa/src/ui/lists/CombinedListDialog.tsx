// New or edit combined list (ui/lists/CombinedListDialog.kt): a name, and which lists (yours and shared with you)
// it shows.
import { useEffect, useState } from 'preact/hooks'
import { listRefOf, sameRef, type ListRef, type ShoppingList } from '../../data/entities'
import { Brand, useTheme } from '../theme'
import { text } from '../common/components'
import { AlertDialog, Checkbox, OptionRow, OutlinedTextField, TextButton } from '../common/dialogs'

export function CombinedListDialog({ title, lists, initialName = '', initial = [], confirmLabel, nameTaken, onDismiss, onConfirm }: {
  title: string
  lists: ShoppingList[]
  initialName?: string
  initial?: ListRef[]
  confirmLabel: string
  nameTaken: (name: string) => Promise<boolean>
  onDismiss: () => void
  onConfirm: (name: string, refs: ListRef[]) => void
}) {
  const { colors } = useTheme()
  const [name, setName] = useState(initialName)
  const [chosen, setChosen] = useState<ListRef[]>(() => initial.filter((r) => lists.some((l) => sameRef(listRefOf(l), r))))
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      const e = !name.trim() ? 'Give it a name' : (await nameTaken(name)) ? 'That name is already used' : null
      if (live) setError(e)
    })()
    return () => { live = false }
  }, [name])
  const has = (r: ListRef) => chosen.some((c) => sameRef(c, r))
  const toggle = (r: ListRef) => setChosen(has(r) ? chosen.filter((c) => !sameRef(c, r)) : [...chosen, r])
  // Kept in the order of the Lists screen.
  const confirm = () => onConfirm(name, lists.map(listRefOf).filter(has))
  const ok = error == null && chosen.length > 0
  return (
    <AlertDialog onDismiss={onDismiss} title={title}
      confirm={<TextButton disabled={!ok} onClick={confirm}>{confirmLabel}</TextButton>}
      dismiss={<TextButton onClick={onDismiss}>Cancel</TextButton>}>
      <OutlinedTextField value={name} onChange={setName} placeholder="Name" autoFocus={!initialName} autoCapitalize="words"
        error={error != null && name.length > 0}
        supporting={error && name.length > 0 ? <span style={{ color: Brand.Delete }}>{error}</span> : ' '}
        onEnter={() => { if (ok) confirm() }} />
      <div class="dialog-list" style={{ maxHeight: '320px' }}>
        {lists.map((l) => {
          const r = listRefOf(l)
          return (
            <OptionRow pad={2} onClick={() => toggle(r)}>
              <Checkbox checked={has(r)} />
              <div style={{ width: '8px' }} />
              <div>
                <div style={text(14, 400, colors.onSurfaceVariant, { letterSpacing: '0.25px' })}>{l.name}</div>
                {l.ownerName && <div style={text(12, 400, colors.text3)}>{l.ownerName}'s</div>}
              </div>
            </OptionRow>
          )
        })}
      </div>
    </AlertDialog>
  )
}
