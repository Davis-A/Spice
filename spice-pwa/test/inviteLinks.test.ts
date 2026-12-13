import { describe, expect, it } from 'vitest'
import { Invite } from '../src/sync/invite'

describe('invite links in every form', () => {
  it('reads the shared server link', () => {
    const i = Invite.parse('Join me: https://spice.example.net/join?code=ABCD-EFGH&group=1.')!
    expect([i.server, i.code, i.group]).toEqual(['https://spice.example.net', 'ABCD-EFGH', true])
    const p = Invite.parse('https://example.net/spice/join?code=X1')!
    expect(p.server).toBe('https://example.net/spice')
  })
  it('reads the app link and the web app link', () => {
    expect(Invite.parse('spice://join?server=https%3A%2F%2Fs.example&code=AB')!.server).toBe('https://s.example')
    const w = Invite.parse('https://me.github.io/Spice/?server=https%3A%2F%2Fs.example&code=AB&group=1')!
    expect([w.server, w.code, w.group]).toEqual(['https://s.example', 'AB', true])
  })
  it('ignores other links', () => {
    expect(Invite.parse('https://example.net/other?code=1')).toBeNull()
    expect(Invite.parse('no link here')).toBeNull()
  })
})
