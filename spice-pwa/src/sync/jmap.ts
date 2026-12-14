// Port of Jmap.kt: a minimal JMAP (RFC 8620) client for the Spice capabilities, over fetch.

import { APP_VERSION } from '../update'

export type JsonObject = Record<string, unknown>

export const Jmap = {
  CORE: 'urn:ietf:params:jmap:core',
  LISTS: 'urn:x-spice:jmap:lists',
  LIBRARY: 'urn:x-spice:jmap:library',
  /** RFC 9670: the server's directory of people, for sharing. Only sent when listing them. */
  PRINCIPALS: 'urn:ietf:params:jmap:principals',
  /** Session capability: invites can be made in the app (`POST /invite`); `mayInvitePeople` for admins. */
  INVITES: 'urn:x-spice:invites',
  USING: ['urn:ietf:params:jmap:core', 'urn:x-spice:jmap:lists', 'urn:x-spice:jmap:library'] as readonly string[],
}

export class JmapException extends Error {
  constructor(message: string, readonly unauthorized = false, readonly forbidden = false) {
    super(message)
    this.name = 'JmapException'
  }
}

export interface Account {
  readonly id: string
  readonly name: string
  readonly isPersonal: boolean
  readonly isReadOnly: boolean
}

export interface Session {
  readonly username: string
  readonly apiUrl: string
  readonly eventSourceUrl: string
  readonly primary: string
  readonly accounts: readonly Account[]
  /** The server lets this device make invites for your other devices. */
  readonly canInviteDevices: boolean
  /** You're an admin: you can make invites for new people too. */
  readonly canInvitePeople: boolean
}

/** An invite made in the app: its code and when it stops working (UTC, as the server sent it). */
export interface MadeInvite {
  readonly code: string
  readonly expiresAt: string
}

/** One method call; `id` is the call id. */
export interface Call {
  readonly name: string
  readonly args: JsonObject
  readonly id: string
}

/** One method response. Errors come back with name "error" and the error type in `errorType`. */
export class Reply {
  constructor(readonly name: string, readonly args: JsonObject, readonly id: string) {}
  get errorType(): string | null {
    return this.name === 'error' ? str(this.args, 'type') : null
  }
}

/** A running push connection (Kotlin's okhttp EventSource). */
export interface EventSourceHandle {
  cancel(): void
}

/** Idle time after which a push connection counts as dead. The server pings every 60 s. */
const PUSH_READ_TIMEOUT_MS = 150_000
const CALL_TIMEOUT_MS = 60_000

export class JmapClient {
  private readonly base: string
  private cached: Session | null = null

  constructor(baseUrl: string, private readonly token: string, private readonly http: typeof fetch = (...a) => fetch(...a)) {
    this.base = baseUrl.replace(/\/+$/, '')
  }

  async session(refresh = false): Promise<Session> {
    if (this.cached && !refresh) return this.cached
    const o = JSON.parse(await this.execute(`${this.base}/.well-known/jmap`, { method: 'GET' })) as JsonObject
    const accounts = Object.entries(obj(o, 'accounts') ?? {}).map(([id, a]): Account => {
      const ao = (a ?? {}) as JsonObject
      return { id, name: str(ao, 'name') ?? id, isPersonal: ao.isPersonal === true, isReadOnly: ao.isReadOnly === true }
    })
    const invites = obj(obj(o, 'capabilities') ?? {}, Jmap.INVITES)
    const primary = str(obj(o, 'primaryAccounts') ?? {}, Jmap.LISTS)
    if (primary == null) throw new JmapException('server has no Spice lists account')
    const s: Session = {
      canInviteDevices: invites != null,
      canInvitePeople: invites?.mayInvitePeople === true,
      username: str(o, 'username') ?? '',
      apiUrl: str(o, 'apiUrl') ?? `${this.base}/jmap`,
      eventSourceUrl: str(o, 'eventSourceUrl') ?? `${this.base}/eventsource?types={types}&closeafter={closeafter}&ping={ping}`,
      primary,
      accounts,
    }
    this.cached = s
    return s
  }

  async call(calls: readonly Call[], using: readonly string[] = Jmap.USING): Promise<Reply[]> {
    if (calls.length === 0) return []
    const s = await this.session()
    // Which app and build sent this, for the server's log (other JMAP servers ignore unknown properties).
    const req = { using, client: 'web', client_git_version: APP_VERSION, methodCalls: calls.map((c) => [c.name, c.args, c.id]) }
    const body = await this.execute(s.apiUrl, { method: 'POST', body: JSON.stringify(req), headers: { 'Content-Type': 'application/json' } })
    const responses = (JSON.parse(body) as JsonObject).methodResponses as [string, JsonObject, string][]
    return responses.map(([name, args, id]) => new Reply(name, args, id))
  }

