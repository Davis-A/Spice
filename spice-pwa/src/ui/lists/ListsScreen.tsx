// "Lists" (ui/lists/ListsScreen.kt): purple rows, ⋮ Rename / Share… / Reorder / Delete, drag the icon to reorder.
import { useMemo, useRef, useState } from 'preact/hooks'
import type { SpiceApp } from '../../app'
import type { CombinedList, ShoppingList } from '../../data/entities'
import { decodeRefs, displayName, isShared, listRefOf, sameRef } from '../../data/entities'
import type { Navigator } from '../nav'
import { Brand, useTheme } from '../theme'
import { Icon, IconButton, SectionHeader, TopBar, text } from '../common/components'
import { ConfirmDialog, SingleChoiceDialog, TextInputDialog } from '../common/dialogs'
import { useObservable } from '../common/hooks'
import { HandleReorderList, flatRows } from '../common/HandleReorder'
import { useSnackbarHost } from '../common/SnackbarHost'
import { ConfigRow, type RowMenuItem } from './ConfigRow'
import { ShareDialog } from './ShareDialog'
import { CombinedListDialog } from './CombinedListDialog'

export function ListsRoute({ nav, app }: { nav: Navigator; app: SpiceApp }) {
  const repo = app.repo
  const { colors } = useTheme()
  const lists = useObservable(useMemo(() => repo.observeLists(), [repo]))
  const counts = useObservable(useMemo(() => repo.observeBuyCounts(), [repo]))
  const combinedLists = useObservable(useMemo(() => repo.observeCombinedLists(), [repo]))
  const [creatingCombined, setCreatingCombined] = useState(false)
  const [editingCombined, setEditingCombined] = useState<CombinedList | null>(null)
  const [deletingCombined, setDeletingCombined] = useState<CombinedList | null>(null)
  const settings = useObservable(app.settings.settings)
  const syncConfig = useObservable(app.settings.syncConfig)
  const snackbar = useSnackbarHost()
  const scroller = useRef<HTMLDivElement>(null)

  const [creating, setCreating] = useState(false)
  const [renaming, setRenaming] = useState<ShoppingList | null>(null)
  const [deleting, setDeleting] = useState<ShoppingList | null>(null)
  const [movingFrom, setMovingFrom] = useState<ShoppingList | null>(null)
  const [sharingList, setSharingList] = useState<ShoppingList | null>(null)

  const toast = (msg: string) => snackbar.show(msg)

  const afterDelete = async (deleted: ShoppingList, fallback: string | null) => {
    const current = settings.currentListId ?? lists[0]?.id ?? null
    if (current === deleted.id) {
      const other = fallback ?? lists.find((l) => l.id !== deleted.id)?.id ?? null
      if (other != null) await app.settings.setCurrentList(other)
    }
  }

  const rows = useMemo(() => flatRows(lists, (l) => l.id), [lists])

  return (
    <div style={{ position: 'absolute', inset: 0, background: colors.listBg, overflow: 'hidden' }}>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' }}>
        <TopBar title="Lists" color={Brand.Lists} onBack={() => nav.popBackStack()}
          actions={<IconButton icon="Add" label="New list" onClick={() => setCreating(true)} />} />
        <div ref={scroller} class="v-scroll" style={{ flex: 1, minHeight: 0 }}>
          <div style={{ paddingBottom: 'calc(24px + env(safe-area-inset-bottom))' }}>
            <HandleReorderList rows={rows} scroller={scroller}
              entry={(r, handle, dragging) => {
                const l = r.value
                const n = counts.find((c) => c.listId === l.id)?.n ?? 0
                const shared = isShared(l)
                // Only the owner can rename or delete a shared list (SYNC.md, "Sharing").
                const menu: RowMenuItem[] = []
                if (!shared) menu.push({ label: 'Rename', icon: 'Edit', onClick: () => setRenaming(l) })
                // Sharing with other people on your server: only for your own lists, when signed in.
                if (!shared && syncConfig != null) menu.push({ label: 'Share…', icon: 'Share', onClick: () => setSharingList(l) })
                menu.push({ label: 'Reorder', icon: 'Sort', onClick: () => toast('Hold and drag to rearrange') })
                if (!shared) {
                  menu.push({
                    label: 'Delete', icon: 'Delete',
                    onClick: () => { if (lists.length <= 1) toast('You need at least one list'); else setDeleting(l) },
                  })
                }
                return (
                  <ConfigRow name={displayName(l)} color={Brand.Lists}
                    subtitle={`${n} item${n === 1 ? '' : 's'}` + (shared ? ` · shared by ${l.ownerName}` : '')}
                    handle={handle} dragging={dragging} menu={menu} />
                )
              }}
              onDrop={(local, key) => {
                const idx = local.findIndex((x) => x.key === key)
                const at = (i: number) => { const x = local[i]; return x?.kind === 'entry' ? x.value.sortKey : null }
                const before = at(idx - 1)
                const after = at(idx + 1)
                if (idx >= 0 && (before == null || after == null || before < after)) void repo.reorderList(key, before, after)
              }} />
            {/* Combined lists: several lists shown together, chosen from the main screen's list menu. */}
            <SectionHeader title="Combined lists" />
            {combinedLists.map((c) => {
              const refs = decodeRefs(c.lists)
              const members = lists.filter((l) => refs.some((r) => sameRef(r, listRefOf(l))))
              return (
                <ConfigRow key={c.id} name={c.name} color={Brand.ListsDrawer}
                  subtitle={members.map(displayName).join(', ') || 'No lists'}
                  menu={[
                    { label: 'Edit', icon: 'Edit', onClick: () => setEditingCombined(c) },
                    { label: 'Delete', icon: 'Delete', onClick: () => setDeletingCombined(c) },
                  ]} />
              )
            })}
            <div class="rp" onClick={() => setCreatingCombined(true)} style={{
              height: '56px', display: 'flex', alignItems: 'center', padding: '0 16px 0 19px', background: colors.row, cursor: 'pointer',
            }}>
              <span style={text(16, 500, colors.text0, { flex: 1 })}>New combined list</span>
              <Icon name="Add" color={colors.text2} />
            </div>
          </div>
        </div>
      </div>
      {snackbar.host}

      {creating && (
        <TextInputDialog title="New list" confirmLabel="Create"
          validate={async (n) => (!n.trim() ? 'Give it a name' : (await repo.listNameTaken(n)) ? 'That name is already used' : null)}
          onDismiss={() => setCreating(false)}
          onConfirm={(name) => { setCreating(false); void repo.createList(name) }} />
      )}
      {renaming && (
        <TextInputDialog title="Rename list" initial={renaming.name} confirmLabel="Rename"
          validate={async (n) => (!n.trim() ? 'Give it a name' : (await repo.listNameTaken(n, renaming.id)) ? 'That name is already used' : null)}
          onDismiss={() => setRenaming(null)}
          onConfirm={(name) => { const l = renaming; setRenaming(null); void repo.renameList(l.id, name) }} />
      )}
      {creatingCombined && (
        <CombinedListDialog title="New combined list" lists={lists} confirmLabel="Create"
          nameTaken={(n) => repo.combinedNameTaken(n)} onDismiss={() => setCreatingCombined(false)}
          onConfirm={(name, refs) => { setCreatingCombined(false); void repo.createCombinedList(name, refs) }} />
      )}
      {editingCombined && (
        <CombinedListDialog title="Edit combined list" lists={lists} initialName={editingCombined.name}
          initial={decodeRefs(editingCombined.lists)} confirmLabel="Save"
          nameTaken={(n) => repo.combinedNameTaken(n, editingCombined.id)} onDismiss={() => setEditingCombined(null)}
          onConfirm={(name, refs) => { const c = editingCombined; setEditingCombined(null); void repo.updateCombinedList(c.id, name, refs) }} />
      )}
      {deletingCombined && (
        <ConfirmDialog title="Delete combined list?"
          text={`Delete ${deletingCombined.name}? Its lists and their items stay as they are.`}
          confirmLabel="Delete" destructive onDismiss={() => setDeletingCombined(null)}
          onConfirm={() => { const c = deletingCombined; setDeletingCombined(null); void repo.deleteCombinedList(c.id) }} />
      )}
      {sharingList && <ShareDialog app={app} list={sharingList} onDismiss={() => setSharingList(null)} />}
      {deleting && (
        <ConfirmDialog title="Delete list?"
          text={`Delete ${deleting.name}? You can move its items to another list first.`}
          confirmLabel="Delete" destructive neutralLabel="Move items"
          onNeutral={() => { const l = deleting; setDeleting(null); setMovingFrom(l) }}
          onDismiss={() => setDeleting(null)}
          onConfirm={() => {
            const l = deleting
            setDeleting(null)
            void (async () => { await repo.deleteList(l.id, null); await afterDelete(l, null) })()
          }} />
      )}
      {movingFrom && (
        <SingleChoiceDialog title="Move items to" options={lists.filter((l) => l.id !== movingFrom.id)} selected={null}
          label={(l) => displayName(l)} onDismiss={() => setMovingFrom(null)}
          onSelect={(target) => {
            const l = movingFrom
            setMovingFrom(null)
            void (async () => { await repo.deleteList(l.id, target.id); await afterDelete(l, target.id) })()
          }} />
      )}
    </div>
  )
}
