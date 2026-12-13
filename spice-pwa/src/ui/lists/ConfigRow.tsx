// ConfigRow.kt: the 80dp configuration row used by Lists and Categories.
import { useRef, useState } from 'preact/hooks'
import type { IconName } from '../icons'
import { useSp, useTheme, withAlpha } from '../theme'
import { Icon, IconButton, LetterCircle, text } from '../common/components'
import { DropdownMenu } from '../common/dialogs'
import type { DragHandleProps } from '../common/HandleReorder'

export interface RowMenuItem {
  label: string
  icon: IconName
  onClick: () => void
}

/**
 * 80dp configuration row used by Lists and Categories: coloured letter circle (also the drag handle), 16sp name,
 * optional subtitle and a ⋮ popup.
 */
export function ConfigRow({ name, color, subtitle = null, menu, handle, dragging = false }: {
  name: string
  color: string
  subtitle?: string | null
  menu: RowMenuItem[]
  handle?: DragHandleProps
  dragging?: boolean
}) {
  const { colors } = useTheme()
  const sp = useSp()
  const [open, setOpen] = useState<DOMRect | null>(null)
  const more = useRef<HTMLDivElement>(null)
  return (
    <div style={{ background: colors.row, boxShadow: dragging ? '0 8px 16px rgba(0,0,0,0.3)' : undefined }}>
      <div style={{ height: '80px', display: 'flex', alignItems: 'center' }}>
        <div style={{ width: '16px', flex: 'none' }} />
        <div {...handle} style={{ ...handle?.style, flex: 'none' }}>
          <LetterCircle name={name} color={color} size={46} fontSize={28} />
        </div>
        <div style={{ width: '18px', flex: 'none' }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={text(sp(16), 400, colors.text0, { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>{name}</div>
          {subtitle != null && <div style={text(sp(12), 400, colors.text3)}>{subtitle}</div>}
        </div>
        {menu.length > 0 ? (
          <div ref={more}>
            <IconButton icon="MoreVert" label="Options" color={colors.text2}
              onClick={() => setOpen(more.current!.getBoundingClientRect())} />
          </div>
        ) : <div style={{ width: '48px', flex: 'none' }} />}
      </div>
      <div style={{ height: '1px', marginLeft: '80px', background: withAlpha(colors.divider, 0.6) }} />
      {open && (
        <DropdownMenu anchor={open} onDismiss={() => setOpen(null)}>
          {/* containerColor = row colour; the menu's own 8dp vertical padding is covered too. */}
          <div style={{ background: colors.row, margin: '-8px 0', padding: '8px 0' }}>
            {menu.map((m) => (
              <div style={{ paddingRight: '24px' }}>
                <div class="rp" onClick={() => { setOpen(null); m.onClick() }} style={{
                  height: '56px', display: 'flex', alignItems: 'center', padding: '0 12px', gap: '12px', cursor: 'pointer',
                  whiteSpace: 'nowrap', minWidth: '112px', boxSizing: 'border-box',
                }}>
                  <Icon name={m.icon} color={colors.text2} />
                  <span style={text(sp(15), 400, colors.text0, { paddingRight: '12px' })}>{m.label}</span>
                </div>
              </div>
            ))}
          </div>
        </DropdownMenu>
      )}
    </div>
  )
}
