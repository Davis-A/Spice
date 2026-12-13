// The web stand-in for Kotlin's Flow/StateFlow: a value that can change, and a way to hear when it does.
// Shared by the data layer (which produces them) and the UI (which subscribes through `useObservable`).

export interface Observable<T> {
  /** The latest value (may be computed on demand). */
  get(): T
  /** Calls `cb` straight away with the current value, then on every change. Returns an unsubscribe function. */
  subscribe(cb: (value: T) => void): () => void
}

/** A value you can set: the StateFlow equivalent. */
export class State<T> implements Observable<T> {
  private listeners = new Set<(v: T) => void>()
  constructor(private value: T) {}
  get(): T {
    return this.value
  }
  set(v: T) {
    if (Object.is(v, this.value)) return
    this.value = v
    for (const l of [...this.listeners]) l(v)
  }
  update(f: (v: T) => T) {
    this.set(f(this.value))
  }
  subscribe(cb: (v: T) => void): () => void {
    this.listeners.add(cb)
    cb(this.value)
    return () => this.listeners.delete(cb)
  }
}

/**
 * An observable whose value is recomputed (asynchronously, e.g. from IndexedDB) whenever any of `triggers` fires.
 * Until the first load finishes, `get()` returns `initial`. Loads never overlap and the last one wins.
 */
export class Query<T> implements Observable<T> {
  private state: State<T>
  private running = false
  private again = false
  private unsubs: (() => void)[] = []
  private subscribers = 0

  constructor(
    initial: T,
    private load: () => Promise<T>,
    private triggers: { subscribe(cb: () => void): () => void }[],
  ) {
    this.state = new State(initial)
  }

  get(): T {
    return this.state.get()
  }

  subscribe(cb: (v: T) => void): () => void {
    if (this.subscribers++ === 0) {
      // Each trigger calls back immediately on subscribe; one refresh covers them all.
      this.unsubs = this.triggers.map((t) => t.subscribe(() => this.refresh()))
    }
    const off = this.state.subscribe(cb)
    return () => {
      off()
      if (--this.subscribers === 0) {
        this.unsubs.forEach((u) => u())
        this.unsubs = []
      }
    }
  }

  /** Load now (coalescing with any load in flight). */
  async refresh(): Promise<void> {
    if (this.running) {
      this.again = true
      return
    }
    this.running = true
    try {
      do {
        this.again = false
        this.state.set(await this.load())
      } while (this.again)
    } finally {
      this.running = false
    }
  }
}

/** Derive one observable from another. */
export function map<A, B>(src: Observable<A>, f: (a: A) => B): Observable<B> {
  return {
    get: () => f(src.get()),
    subscribe: (cb) => src.subscribe((a) => cb(f(a))),
  }
}
