// SnackbarHostState + SnackbarHost for screens other than the main one: one snackbar at a time, a new one replaces
// the current, and it's drawn at the bottom of the screen above the navigation bar.
import type { JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Snackbar } from './components'

/** Compose's SnackbarDuration.Short. */
export const SHORT_MS = 4000

interface Shown {
  message: string
  action: string | null
  onAction: (() => void) | null
  n: number
}

export interface SnackbarHostState {
  /** Show `message` for `ms`, replacing whatever is showing. `action` adds a button. */
  show(message: string, ms?: number, action?: string | null, onAction?: (() => void) | null): void
  /** The snackbar to render (absolutely positioned; place it last in a `position: relative` screen). */
  host: JSX.Element | null
}

export function useSnackbarHost(): SnackbarHostState {
  const [shown, setShown] = useState<Shown | null>(null)
  const timer = useRef(0)
  const seq = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])
  const show = (message: string, ms = SHORT_MS, action: string | null = null, onAction: (() => void) | null = null) => {
    const n = ++seq.current
    clearTimeout(timer.current)
    setShown({ message, action, onAction, n })
    timer.current = window.setTimeout(() => setShown((s) => (s?.n === n ? null : s)), ms)
  }
  const host = shown && (
    <div key={shown.n} style={{ position: 'absolute', left: 0, right: 0, bottom: 'env(safe-area-inset-bottom)', zIndex: 30 }}>
      <Snackbar message={shown.message} action={shown.action}
        onAction={() => {
          clearTimeout(timer.current)
          setShown(null)
          shown.onAction?.()
        }} />
    </div>
  )
  return { show, host }
}

/** `showSpiceSnackbar` (AddHelpers.kt): 2s, with Undo when `onUndo` is given. */
export function showSpiceSnackbar(host: SnackbarHostState, message: string, onUndo: (() => void) | null = null) {
  host.show(message, 2000, onUndo ? 'Undo' : null, onUndo)
}
