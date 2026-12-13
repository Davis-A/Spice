// Port of Sharing.kt.
import type { ShoppingList } from '../data/entities'
import { Jmap, JmapException, obj, str, type JmapClient, type JsonObject } from './jmap'

/** Someone on the same server you can share lists with. `id` is their account id. */
export interface Person {
  readonly id: string
  readonly name: string
}

export type ShareLevel = 'NONE' | 'VIEW' | 'EDIT'
export const shareLevels: readonly ShareLevel[] = ['NONE', 'VIEW', 'EDIT']
export const ShareLevelLabels: Readonly<Record<ShareLevel, string>> = { NONE: 'Not shared', VIEW: 'Can view', EDIT: 'Can edit' }

/** Who one of your lists is shared with (by account id), and everyone it could be shared with. */
export interface ListSharing {
  readonly people: readonly Person[]
  readonly levels: ReadonlyMap<string, ShareLevel>
}

/**
 * Sharing your own lists with other people on your server (SYNC.md, "Sharing"). Works over the network directly
 * rather than through the outbox: sharing needs the server anyway, and the answer should be immediate.
 */
export class Sharing {
  constructor(private readonly client: JmapClient) {}

  /** Everyone else on the server, and how `list` is shared with each of them. */
  async load(list: ShoppingList): Promise<ListSharing> {
    const me = (await this.client.session(true)).primary
    const r = await this.client.call(
      [
        { name: 'Principal/get', args: { accountId: me }, id: 'p' },
        { name: 'ShoppingList/get', args: { accountId: me, ids: [serverId(list)], properties: ['shareWith'] }, id: 'l' },
      ],
      [...Jmap.USING, Jmap.PRINCIPALS],
    )
    const bad = r.find((x) => x.errorType != null)
    if (bad) throw new JmapException(`The server said ${bad.errorType}`)
    const people = (r[0].args.list as JsonObject[])
      .map((o): Person => ({ id: str(o, 'id')!, name: str(o, 'name') ?? '?' }))
      .filter((p) => p.id !== me)
    const found = r[1].args.list as JsonObject[]
    if (found.length === 0) throw new JmapException("This list hasn't reached the server yet. Try again in a moment.")
    const shareWith = obj(found[0], 'shareWith') ?? {}
    const levels = new Map<string, ShareLevel>(
      Object.entries(shareWith).map(([id, rights]) => [id, (rights as JsonObject | null)?.mayWrite === true ? 'EDIT' : 'VIEW']),
    )
    return { people, levels }
  }

  async set(list: ShoppingList, person: Person, level: ShareLevel): Promise<void> {
    const me = (await this.client.session()).primary
    const id = serverId(list)
    const patch = level === 'NONE' ? null : { mayRead: true, mayWrite: level === 'EDIT' }
    const [r] = await this.client.call([
      { name: 'ShoppingList/set', args: { accountId: me, update: { [id]: { [`shareWith/${person.id}`]: patch } } }, id: 's' },
    ])
    if (r.errorType != null) throw new JmapException(`The server said ${r.errorType}`)
    const notUpdated = obj(r.args, 'notUpdated')
    const problem = notUpdated ? obj(notUpdated, id) : null
    if (problem != null) {
      const desc = str(problem, 'description')
      throw new JmapException(desc != null && desc.trim() !== '' ? desc : str(problem, 'type') ?? 'not shared')
    }
  }
}

/** Your own lists keep their local id on the server. */
function serverId(list: ShoppingList): string {
  return list.remoteId ?? list.id
}
