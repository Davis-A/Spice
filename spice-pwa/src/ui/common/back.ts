// The Android back button, for the web. Screens and dialogs that close on Back register here. While any are
// registered, one extra browser history entry is kept; the phone's back gesture pops it, which closes the
// topmost registered thing, and the entry is put back if more remain. Only ever one entry, so several dialogs
// closing at once can't leave the history and the stack out of step (browsers merge back-to-back history.back()s).
import { useEffect, useRef } from 'preact/hooks'

type Entry = { close: () => void }
const stack: Entry[] = []
/** Whether our extra history entry is there. */
let armed = false
/** We called history.back() ourselves (the stack emptied); the next popstate is ours, not the user's. */
let ignoreNext = false

function arm() {
  if (!armed) {
    history.pushState({ spice: true }, '')
    armed = true
  }
}

window.addEventListener('popstate', () => {
  armed = false
  if (ignoreNext) {
    ignoreNext = false
    if (stack.length) arm()
    return
  }
  const top = stack.pop()
  top?.close()
  if (stack.length) arm()
})

/** While `enabled`, Back calls `onBack` (and the entry is removed). */
export function useBackHandler(enabled: boolean, onBack: () => void) {
  const cb = useRef(onBack)
  cb.current = onBack
  useEffect(() => {
    if (!enabled) return
    const e: Entry = { close: () => cb.current() }
    stack.push(e)
    arm()
    return () => {
      const i = stack.indexOf(e)
      if (i < 0) return // already popped by Back
      stack.splice(i, 1)
      // Closed by the app, not by Back: once nothing is left, drop our history entry.
      if (!stack.length && armed && !ignoreNext) {
        ignoreNext = true
        history.back()
      }
    }
  }, [enabled])
}
