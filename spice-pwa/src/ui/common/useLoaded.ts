import { useEffect, useState } from 'preact/hooks'
import type { Observable } from '../../data/observable'

/**
 * `collectAsState(initial = null)` for a freshly made query: null until the query has loaded, then its value.
 * A `Query` hands its placeholder to new subscribers straight away; that first synchronous call is skipped, so a
 * screen can tell "still loading" from "loaded and empty" (and not flash its empty state). Wrap the query in useMemo.
 */
export function useLoaded<T>(o: Observable<T>): T | null {
  const [v, setV] = useState<{ v: T } | null>(null)
  useEffect(() => {
    let sync = true
    const off = o.subscribe((x) => { if (!sync) setV({ v: x }) })
    sync = false
    return off
  }, [o])
  return v ? v.v : null
}
