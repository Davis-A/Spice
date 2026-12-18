// Item Edit (ui/edit/ItemEditScreen.kt): coloured header with the name and category, a 62dp letter icon straddling
// header/body, and Quantity / Notes / Barcodes sections. Every edit saves immediately. It opens over the list: the
// icon flies in from the tapped row, then the screen reveals circularly from the icon; closing reverses it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { SpiceApp } from '../../app'
import type { Barcode, BundleItem, Category, Item } from '../../data/entities'
import type { Observable } from '../../data/observable'
import { Units } from '../../data/entities'
import { Seed } from '../../data/seed'
import type { Navigator } from '../nav'
import { Brand, scaleValue, toolbar, useSp, useTheme } from '../theme'
import { Icon, IconButton, LetterCircle, text, useStatusBar, useStatusBarDim } from '../common/components'
import { DIALOG_DIM, DropdownMenu, DropdownMenuItem, Layer, SingleChoiceDialog, TextButton, TextInputDialog } from '../common/dialogs'
import { useObservable } from '../common/hooks'
import { useBackHandler } from '../common/back'
import { editOrigin } from '../common/editOrigin'
import { categoryColor } from '../common/palette'
import { findLinks } from '../common/links'
import { FastOutLinearIn, FastOutSlowIn, LinearOutSlowIn, tween } from '../common/anim'

interface EditFields {
  name: string
  notes: string
  amount: number | null
  unit: string
}

const same = (a: EditFields | null, b: EditFields | null) =>
  a === b || (!!a && !!b && a.name === b.name && a.notes === b.notes && a.amount === b.amount && a.unit === b.unit)

