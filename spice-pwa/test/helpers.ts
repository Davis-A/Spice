// Shared test helpers.
import { IDBFactory } from 'fake-indexeddb'
import { SpiceDatabase } from '../src/data/database'
import type { Query } from '../src/data/observable'

let n = 0

/** A fresh database in its own fake IndexedDB, like Room's in-memory builder. */
export function memoryDb(): Promise<SpiceDatabase> {
  return SpiceDatabase.open(`test-${++n}`, new IDBFactory())
}

/** Kotlin's `flow.first()`: the query's current value, freshly loaded. */
export async function first<T>(q: Query<T>): Promise<T> {
  await q.refresh()
  return q.get()
}
