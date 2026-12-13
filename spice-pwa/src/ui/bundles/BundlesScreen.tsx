// Bundle list (ui/bundles/BundlesScreen.kt).
import { useMemo, useRef, useState } from 'preact/hooks'
import type { SpiceApp } from '../../app'
import type { Bundle } from '../../data/entities'
import type { Navigator } from '../nav'
import { Brand, useSp, useTheme } from '../theme'
import { EmptyState, IconButton, LetterCircle, TopBar, text } from '../common/components'
import { ConfirmDialog, DropdownMenu, DropdownMenuItem, TextInputDialog } from '../common/dialogs'
import { HandleReorderList, flatRows, type DragHandleProps } from '../common/HandleReorder'
import { showSpiceSnackbar, useSnackbarHost } from '../common/SnackbarHost'
import { useLoaded } from '../common/useLoaded'

const noDigits = (s: string) => s.replace(/\p{Nd}/gu, '')

export function BundlesRoute({ nav, app }: { nav: Navigator; app: SpiceApp }) {
  const repo = app.repo
  const { colors } = useTheme()
  const bundles = useLoaded(useMemo(() => repo.observeBundles(), [repo]))
  const snackbar = useSnackbarHost()
  const scroller = useRef<HTMLDivElement>(null)

  const [create, setCreate] = useState(false)
  const [rename, setRename] = useState<Bundle | null>(null)
  const [del, setDel] = useState<Bundle | null>(null)

  const rows = useMemo(() => flatRows(bundles ?? [], (b) => b.id), [bundles])

  return (
    <div style={{ position: 'absolute', inset: 0, background: colors.listBg, overflow: 'hidden' }}>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' }}>
        <TopBar title="Bundles" color={Brand.Bundles} onBack={() => nav.popBackStack()}
          actions={<IconButton icon="Add" label="New bundle" onClick={() => setCreate(true)} />} />
        {bundles?.length === 0 ? (
          <div style={{ flex: 1, minHeight: 0 }}>
            <EmptyState color={Brand.BundleEmpty} icon="Inventory2" title="No bundles yet"
              body="A bundle is a set of items you buy together, such as a recipe or weekly basics. Add them all to a list at once." />
          </div>
        ) : (
          <div ref={scroller} class="v-scroll" style={{ flex: 1, minHeight: 0 }}>
            <div style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
              <HandleReorderList rows={rows} scroller={scroller}
                onDragStart={() => navigator.vibrate?.(15)}
                entry={(r, handle, dragging) => {
                  const b = r.value
                  return (
                    <BundleRow b={b} handle={handle} dragging={dragging}
                      onClick={() => nav.navigate({ kind: 'bundle', id: b.id })}
                      onCreateList={async () => {
                        const name = await repo.createListFromBundle(b.id)
                        showSpiceSnackbar(snackbar, `List "${name}" created`)
                      }}
                      onRename={() => setRename(b)}
                      onDelete={() => setDel(b)} />
                  )
                }}
                onDrop={(local, key) => {
                  const idx = local.findIndex((x) => x.key === key)
                  const at = (i: number) => { const x = local[i]; return x?.kind === 'entry' ? x.value.sortKey : null }
                  const before = at(idx - 1)
                  const after = at(idx + 1)
                  if (before == null || after == null || before < after) void repo.reorderBundle(key, before, after)
                }} />
            </div>
          </div>
        )}
      </div>
      {snackbar.host}

      {create && (
        <TextInputDialog title="New bundle" confirmLabel="Create" filter={noDigits}
          validate={async (n) => (!n.trim() ? 'Give it a name' : (await repo.bundleNameTaken(n)) ? 'That name is already used' : null)}
          onDismiss={() => setCreate(false)}
          onConfirm={(name) => { setCreate(false); void repo.createBundle(name) }} />
      )}
      {rename && (
        <TextInputDialog title="Rename bundle" initial={rename.name} confirmLabel="Rename" filter={noDigits}
          validate={async (n) => (!n.trim() ? 'Give it a name' : (await repo.bundleNameTaken(n, rename.id)) ? 'That name is already used' : null)}
          onDismiss={() => setRename(null)}
          onConfirm={(name) => { const b = rename; setRename(null); void repo.renameBundle(b.id, name) }} />
      )}
      {del && (
        <ConfirmDialog title="Delete this bundle?" text={del.name} confirmLabel="Delete" destructive
          onDismiss={() => setDel(null)}
          onConfirm={() => { const b = del; setDel(null); void repo.deleteBundle(b.id) }} />
      )}
    </div>
  )
}

function BundleRow({ b, handle, dragging, onClick, onCreateList, onRename, onDelete }: {
  b: Bundle
  handle: DragHandleProps
  dragging: boolean
  onClick: () => void
  onCreateList: () => void
  onRename: () => void
  onDelete: () => void
}) {
  const { colors } = useTheme()
  const sp = useSp()
  const [menu, setMenu] = useState<DOMRect | null>(null)
  const more = useRef<HTMLDivElement>(null)
  return (
    <div style={{ background: colors.row, boxShadow: dragging ? '0 8px 16px rgba(0,0,0,0.3)' : undefined }}>
      <div class="rp" onClick={onClick} style={{ height: '80px', display: 'flex', alignItems: 'center', cursor: 'pointer', userSelect: 'none' }}>
        <div style={{ width: '16px', flex: 'none' }} />
        <div {...handle} style={{ ...handle.style, flex: 'none' }}>
          <LetterCircle name={b.name} color={Brand.Bundles} />
        </div>
        <div style={{ width: '16px', flex: 'none' }} />
        <div style={text(sp(16), 400, colors.text0, { flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>
          {b.name}
        </div>
        <div ref={more} onClick={(e) => e.stopPropagation()}>
          <IconButton icon="MoreVert" label="More" color={colors.text1} onClick={() => setMenu(more.current!.getBoundingClientRect())} />
        </div>
        <div style={{ width: '4px', flex: 'none' }} />
      </div>
      <div style={{ height: '1px', marginLeft: '70px', background: colors.divider }} />
      {menu && (
        <DropdownMenu anchor={menu} onDismiss={() => setMenu(null)}>
          <DropdownMenuItem label="Make a list from it" onClick={() => { setMenu(null); onCreateList() }} />
          <DropdownMenuItem label="Rename" onClick={() => { setMenu(null); onRename() }} />
          <DropdownMenuItem label="Delete" onClick={() => { setMenu(null); onDelete() }} />
        </DropdownMenu>
      )}
    </div>
  )
}
