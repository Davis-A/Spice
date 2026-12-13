// Unit tests for the sync pieces that don't need a server: the event-stream parser, invites, settings.
import { describe, expect, it } from 'vitest'
import { memoryStorage, SettingsStore } from '../src/data/settings'
import { Invite } from '../src/sync/invite'
import { itemState, wire } from '../src/sync/adapters'
import { SseParser } from '../src/sync/jmap'
import { deviceName } from '../src/sync/syncManager'

describe('SseParser', () => {
  it('parses events split across chunks and line endings', () => {
    const got: [string, string][] = []
    const p = new SseParser((type, data) => got.push([type, data]))
    p.push(': ping\n\nevent: state\r')
    p.push('\ndata: {"changed":')
    p.push('{"a":{"ListItem":"5"}}}\n\nevent: ping\ndata:{}\r\rdata: one\ndata: two\n\n')
    expect(got).toEqual([
      ['state', '{"changed":{"a":{"ListItem":"5"}}}'],
      ['ping', '{}'],
      ['message', 'one\ntwo'],
    ])
  })
})

describe('Invite', () => {
  it('finds a link anywhere in a message', () => {
    const i = Invite.parse('Join me: spice://join?server=https%3A%2F%2Fspice.example.net%2F&code=ab12-cd34&group=1 cheers')!
    expect([i.server, i.code, i.group, i.host]).toEqual(['https://spice.example.net', 'ab12-cd34', true, 'spice.example.net'])
  })

  it('needs a server and a code', () => {
    expect(Invite.parse('spice://join?server=x')).toBeNull()
    expect(Invite.parse('no link here')).toBeNull()
  })

  it('round-trips through its link and the web app address', () => {
    const i = new Invite('http://127.0.0.1:8799', 'xyz', false)
    expect(i.toLink()).toBe('spice://join?server=http%3A%2F%2F127.0.0.1%3A8799&code=xyz')
    expect(Invite.parse(i.toLink())).toEqual(i)
    expect(Invite.fromUri(i.toLink())).toEqual(i)
    expect(Invite.fromUri('https://app.example/spice/?server=http%3A%2F%2F127.0.0.1%3A8799&code=xyz')).toEqual(i)
    expect(Invite.fromUri('https://app.example/spice/')).toBeNull()
    expect(Invite.fromUri(null)).toBeNull()
  })
})

describe('wire states', () => {
  it('maps like Kotlin, defaulting to BUY', () => {
    expect(wire('CART')).toBe('cart')
    expect(itemState('next')).toBe('NEXT')
    expect(itemState('bogus')).toBe('BUY')
    expect(itemState(null)).toBe('BUY')
  })
})

describe('SettingsStore', () => {
  it('has the Kotlin defaults and persists changes', async () => {
    const storage = memoryStorage()
    const s = new SettingsStore(storage)
    expect(s.settings.get()).toMatchObject({ theme: 'SYSTEM', sort: 'CATEGORY', inactiveMinutes: 60, mergeExisting: true, currentListId: null })
    const seen: string[] = []
    s.settings.subscribe((v) => seen.push(v.sort))
    await s.setSort('ALPHA')
    await s.setSort('ALPHA')
    await s.setCurrentList('abc')
    expect(seen).toEqual(['CATEGORY', 'ALPHA', 'ALPHA'])
    await s.setSyncConfig({ url: 'https://x', token: 't' })
    const again = new SettingsStore(storage)
    expect(again.settings.get()).toMatchObject({ sort: 'ALPHA', currentListId: 'abc' })
    expect(again.syncConfig.get()).toEqual({ url: 'https://x', token: 't' })
    expect(await again.deviceId()).toBe(await s.deviceId())
    await again.setSyncConfig(null)
    expect(new SettingsStore(storage).syncConfig.get()).toBeNull()
  })

  it('ignores bad stored values', () => {
    const storage = memoryStorage()
    storage.setItem('spice.theme', '"PURPLE"')
    storage.setItem('spice.autoBundleSize', 'not json')
    expect(new SettingsStore(storage).settings.get()).toMatchObject({ theme: 'SYSTEM', autoBundleSize: 10 })
  })
})

describe('deviceName', () => {
  it('names something', () => expect(deviceName().length).toBeGreaterThan(0))
})
