// "Categories" (ui/categories/CategoriesScreen.kt). Uncategorised has no ⋮ and can't be changed.
import { useMemo, useRef, useState } from 'preact/hooks'
import type { SpiceApp } from '../../app'
import type { Category } from '../../data/entities'
import { Seed } from '../../data/seed'
import type { Navigator } from '../nav'
import { Brand, useTheme } from '../theme'
import { Icon, IconButton, TopBar } from '../common/components'
import { AlertDialog, ConfirmDialog, SingleChoiceDialog, TextButton, TextInputDialog } from '../common/dialogs'
import { useObservable } from '../common/hooks'
import { HandleReorderList, flatRows } from '../common/HandleReorder'
import { useSnackbarHost } from '../common/SnackbarHost'
import { categoryColor } from '../common/palette'
import { ConfigRow, type RowMenuItem } from '../lists/ConfigRow'

export function CategoriesRoute({ nav, app }: { nav: Navigator; app: SpiceApp }) {
  const repo = app.repo
  const { colors } = useTheme()
  const categories = useObservable(useMemo(() => repo.observeCategories(), [repo]))
  const snackbar = useSnackbarHost()
  const scroller = useRef<HTMLDivElement>(null)

  /** Step 2 (colour) of adding: the name from step 1. */
  const [addName, setAddName] = useState<string | null>(null)
  const [addingStep1, setAddingStep1] = useState(false)
  const [renaming, setRenaming] = useState<Category | null>(null)
  const [recolor, setRecolor] = useState<Category | null>(null)
  const [deleting, setDeleting] = useState<Category | null>(null)
  const [movingFrom, setMovingFrom] = useState<Category | null>(null)

  const toast = (msg: string) => snackbar.show(msg)
  const rows = useMemo(() => flatRows(categories, (c) => c.id), [categories])

  return (
    <div style={{ position: 'absolute', inset: 0, background: colors.listBg, overflow: 'hidden' }}>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' }}>
        <TopBar title="Categories" color={Brand.Teal} onBack={() => nav.popBackStack()}
          actions={<IconButton icon="Add" label="Add category" onClick={() => setAddingStep1(true)} />} />
        <div ref={scroller} class="v-scroll" style={{ flex: 1, minHeight: 0 }}>
          <div style={{ paddingBottom: 'calc(24px + env(safe-area-inset-bottom))' }}>
            <HandleReorderList rows={rows} scroller={scroller}
              entry={(r, handle, dragging) => {
                const cat = r.value
                const locked = cat.id === Seed.UNCATEGORIZED_ID
                const menu: RowMenuItem[] = locked ? [] : [
                  { label: 'Rename', icon: 'Edit', onClick: () => setRenaming(cat) },
                  { label: 'Colour', icon: 'Palette', onClick: () => setRecolor(cat) },
                  { label: 'Reorder', icon: 'Sort', onClick: () => toast('Hold and drag to rearrange') },
                  { label: 'Delete', icon: 'Delete', onClick: () => setDeleting(cat) },
                ]
                return <ConfigRow name={cat.name} color={categoryColor(cat.colorIndex)} handle={handle} dragging={dragging} menu={menu} />
              }}
              onDrop={(local, key) => {
                const idx = local.findIndex((x) => x.key === key)
                const at = (i: number) => { const x = local[i]; return x?.kind === 'entry' ? x.value.sortKey : null }
                const before = at(idx - 1)
                const after = at(idx + 1)
                if (idx >= 0 && (before == null || after == null || before < after)) void repo.reorderCategory(key, before, after)
              }} />
          </div>
        </div>
      </div>
      {snackbar.host}

      {addingStep1 && (
        <TextInputDialog title="New category" confirmLabel="Next"
          validate={async (n) => (!n.trim() ? 'Give it a name' : (await repo.categoryNameTaken(n)) ? 'That name is already used' : null)}
          onDismiss={() => setAddingStep1(false)}
          onConfirm={(name) => { setAddingStep1(false); setAddName(name) }} />
      )}
      {addName != null && (
        <ColorPickerDialog initial={0} confirmLabel="Create" onDismiss={() => setAddName(null)}
          onConfirm={(idx) => { const name = addName; setAddName(null); void repo.addCategory(name, idx) }} />
      )}
      {renaming && (
        <TextInputDialog title="Rename category" initial={renaming.name} confirmLabel="Rename"
          validate={async (n) => (!n.trim() ? 'Give it a name' : (await repo.categoryNameTaken(n, renaming.id)) ? 'That name is already used' : null)}
          onDismiss={() => setRenaming(null)}
          onConfirm={(name) => { const c = renaming; setRenaming(null); void repo.renameCategory(c.id, name) }} />
      )}
      {recolor && (
        <ColorPickerDialog initial={recolor.colorIndex} confirmLabel="OK" onDismiss={() => setRecolor(null)}
          onConfirm={(idx) => { const c = recolor; setRecolor(null); void repo.recolorCategory(c.id, idx) }} />
      )}
      {deleting && (
        <ConfirmDialog title="Delete category?"
          text={`Delete ${deleting.name}? You can move its items to another category first, or leave them uncategorised.`}
          confirmLabel="Delete" destructive neutralLabel="Move items"
          onNeutral={() => { const c = deleting; setDeleting(null); setMovingFrom(c) }}
          onDismiss={() => setDeleting(null)}
          onConfirm={() => { const c = deleting; setDeleting(null); void repo.deleteCategory(c.id, null) }} />
      )}
      {movingFrom && (
        <SingleChoiceDialog title="Move items to"
          options={categories.filter((c) => c.id !== movingFrom.id).sort((a, b) => {
            const ua = a.id !== Seed.UNCATEGORIZED_ID ? 1 : 0, ub = b.id !== Seed.UNCATEGORIZED_ID ? 1 : 0
            if (ua !== ub) return ua - ub
            const na = a.name.toLowerCase(), nb = b.name.toLowerCase()
            return na < nb ? -1 : na > nb ? 1 : 0
          })}
          selected={null} label={(c) => c.name} onDismiss={() => setMovingFrom(null)}
          onSelect={(target) => { const c = movingFrom; setMovingFrom(null); void repo.deleteCategory(c.id, target.id) }} />
      )}
    </div>
  )
}

/** "Pick a colour": 4×5 grid of 45dp circles, white ✓ on the selected one. */
export function ColorPickerDialog({ initial, confirmLabel, onDismiss, onConfirm }: {
  initial: number
  confirmLabel: string
  onDismiss: () => void
  onConfirm: (index: number) => void
}) {
  const [selected, setSelected] = useState(initial)
  const indices = Seed.palette.map((_, i) => i)
  const chunks: number[][] = []
  for (let i = 0; i < indices.length; i += 4) chunks.push(indices.slice(i, i + 4))
  return (
    <AlertDialog onDismiss={onDismiss} title="Pick a colour"
      confirm={<TextButton onClick={() => onConfirm(selected)}>{confirmLabel}</TextButton>}
      dismiss={<TextButton onClick={onDismiss}>Cancel</TextButton>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', width: '100%' }}>
        {chunks.map((row) => (
          <div style={{ display: 'flex', justifyContent: 'space-evenly' }}>
            {row.map((i) => (
              <div class="rp" onClick={() => setSelected(i)} style={{
                width: '45px', height: '45px', borderRadius: '50%', background: categoryColor(i), flex: 'none', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                {i === selected && <Icon name="Check" color="#FFFFFF" />}
              </div>
            ))}
          </div>
        ))}
      </div>
    </AlertDialog>
  )
}
