import { Seed } from '../../data/seed'

/** A category's colour by palette index (Brand.category in Theme.kt). */
export function categoryColor(index: number): string {
  const p = Seed.palette as readonly (number | string)[]
  const v = p[index] ?? p[0]
  if (typeof v === 'string') return v.startsWith('#') ? v : '#' + v
  // Kotlin stores ARGB ints (0xFFRRGGBB).
  return '#' + (v & 0xffffff).toString(16).padStart(6, '0')
}
