// Sorting and grouping for sectioned lists, as in ui/common/Sections.kt.
import type { Category } from '../../data/entities'
import type { SortMethod } from '../../data/settings'

/** A row in a sectioned list: either a sticky header or an entry. */
export type Row<T> =
  | { kind: 'header'; key: string; title: string; categoryId: string | null }
  | { kind: 'entry'; key: string; value: T; categoryId: string }

export interface Sortable<T> {
  value: T
  key: string
  name: string
  category: Category
  sortKey: string
  time: number
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Category → category order, then manual order (new items are inserted at the top), then name. */
export function sectioned<T>(items: Sortable<T>[], sort: SortMethod, now = Date.now(), headers = true): Row<T>[] {
  const out: Row<T>[] = []
  const emit = (groups: [string | null, Sortable<T>[]][], catId: (t: string | null) => string | null) => {
    for (const [title, list] of groups) {
      if (!list.length) continue
      if (title != null && headers) out.push({ kind: 'header', key: 'h:' + title, title, categoryId: catId(title) })
      for (const it of list) out.push({ kind: 'entry', key: it.key, value: it.value, categoryId: it.category.id })
    }
  }
  switch (sort) {
    case 'CATEGORY': {
      const byCat = new Map<string, Sortable<T>[]>()
      for (const it of items) {
        const g = byCat.get(it.category.id)
        if (g) g.push(it)
        else byCat.set(it.category.id, [it])
      }
      const groups = [...byCat.values()]
        .sort((a, b) => cmp(a[0].category.sortKey, b[0].category.sortKey))
        .map(
          (g) =>
            [
              g[0].category.name,
              [...g].sort((a, b) => cmp(a.sortKey, b.sortKey) || cmp(a.name.toLowerCase(), b.name.toLowerCase())),
            ] as [string, Sortable<T>[]],
        )
      const ids = new Map(items.map((it) => [it.category.name, it.category.id]))
      emit(groups, (t) => (t == null ? null : ids.get(t) ?? null))
      break
    }
    case 'ALPHA': {
      const sorted = [...items].sort((a, b) => cmp(a.name.toLowerCase(), b.name.toLowerCase()))
      const groups = new Map<string, Sortable<T>[]>()
      for (const it of sorted) {
        const k = it.name ? it.name[0].toUpperCase() : '?'
        groups.set(k, [...(groups.get(k) ?? []), it])
      }
      emit([...groups.entries()], () => null)
      break
    }
    case 'NEWER':
    case 'OLDER': {
      const sorted = [...items].sort((a, b) => (sort === 'NEWER' ? b.time - a.time : a.time - b.time))
      const buckets = new Map<string, Sortable<T>[]>()
      for (const it of sorted) {
        const k = dateBucket(it.time, now)
        buckets.set(k, [...(buckets.get(k) ?? []), it])
      }
      emit([...buckets.entries()], () => null)
      break
    }
    case 'MANUAL':
      emit([[null, [...items].sort((a, b) => cmp(a.sortKey, b.sortKey))]], () => null)
  }
  return out
}

export function dateBucket(t: number, now: number): string {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  const today = d.getTime()
  const day = 86_400_000
  if (t >= today) return 'Today'
  if (t >= today - day) return 'Yesterday'
  if (t >= today - 7 * day) return 'This week'
  if (t >= today - 30 * day) return 'This month'
  return 'Earlier'
}

/** "5 minutes", "1 hour" …. */
export function relativeTime(t: number, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - t) / 1000))
  const [n, unit] =
    s >= 365 * 86400 ? [Math.floor(s / (365 * 86400)), 'year']
    : s >= 31 * 86400 ? [Math.floor(s / (31 * 86400)), 'month']
    : s >= 86400 ? [Math.floor(s / 86400), 'day']
    : s >= 3600 ? [Math.floor(s / 3600), 'hour']
    : s >= 60 ? [Math.floor(s / 60), 'minute']
    : [s, 'second']
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}