  /** `POST /invite`: an invite for another of your devices, or (admins) for new people. */
  async makeInvite(people: boolean, signOutOthers: boolean): Promise<MadeInvite> {
    const req = { kind: people ? 'people' : 'device', signOutOthers }
    let body: string
    try {
      body = await this.execute(`${this.base}/invite`, {
        method: 'POST', body: JSON.stringify(req), headers: { 'Content-Type': 'application/json' },
      })
    } catch (e) {
      if (e instanceof JmapException && e.forbidden) throw new JmapException('only admins can invite new people')
      throw e
    }
    const o = JSON.parse(body) as JsonObject
    const code = str(o, 'code')
    if (code == null) throw new JmapException('the server sent no code')
    return { code, expiresAt: str(o, 'expiresAt') ?? '' }
  }

  /**
   * RFC 8620 §7.3 push. `onState` gets each StateChange's "changed" map. A browser EventSource can't send an
   * Authorization header, so this reads the event stream from fetch itself. `onClosed` is called when the
   * server ends the stream (null) or it fails (the error); not after `cancel()`.
   */
  async listen(onState: (changed: JsonObject) => void, onClosed: (error: unknown) => void): Promise<EventSourceHandle> {
    const url = (await this.session()).eventSourceUrl
      .replace('{types}', '*').replace('{closeafter}', 'no').replace('{ping}', '60')
    const abort = new AbortController()
    let cancelled = false
    let idle: ReturnType<typeof setTimeout> | undefined
    const resetIdle = () => {
      clearTimeout(idle)
      idle = setTimeout(() => abort.abort(new JmapException('push timed out')), PUSH_READ_TIMEOUT_MS)
    }
    const run = async () => {
      resetIdle()
      const resp = await this.http(url, {
        headers: { Authorization: `Bearer ${this.token}`, Accept: 'text/event-stream' },
        signal: abort.signal,
        cache: 'no-store',
      })
      if (!resp.ok || !resp.body) throw new JmapException(`push failed: ${resp.status}`, resp.status === 401)
      const parser = new SseParser((type, data) => {
        if (type !== 'state') return
        try {
          const changed = (JSON.parse(data) as JsonObject).changed
          if (changed && typeof changed === 'object') onState(changed as JsonObject)
        } catch { /* not JSON: ignore, like the Kotlin client */ }
      })
      const reader = resp.body.pipeThrough(new TextDecoderStream()).getReader()
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        resetIdle()
        parser.push(value)
      }
    }
    run().then(
      () => { clearTimeout(idle); if (!cancelled) onClosed(null) },
      (e) => { clearTimeout(idle); if (!cancelled) onClosed(e) },
    )
    return {
      cancel() {
        cancelled = true
        clearTimeout(idle)
        abort.abort()
      },
    }
  }

  private async execute(url: string, init: RequestInit): Promise<string> {
    const resp = await this.http(url, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${this.token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    })
    const text = await resp.text()
    if (resp.status === 401) {
      throw new JmapException(
        'this device has been signed out of the server. Disconnect, then sign in again with a new invite', true)
    }
    if (resp.status === 403) throw new JmapException('not allowed', false, true)
    if (!resp.ok) throw new JmapException(`server error ${resp.status}: ${text.slice(0, 200)}`)
    return text
  }
}

/** Incremental text/event-stream parser (the WHATWG EventSource rules, minus reconnection). */
export class SseParser {
  private buf = ''
  private event = ''
  private data: string[] = []
  private id: string | null = null

  constructor(private readonly onEvent: (type: string, data: string, id: string | null) => void) {}

  push(chunk: string) {
    this.buf += chunk
    for (;;) {
      const m = /\r\n|\r|\n/.exec(this.buf)
      // A lone trailing "\r" may be the first half of "\r\n": wait for more.
      if (!m || (m[0] === '\r' && m.index === this.buf.length - 1)) break
      const line = this.buf.slice(0, m.index)
      this.buf = this.buf.slice(m.index + m[0].length)
      this.line(line)
    }
  }

  private line(line: string) {
    if (line === '') {
      if (this.data.length > 0) this.onEvent(this.event || 'message', this.data.join('\n'), this.id)
      this.event = ''
      this.data = []
      return
    }
    if (line.startsWith(':')) return
    const i = line.indexOf(':')
    const field = i < 0 ? line : line.slice(0, i)
    let value = i < 0 ? '' : line.slice(i + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') this.event = value
    else if (field === 'data') this.data.push(value)
    else if (field === 'id') this.id = value
  }
}

// JSON helpers (Kotlin's JsonObject.str / obj / arr / strings).

/** A primitive's content as a string (numbers and booleans too); null for null, objects and arrays. */
export function str(o: JsonObject, k: string): string | null {
  const v = o[k]
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return null
}
export function obj(o: JsonObject, k: string): JsonObject | null {
  const v = o[k]
  return v != null && typeof v === 'object' && !Array.isArray(v) ? (v as JsonObject) : null
}
export function arr(o: JsonObject, k: string): unknown[] | null {
  const v = o[k]
  return Array.isArray(v) ? v : null
}
export function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string | number | boolean => x != null && typeof x !== 'object').map(String) : []
}
