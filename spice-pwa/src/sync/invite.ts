// Port of Invite.kt.
import { str, type JsonObject } from './jmap'

/**
 * An invite (SYNC.md, "Signing in"), from any of its link forms:
 * * `https://<server>/join?code=…[&group=1]`: the shared link; the server is everything before `/join`;
 * * `spice://join?server=…&code=…[&group=1]`: the Android app's link;
 * * `<web app>?server=…&code=…[&group=1]`: this web app's link.
 */
export class Invite {
  constructor(readonly server: string, readonly code: string, readonly group = false) {}

  get host(): string {
    try {
      return new URL(this.server).hostname || this.server
    } catch {
      return this.server
    }
  }

  private static readonly APP_LINK = /spice:\/\/join\?\S+/
  private static readonly WEB_LINK = /https?:\/\/\S+/g

  /** Finds an invite link anywhere in `text` (a whole texted message is fine). */
  static parse(text: string): Invite | null {
    const app = Invite.APP_LINK.exec(text)?.[0]
    if (app) {
      const inv = Invite.fromParams(app)
      if (inv) return inv
    }
    for (const m of text.matchAll(Invite.WEB_LINK)) {
      const link = m[0].replace(/[.,)!?]+$/, '')
      // The web app's form carries the server; the shared form is <server>/join?code=….
      const inv = Invite.fromParams(link)
      if (inv) return inv
      let u: URL
      try {
        u = new URL(link)
      } catch {
        continue
      }
      const code = u.searchParams.get('code')?.trim()
      if (!code || !u.pathname.endsWith('/join')) continue
      const server = (u.origin + u.pathname.slice(0, -'/join'.length)).replace(/\/+$/, '')
      return new Invite(server, code, u.searchParams.get('group') === '1')
    }
    return null
  }

  private static fromParams(link: string): Invite | null {
    let q: URLSearchParams
    try {
      q = new URL(link).searchParams
    } catch {
      return null
    }
    const server = q.get('server')?.trim().replace(/\/+$/, '')
    const code = q.get('code')?.trim()
    if (!server || !code) return null
    return new Invite(server, code, q.get('group') === '1')
  }

  /**
   * An invite from a URL the app was opened with. Accepts `spice://join?…`, or this web app's own address with the
   * invite in its query (`…?server=…&code=…`), since a browser can't be the handler for a custom scheme.
   */
  static fromUri(uri: string | URL | null | undefined): Invite | null {
    if (uri == null) return null
    let u: URL
    try {
      u = new URL(String(uri))
    } catch {
      return null
    }
    if (u.protocol === 'spice:' && u.host === 'join') return Invite.parse(u.toString())
    const server = u.searchParams.get('server'), code = u.searchParams.get('code')
    if (server && code) return Invite.parse(`spice://join${u.search}`)
    return null
  }

  /**
   * The link to share: `<server>/join?code=…[&group=1]`, which opens the server's invite page (offering the app and
   * the web app) and which both apps read when scanned.
   */
  toShareLink(): string {
    return `${this.server.replace(/\/+$/, '')}/join?code=${encodeURIComponent(this.code)}${this.group ? '&group=1' : ''}`
  }

  /** The Android app's `spice://join` link for this invite. */
  toLink(): string {
    return `spice://join?server=${encodeURIComponent(this.server)}&code=${encodeURIComponent(this.code)}${this.group ? '&group=1' : ''}`
  }
}

export type JoinResult =
  | { readonly kind: 'Joined'; readonly token: string; readonly username: string; readonly name: string }
  | { readonly kind: 'NameRequired' }
  | { readonly kind: 'Failed'; readonly message: string }

/** `POST {server}/join`: swap an invite code for this device's own token. */
export async function redeemInvite(invite: Invite, device: string, name: string | null): Promise<JoinResult> {
  const body: JsonObject = { code: invite.code, device }
  if (name != null && name.trim() !== '') body.name = name.trim()
  let resp: Response
  let text: string
  try {
    resp = await fetch(`${invite.server.replace(/\/+$/, '')}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    })
    text = await resp.text()
  } catch (e) {
    return { kind: 'Failed', message: `Couldn't reach ${invite.host}: ${e instanceof Error ? e.message : String(e)}` }
  }
  let json: JsonObject = {}
  try {
    const v = JSON.parse(text)
    if (v && typeof v === 'object' && !Array.isArray(v)) json = v as JsonObject
  } catch { /* not JSON */ }
  const token = str(json, 'token')
  if (resp.ok && token != null) return { kind: 'Joined', token, username: str(json, 'username') ?? '', name: str(json, 'name') ?? '' }
  if (str(json, 'type') === 'nameRequired') return { kind: 'NameRequired' }
  if (str(json, 'type') === 'invalidInvite') return { kind: 'Failed', message: 'This invite has expired or been used up. Ask for a new one.' }
  return { kind: 'Failed', message: `The server said ${resp.status}` }
}
