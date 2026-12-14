import { afterEach, describe, expect, it, vi } from 'vitest'
import { askToKeepStorage, storageKeep } from '../src/data/storageKeep'

describe('askToKeepStorage', () => {
  afterEach(() => { vi.unstubAllGlobals(); storageKeep.set('unknown') })

  const stub = (persisted: boolean, grant: boolean) => {
    const persist = vi.fn(async () => grant)
    vi.stubGlobal('navigator', { storage: { persisted: async () => persisted, persist } })
    return persist
  }

  it('asks when not yet kept, and records the answer', async () => {
    const persist = stub(false, true)
    await askToKeepStorage()
    expect(persist).toHaveBeenCalledOnce()
    expect(storageKeep.get()).toBe('kept')
  })

  it("doesn't ask again once kept", async () => {
    const persist = stub(true, true)
    await askToKeepStorage()
    expect(persist).not.toHaveBeenCalled()
    expect(storageKeep.get()).toBe('kept')
  })

  it('records a refusal, and stays unknown where the browser can\'t say', async () => {
    stub(false, false)
    await askToKeepStorage()
    expect(storageKeep.get()).toBe('best-effort')
    storageKeep.set('unknown')
    vi.stubGlobal('navigator', {})
    await askToKeepStorage()
    expect(storageKeep.get()).toBe('unknown')
  })
})
