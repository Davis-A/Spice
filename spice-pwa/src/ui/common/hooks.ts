import { useEffect, useState } from 'preact/hooks'
import type { Observable } from '../../data/observable'

/** Subscribe a component to an Observable (collectAsState). */
export function useObservable<T>(o: Observable<T>): T {
  const [v, setV] = useState(() => o.get())
  useEffect(() => o.subscribe((x) => setV(() => x)), [o])
  return v
}

/** Re-render every `ms` (for "5 minutes ago" text). */
export function useNow(ms: number): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}
