// Port of FractionalIndex.kt.

/**
 * Fractional indexing (after rocicorp/fractional-indexing): string sort keys such that a key can always be
 * generated between any two others, so reordering rewrites only the moved row.
 * Keys compare with plain string ordering (ASCII), which matches base-62 digit order "0-9A-Za-z".
 */
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const INTEGER_ZERO = 'a0'
const SMALLEST_INTEGER = 'A' + '0'.repeat(26)

const code = (c: string) => c.charCodeAt(0)
const chr = (n: number) => String.fromCharCode(n)

function between(a: string | null, b: string | null): string {
  if (a != null && b != null && !(a < b)) throw new Error(`${a} >= ${b}`)
  if (a == null && b == null) return INTEGER_ZERO
  if (a == null) {
    const ib = integerPart(b!)
    const fb = b!.substring(ib.length)
    if (ib === SMALLEST_INTEGER) return ib + midpoint('', fb)
    if (ib < b!) return ib
    const d = decrementInteger(ib)
    if (d == null) throw new Error('cannot decrement any more')
    return d
  }
  if (b == null) {
    const ia = integerPart(a)
    const fa = a.substring(ia.length)
    const i = incrementInteger(ia)
    return i ?? ia + midpoint(fa, null)
  }
  const ia = integerPart(a)
  const fa = a.substring(ia.length)
  const ib = integerPart(b)
  const fb = b.substring(ib.length)
  if (ia === ib) return ia + midpoint(fa, fb)
  const i = incrementInteger(ia)
  if (i == null) throw new Error('cannot increment any more')
  return i < b ? i : ia + midpoint(fa, null)
}

/** Keys for n items in order, starting after `after`. */
function sequence(n: number, after: string | null = null): string[] {
  const out: string[] = []
  let prev = after
  for (let i = 0; i < n; i++) {
    prev = between(prev, null)
    out.push(prev)
  }
  return out
}

function midpoint(a: string, b: string | null): string {
  if (b != null) {
    let n = 0
    while ((a[n] ?? '0') === b[n]) n++
    if (n > 0) return b.substring(0, n) + midpoint(a.substring(n), b.substring(n))
  }
  const digitA = a.length > 0 ? DIGITS.indexOf(a[0]) : 0
  const digitB = b != null ? DIGITS.indexOf(b[0]) : DIGITS.length
  if (digitB - digitA > 1) {
    return DIGITS[Math.round(0.5 * (digitA + digitB))]
  } else if (b != null && b.length > 1) {
    return b.substring(0, 1)
  } else {
    return DIGITS[digitA] + midpoint(a.substring(1), null)
  }
}

function integerLength(head: string): number {
  if (head >= 'a' && head <= 'z') return code(head) - code('a') + 2
  if (head >= 'A' && head <= 'Z') return code('Z') - code(head) + 2
  throw new Error(`invalid order key head: ${head}`)
}

function integerPart(key: string): string {
  const len = integerLength(key[0])
  if (len > key.length) throw new Error(`invalid order key: ${key}`)
  return key.substring(0, len)
}

function incrementInteger(x: string): string | null {
  const head = x[0]
  const digs = x.substring(1).split('')
  let carry = true
  let i = digs.length - 1
  while (carry && i >= 0) {
    const d = DIGITS.indexOf(digs[i]) + 1
    if (d === DIGITS.length) digs[i] = '0'
    else {
      digs[i] = DIGITS[d]
      carry = false
    }
    i--
  }
  if (carry) {
    if (head === 'Z') return 'a0'
    if (head === 'z') return null
    const h = chr(code(head) + 1)
    if (h > 'a') digs.push('0')
    else digs.pop()
    return h + digs.join('')
  }
  return head + digs.join('')
}

function decrementInteger(x: string): string | null {
  const head = x[0]
  const digs = x.substring(1).split('')
  let borrow = true
  let i = digs.length - 1
  while (borrow && i >= 0) {
    const d = DIGITS.indexOf(digs[i]) - 1
    if (d === -1) digs[i] = DIGITS[DIGITS.length - 1]
    else {
      digs[i] = DIGITS[d]
      borrow = false
    }
    i--
  }
  if (borrow) {
    if (head === 'a') return 'Z' + DIGITS[DIGITS.length - 1]
    if (head === 'A') return null
    const h = chr(code(head) - 1)
    if (h < 'Z') digs.push(DIGITS[DIGITS.length - 1])
    else digs.pop()
    return h + digs.join('')
  }
  return head + digs.join('')
}

export const FractionalIndex = { between, sequence }

/** Plain string (code unit) order, as SQLite's `ORDER BY sortKey` gives. */
export function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