export function ItemEditRoute({ nav, app, isBundleItem, id }: { nav: Navigator; app: SpiceApp; isBundleItem: boolean; id: string }) {
  const repo = app.repo
  const { colors } = useTheme()
  const sp = useSp()
  const source = useMemo<Observable<Item | BundleItem | null>>(
    () => (isBundleItem ? repo.observeBundleItem(id) : repo.observeItem(id)), [id, isBundleItem])
  const live = useObservable(source)
  // An item on a list shared with you read-only: its name, quantity and notes are the owner's and stay as they
  // are. Its category and barcodes come from your own catalogue, so those can still change.
  const listsObs = useMemo(() => repo.observeLists(), [])
  const lists = useObservable(listsObs)
  const itemListId = !isBundleItem && live && 'listId' in live ? live.listId : null
  const readOnly = !isBundleItem && lists.find((l) => l.id === itemListId)?.canWrite === false
  const liveFields: EditFields | null = live && !live.deleted ? { name: live.name, notes: live.notes, amount: live.amount, unit: live.unit } : null
  // Sticky: after "Delete item" the row disappears, but the exit animation still needs its name and colour.
  const last = useRef<EditFields | null>(null)
  if (liveFields && !same(liveFields, last.current)) last.current = liveFields
  const f = last.current
  const categoriesObs = useMemo(() => repo.observeCategories(), [])
  const categories = useObservable(categoriesObs)
  const [categoryTick, setCategoryTick] = useState(0)

  const update = (transform: (e: EditFields) => EditFields) => {
    if (isBundleItem) {
      void repo.updateBundleItem(id, (b) => {
        const n = transform({ name: b.name, notes: b.notes, amount: b.amount, unit: b.unit })
        return { ...b, name: n.name, notes: n.notes, amount: n.amount, unit: n.unit }
      })
    } else {
      void repo.updateItem(id, (i) => {
        const n = transform({ name: i.name, notes: i.notes, amount: i.amount, unit: i.unit })
        return { ...i, name: n.name, notes: n.notes, amount: n.amount, unit: n.unit }
      })
    }
  }

  // Keep the last known category while re-resolving, so the header never flashes grey.
  const [category, setCategory] = useState<Category | null>(null)
  useEffect(() => {
    if (!f) return
    let alive = true
    void repo.categoryFor(f.name).then((c) => { if (alive) setCategory(c) })
    return () => { alive = false }
  }, [f?.name, categories, categoryTick])
  const [catalogId, setCatalogId] = useState<string | null>(null)
  useEffect(() => {
    if (!f) return
    let alive = true
    void repo.catalogFor(f.name).then((c) => { if (alive) setCatalogId(c?.id ?? null) })
    return () => { alive = false }
  }, [f?.name, categoryTick])
  const barcodesObs = useMemo(() => (catalogId ? repo.observeBarcodes(catalogId) : null), [catalogId])
  const barcodes = useObservableOrEmpty(barcodesObs)

  // ------------------------------------------------------------------ the enter/exit animation
  const origin = useMemo(() => editOrigin.take(), [])
  const [fly, setFly] = useState(origin ? 0 : 1)
  const [reveal, setReveal] = useState(0)
  const [closing, setClosing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLDivElement>(null)
  const [geom, setGeom] = useState<{ w: number; h: number; header: number; left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const r = root.current, hd = headerRef.current
    if (!r || !hd) return
    const measure = () => {
      const rr = r.getBoundingClientRect()
      setGeom({ w: rr.width, h: rr.height, header: hd.offsetHeight, left: rr.left, top: rr.top })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(r)
    ro.observe(hd)
    return () => ro.disconnect()
  }, [!!f && !!category])
  const started = useRef(false)
  useEffect(() => {
    if (!geom || started.current || closing) return
    started.current = true
    void (async () => {
      if (origin) await tween(0, 1, 250, FastOutLinearIn, setFly)
      await tween(0, 1, origin ? 175 : 320, FastOutSlowIn, setReveal)
    })()
  }, [geom])
  const closingRef = useRef(false)
  const close = () => {
    if (closingRef.current) return
    closingRef.current = true
    setClosing(true)
    void (async () => {
      await tween(reveal, 0, 175, FastOutSlowIn, setReveal)
      // Flies back to the row's current circle, or fades out if the row is now off screen.
      if (origin) await tween(1, 0, 250, LinearOutSlowIn, setFly)
      nav.popBackStack()
    })()
  }
  useBackHandler(true, close)

  const [showNumpad, setShowNumpad] = useState(false)
  const [showUnits, setShowUnits] = useState(false)
  const [showNotes, setShowNotes] = useState(false)
  const [showCategory, setShowCategory] = useState(false)
  const [menu, setMenu] = useState<DOMRect | null>(null)
  const moreRef = useRef<HTMLDivElement>(null)

  const catColor = categoryColor(category?.colorIndex ?? 0)
  const header = scaleValue(catColor, 0.86)
  const label = scaleValue(catColor, 0.86)
  const bar = toolbar(header, colors)
  useStatusBar(bar)

  if (!f || !category) return <div ref={root} style={{ position: 'absolute', inset: 0 }} />

  // Geometry for the reveal circle and the icon.
  const iconR = 31
  const cx = geom ? geom.w - (26 + 31) : 0
  const cy = geom?.header ?? 0
  const maxR = geom ? Math.hypot(Math.max(cx, geom.w - cx), Math.max(cy, geom.h - cy)) * 1.05 : 0
  const r = iconR + (maxR - iconR) * reveal
  const dim = origin ? fly : reveal

  let iconStyle: Record<string, string | number> | null = null
  if (geom) {
    const slot = 62
    const slotLeft = geom.w - (26 + 62)
    const slotTop = geom.header - slot / 2
    // Opening: from the tapped circle. Closing: to wherever the row is now (a deleted row: where it was).
    const target = !closing || deleting ? origin : editOrigin.live.get(id) ?? null
    const from = target ? { x: target.left - geom.left + target.width / 2, y: target.top - geom.top + target.height / 2, w: target.width } : null
    const fadeOut = closing && origin != null && from == null
    const t = fly
    const startScale = from ? from.w / slot : 1
    const dx = from ? (from.x - (slotLeft + slot / 2)) * (1 - t) : 0
    const dy = from ? (from.y - (slotTop + slot / 2)) * (1 - t) : 0
    const scale = startScale + (1 - startScale) * t
    iconStyle = {
      position: 'absolute', left: slotLeft + 'px', top: slotTop + 'px', zIndex: 3, cursor: 'pointer',
      transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: fadeOut ? t : 1,
      boxShadow: `0 ${3 * t}px ${6 * t}px rgba(0,0,0,${0.3 * t})`, borderRadius: '18.6px',
    }
  }

  return (
    <div ref={root} style={{ position: 'absolute', inset: 0 }}>
      <div style={{ position: 'absolute', inset: 0, background: `rgba(0,0,0,${0.5 * dim})` }} />
      <div style={{
        position: 'absolute', inset: 0, visibility: reveal > 0 ? 'visible' : 'hidden',
        clipPath: `circle(${r}px at ${cx}px ${cy}px)`, display: 'flex', flexDirection: 'column', background: colors.listBg,
      }}>
        {/* ------------------------------------------------------------ header */}
        <div ref={headerRef} style={{ background: bar, paddingTop: 'env(safe-area-inset-top)', flex: 'none' }}>
          <div style={{ height: '56px', display: 'flex', alignItems: 'center' }}>
            <IconButton icon="ArrowBack" label="Back" onClick={close} />
            <div style={{ flex: 1 }} />
            <div ref={moreRef} style={{ visibility: readOnly ? 'hidden' : undefined }}>
              <IconButton icon="MoreVert" label="More" onClick={() => setMenu(moreRef.current!.getBoundingClientRect())} />
            </div>
          </div>
          <div style={{ padding: '0 110px 34px 30px' }}>
            <div style={text(sp(14), 700, '#FFFFFF')}>Name</div>
            <div style={{ height: '6px' }} />
            <NameField name={f.name} readOnly={readOnly} onSave={(n) => { if (n.trim()) update((e) => ({ ...e, name: n.trim() })) }} />
            <div style={{ height: '14px' }} />
            <div class="rp" onClick={() => setShowCategory(true)}
              style={text(sp(17), 400, '#FFFFFF', { display: 'block', width: 'fit-content', borderRadius: '4px', padding: '4px 0', cursor: 'pointer' })}>
              {category.name}
            </div>
          </div>
        </div>
        {/* ------------------------------------------------------------ body */}
        <div class="v-scroll" style={{ flex: 1, minHeight: 0, padding: '22px 16px 0 30px' }}>
          <SectionLabel text="Quantity" color={label} />
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <Tappable onClick={() => { if (!readOnly) setShowNumpad(true) }}><span style={text(sp(19), 400, colors.text1)}>{Units.formatAmount(f.amount ?? 1)}</span></Tappable>
            <div style={{ width: '10px' }} />
            <Tappable onClick={() => { if (!readOnly) setShowUnits(true) }}><span style={text(sp(19), 400, colors.text1)}>{Units.word(f.unit)}</span></Tappable>
          </div>
          <div style={{ height: '18px' }} />
          <SectionLabel text="Notes" color={label} />
          <div class={readOnly ? undefined : 'rp'} onClick={() => { if (!readOnly) setShowNotes(true) }} style={{ borderRadius: '4px', padding: '8px 0', cursor: 'pointer', whiteSpace: 'pre-wrap' }}>
            {/* Web addresses in the notes open in the browser; a tap anywhere else edits the notes. */}
            <span style={f.notes ? text(sp(16), 400, colors.text1) : text(sp(19), 400, colors.text3)}>
              {f.notes ? <LinkedText text={f.notes} color={label} /> : readOnly ? 'None' : 'Add a note'}
            </span>
          </div>
          <div style={{ height: '18px' }} />
          <SectionLabel text="Barcodes" color={label} />
          <BarcodeList barcodes={barcodes} onUnlink={(b) => void repo.unlinkBarcode(b.id)} />
          <div style={{ marginLeft: '-12px' }}>
            <TextButton onClick={() => nav.navigate({ kind: 'scanner', mode: 'link', catalogName: f.name })}>
              <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                <Icon name="QrCodeScanner" size={18} color={label} />
                <span style={{ width: '8px' }} />
                <span style={text(sp(15), 500, label)}>Scan to add</span>
              </span>
            </TextButton>
          </div>
          <div style={{ height: 'calc(24px + env(safe-area-inset-bottom))' }} />
        </div>
      </div>
      {/* ------------------------------------------------------------ icon straddling header/body */}
      {iconStyle && (
        <div style={iconStyle} onClick={close}>
          {deleting ? (
            <div style={{ width: '62px', height: '62px', borderRadius: '18.6px', background: Brand.ItemEditDelete, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="Delete" size={30} color="#FFFFFF" />
            </div>
          ) : (
            <LetterCircle name={f.name} color={catColor} size={62} fontSize={40} />
          )}
        </div>
      )}

      {menu && (
        <DropdownMenu anchor={menu} onDismiss={() => setMenu(null)}>
          <DropdownMenuItem label="Delete item" onClick={() => {
            setMenu(null)
            // No confirmation: the icon turns into a red trash disc, then the exit animation runs.
            setDeleting(true)
            void (async () => {
              if (isBundleItem) await repo.deleteBundleItem(id)
              else await repo.deleteItem(id)
              await new Promise((res) => setTimeout(res, 200))
              close()
            })()
          }} />
        </DropdownMenu>
      )}
      {showNumpad && (
        <NumberPadDialog initial={f.amount} unitLabel={Units.word(f.unit)} onDismiss={() => setShowNumpad(false)}
          onOk={(v) => { setShowNumpad(false); update((e) => ({ ...e, amount: v })) }} />
      )}
      {showUnits && (
        <SingleChoiceDialog title="Unit" options={Units.choices(f.unit)} selected={Units.of(f.unit)} label={(u) => u.pickerLabel}
          onDismiss={() => setShowUnits(false)} onSelect={(u) => { setShowUnits(false); update((e) => ({ ...e, unit: u.code })) }} />
      )}
      {showNotes && (
        <TextInputDialog title="Notes" initial={f.notes} hint="Add a note" confirmLabel="OK" singleLine={false} validate={() => null}
          onDismiss={() => setShowNotes(false)} onConfirm={(n) => { setShowNotes(false); update((e) => ({ ...e, notes: n.trim() })) }} />
      )}
      {showCategory && (
        <SingleChoiceDialog title="Category"
          // A to Z so a category is easy to find, with Uncategorised pinned to the top.
          options={[...categories].sort((a, b) => Number(a.id !== Seed.UNCATEGORIZED_ID) - Number(b.id !== Seed.UNCATEGORIZED_ID) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()))}
          selected={categories.find((c) => c.id === category.id) ?? null} label={(c) => c.name}
          onDismiss={() => setShowCategory(false)}
          extraButton={<TextButton color={Brand.Teal} onClick={() => { setShowCategory(false); nav.navigate({ kind: 'categories', over: true }) }}>Edit categories</TextButton>}
          onSelect={(cat) => {
            setShowCategory(false)
            void repo.setCategoryForName(f.name, cat.id).then(() => setCategoryTick((t) => t + 1))
          }} />
      )}
    </div>
  )
}

function useObservableOrEmpty(o: { get(): Barcode[]; subscribe(cb: (v: Barcode[]) => void): () => void } | null): Barcode[] {
  const [v, setV] = useState<Barcode[]>([])
  useEffect(() => (o ? o.subscribe((x) => setV(x)) : (setV([]), undefined)), [o])
  return v
}

function Tappable({ onClick, children }: { onClick: () => void; children: preact.ComponentChildren }) {
  return <div class="rp" onClick={onClick} style={{ borderRadius: '4px', padding: '8px 2px', cursor: 'pointer' }}>{children}</div>
}

function SectionLabel({ text: t, color }: { text: string; color: string }) {
  const sp = useSp()
  return (
    <>
      <div style={text(sp(14), 700, color)}>{t}</div>
      <div style={{ height: '2px' }} />
    </>
  )
}

/** 25sp white name field with a 1dp underline; saves 600ms after typing stops. */
function NameField({ name, readOnly = false, onSave }: { name: string; readOnly?: boolean; onSave: (n: string) => void }) {
  const sp = useSp()
  const [value, setValue] = useState(name)
  useEffect(() => { if (name !== value.trim()) setValue(name) }, [name])
  useEffect(() => {
    if (value.trim() === name || !value.trim()) return
    const t = setTimeout(() => onSave(value), 600)
    return () => clearTimeout(t)
  }, [value])
  return (
    <div>
      <input value={value} readOnly={readOnly} autoCapitalize="words" spellcheck={false} onInput={(e) => setValue((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
        style={text(sp(25), 400, '#FFFFFF', { width: '100%', border: 'none', outline: 'none', background: 'transparent', padding: 0, caretColor: '#FFFFFF' })} />
      <div style={{ height: '4px' }} />
      <div style={{ height: '1px', background: '#FFFFFF' }} />
    </div>
  )
}

function BarcodeList({ barcodes, onUnlink }: { barcodes: Barcode[]; onUnlink: (b: Barcode) => void }) {
  const { colors } = useTheme()
  const sp = useSp()
  if (!barcodes.length) return <div style={text(sp(19), 400, colors.text3, { padding: '8px 0' })}>None</div>
  return (
    <>
      {barcodes.map((b) => (
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <span style={text(sp(19), 400, colors.text1, { flex: 1 })}>{b.code}</span>
          <IconButton icon="Close" label="Unlink barcode" color={colors.text3} size={20} onClick={() => onUnlink(b)} />
        </div>
      ))}
    </>
  )
}

/** Number pad: readout + unit label, 1–9 . 0 ⌫, Cancel / OK, up to 4 decimals. */
function NumberPadDialog({ initial, unitLabel, onDismiss, onOk }: { initial: number | null; unitLabel: string; onDismiss: () => void; onOk: (v: number | null) => void }) {
  const { colors } = useTheme()
  const [entry, setEntry] = useState('')
  useBackHandler(true, onDismiss)
  useStatusBarDim(DIALOG_DIM)
  const press = (k: string) => setEntry((e) => {
    if (k === '⌫') return e.slice(0, -1)
    if (k === '.') return e.includes('.') ? e : e ? e + '.' : '0.'
    const dot = e.indexOf('.')
    if (dot >= 0 && e.length - dot > 4) return e
    if (e === '0') return k
    return e.length >= 9 ? e : e + k
  })
  const keys = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['.', '0', '⌫']]
  return (
    <Layer>
      <div onClick={onDismiss} style={{ position: 'fixed', inset: 0, background: `rgba(0,0,0,${DIALOG_DIM})`, zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div class="dialog-in" onClick={(e) => e.stopPropagation()} style={{ width: '320px', background: colors.row, borderRadius: '16px', overflow: 'hidden', boxShadow: '0 6px 20px rgba(0,0,0,0.25)' }}>
          <div style={{ display: 'flex', alignItems: 'center', padding: '18px 12px 10px 24px' }}>
            <div style={{ flex: 1 }}>
              <div style={text(14, 700, colors.text1)}>{unitLabel.toUpperCase()}</div>
              <div style={text(30, 400, entry ? colors.text0 : colors.text3)}>{entry || (initial != null ? Units.formatAmount(initial) : '—')}</div>
            </div>
            <IconButton icon="Backspace" label="Delete" color={colors.text2} onClick={() => press('⌫')} />
          </div>
          <div style={{ height: '1px', background: colors.divider }} />
          {keys.map((row) => (
            <div style={{ display: 'flex' }}>
              {row.map((k) => (
                <div class="rp" onClick={() => press(k)} style={{ flex: 1, height: '64px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', userSelect: 'none' }}>
                  {k === '⌫' ? <Icon name="Backspace" color={colors.text2} /> : <span style={text(34, 400, colors.text0)}>{k}</span>}
                </div>
              ))}
            </div>
          ))}
          <div style={{ height: '1px', background: colors.divider }} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '8px' }}>
            <TextButton onClick={onDismiss}>Cancel</TextButton>
            <TextButton onClick={() => {
              const v = parseFloat(entry.replace(/\.$/, ''))
              if (!entry) onDismiss()
              else onOk(Number.isFinite(v) && v > 0 ? v : null)
            }}>OK</TextButton>
          </div>
        </div>
      </div>
    </Layer>
  )
}

/** `text` with its web addresses as underlined links that open in a new browser tab, without editing the notes. */
function LinkedText({ text: t, color }: { text: string; color: string }) {
  const parts: (string | preact.JSX.Element)[] = []
  let at = 0
  for (const l of findLinks(t)) {
    parts.push(t.slice(at, l.start))
    parts.push(
      <a key={l.start} href={l.url} target="_blank" rel="noopener noreferrer" style={{ color, textDecoration: 'underline', overflowWrap: 'anywhere' }}
        onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>{t.slice(l.start, l.end)}</a>,
    )
    at = l.end
  }
  parts.push(t.slice(at))
  return <>{parts}</>
}
