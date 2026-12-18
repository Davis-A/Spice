// Port of Links.kt: web addresses in free text (item notes). `http://`, `https://` and bare `www.` ones. A full stop,
// comma or the like straight after an address is the sentence's, not the address's, as is a closing bracket with no
// opening one in it.

/** `start`/`end` (exclusive) in the text; `url` is what to open (a bare `www.` address gets `https://`). */
export interface Link {
  start: number
  end: number
  url: string
}

const PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi
const TRAILING = '.,;:!?\'"*'

const count = (s: string, c: string) => s.split(c).length - 1

export function findLinks(text: string): Link[] {
  const out: Link[] = []
  for (const m of text.matchAll(PATTERN)) {
    let s = m[0]
    for (;;) {
      const last = s.at(-1)
      if (last == null) break
      if (TRAILING.includes(last)) s = s.slice(0, -1)
      else if (last === ')' && count(s, '(') < count(s, ')')) s = s.slice(0, -1)
      else if (last === ']' && count(s, '[') < count(s, ']')) s = s.slice(0, -1)
      else break
    }
    const i = s.indexOf('://')
    const bare = (i >= 0 ? s.slice(i + 3) : s).replace(/^www\./i, '')
    if (!bare || bare.startsWith('/')) continue
    const url = /^www\./i.test(s) ? `https://${s}` : s
    out.push({ start: m.index, end: m.index + s.length, url })
  }
  return out
}

/** The site, for showing in place of the whole address: `woolworths.com.au`. */
export function linkHost(url: string): string {
  const i = url.indexOf('://')
  const rest = i >= 0 ? url.slice(i + 3) : url
  const authority = rest.split(/[/?#]/)[0]
  return authority.slice(authority.lastIndexOf('@') + 1).split(':')[0].toLowerCase().replace(/^www\./, '')
}

/** `text` with each address replaced by its site, for a one-line summary such as a list row. */
export function shortenLinks(text: string): string {
  let out = ''
  let at = 0
  for (const l of findLinks(text)) {
    out += text.slice(at, l.start) + linkHost(l.url)
    at = l.end
  }
  return out + text.slice(at)
}
