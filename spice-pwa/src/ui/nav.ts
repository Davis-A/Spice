// Navigation: a back stack of routes over the main screen, like NavController in the Android app.
import { State } from '../data/observable'

export type Route =
  | { kind: 'main' }
  | { kind: 'editItem'; id: string; bundleItem: boolean }
  | { kind: 'bundles' }
  | { kind: 'bundle'; id: string }
  | { kind: 'lists' }
  | { kind: 'settings' }
  /** `over`: opened from Item Edit, so it sits above it and Back returns to the item. */
  | { kind: 'categories'; over?: boolean }
  /** mode "add" returns the code to the main screen; "link" links it to a catalogue item; "invite" reads an invite. */
  | { kind: 'scanner'; mode: 'add' | 'link' | 'invite'; catalogName?: string }

export class Navigator {
  readonly stack = new State<Route[]>([{ kind: 'main' }])

  navigate(r: Route) {
    this.stack.update((s) => [...s, r])
  }

  popBackStack() {
    this.stack.update((s) => (s.length > 1 ? s.slice(0, -1) : s))
  }

  /** Pop everything above the first route of `kind` (or do nothing if it isn't on the stack). */
  popTo(kind: Route['kind']) {
    this.stack.update((s) => {
      const i = s.findIndex((r) => r.kind === kind)
      return i >= 0 ? s.slice(0, i + 1) : s
    })
  }

  get current(): Route {
    const s = this.stack.get()
    return s[s.length - 1]
  }
}
