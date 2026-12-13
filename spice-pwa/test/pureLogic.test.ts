// Port of PureLogicTest.kt, plus checks against the Kotlin code's own output (fixtures/kotlin-output.txt).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FractionalIndex } from '../src/data/fractionalIndex'
import { Hlc, Ids, nameKey, normalizeName } from '../src/data/hlc'
import { Seed } from '../src/data/seed'
import { Units } from '../src/data/entities'
import { sha1 } from '../src/data/sha1'

const kotlin = new Map<string, string[]>()
for (const line of readFileSync(new URL('./fixtures/kotlin-output.txt', import.meta.url), 'utf8').split('\n')) {
  if (!line || line.startsWith('#')) continue
  const i = line.indexOf(' ')
  const k = line.slice(0, i)
  kotlin.set(k, [...(kotlin.get(k) ?? []), line.slice(i + 1)])
}
const k1 = (key: string) => kotlin.get(key)![0]

describe('FractionalIndex', () => {
  it('first key', () => expect(FractionalIndex.between(null, null)).toBe('a0'))

  it('keys stay ordered under repeated prepend', () => {
    let first = FractionalIndex.between(null, null)
    for (let i = 0; i < 500; i++) {
      const k = FractionalIndex.between(null, first)
      expect(k < first).toBe(true)
      first = k
    }
    expect(first.length).toBeLessThan(10)
  })

  it('keys stay ordered under repeated insert between', () => {
    let a = 'a0'
    const b = 'a1'
    for (let i = 0; i < 200; i++) {
      const k = FractionalIndex.between(a, b)
      expect(k > a && k < b).toBe(true)
      a = k
    }
  })

  it('sequence is ascending', () => {
    const s = FractionalIndex.sequence(100)
    expect([...s].sort()).toEqual(s)
    expect(new Set(s).size).toBe(100)
  })

  it('matches the Kotlin keys exactly', () => {
    const F = FractionalIndex
    const mine = [F.between(null, null), F.between('a0', null), F.between(null, 'a0'), F.between('a0', 'a1'),
      F.between('a0', 'a0V'), F.between('Zz', 'a0'), F.between('a1', 'a2'), F.between('a0V', 'a1'),
      F.between(null, 'A00000000000000000000000000V'), F.between('az', null), F.between('Zz', null), F.between('a0', 'b00')]
    expect(mine.join(',')).toBe(k1('FI'))
    expect(F.sequence(70).join(',')).toBe(k1('SEQ'))
    let first = F.between(null, null)
    const pre: string[] = []
    for (let i = 0; i < 100; i++) pre.push((first = F.between(null, first)))
    expect(pre.join(',')).toBe(k1('PRE'))
    let a = 'a0'
    const mid: string[] = []
    for (let i = 0; i < 30; i++) mid.push((a = F.between(a, 'a1')))
    expect(mid.join(',')).toBe(k1('MID'))
  })

  it('refuses keys out of order', () => expect(() => FractionalIndex.between('a1', 'a0')).toThrow())
})

describe('Hlc', () => {
  it('is monotonic with a stuck clock', () => {
    const h = new Hlc('dev', () => 1000)
    const a = h.now(), b = h.now(), c = h.now()
    expect(a < b && b < c).toBe(true)
  })

  it('is monotonic when the clock goes backwards', () => {
    let t = 5000
    const h = new Hlc('dev', () => t)
    const a = h.now()
    t = 1000
    expect(a < h.now()).toBe(true)
  })

  it('receive advances past remote', () => {
    const h = new Hlc('a', () => 1000)
    h.receive(Hlc.encode(9000, 3, 'b'))
    expect(h.now() > Hlc.encode(9000, 3, 'b')).toBe(true)
  })

  it('encodes like Kotlin', () => {
    expect(Hlc.encode(1700000000000, 3, 'dev-1')).toBe(k1('HLC'))
    expect(Hlc.decode('001700000000000-00003-dev-1')).toEqual([1700000000000, 3])
  })
})

describe('Ids', () => {
  it('seed ids are deterministic', () => {
    expect(Ids.seedId('catalog:milk')).toBe(Ids.seedId('catalog:milk'))
    expect(Ids.seedId('catalog:milk')).not.toBe(Ids.seedId('catalog:eggs'))
  })

  it('seed ids equal the JVM UUIDv5s', () => {
    // From the Kotlin Ids.seedId, run on the JVM.
    expect(Ids.seedId('category:uncategorized')).toBe('1795a218-f79e-5f33-9e4e-888ca056d37b')
    expect(Ids.seedId('list:main')).toBe('486195ed-099f-5b38-aebc-f03ec0aa6457')
    expect(Ids.seedId('catalog:milk')).toBe('13b2adc7-58e0-55a8-a980-1c1ddd45ef04')
    expect(Ids.seedId('catalog:self-raising flour')).toBe('21154b2a-dcbe-54bd-bdea-a0bab9b67552')
    expect(Ids.seedId('shared-list:acct1:remote1')).toBe('9fb200f3-7c92-58a6-8484-287d00d5ee43')
    expect(Ids.seedId('catalog:jalapeño')).toBe('7ae33870-fc87-5ad9-af60-d675456de700') // UTF-8
  })

  it('new ids are UUIDv7 with the time in front', () => {
    const id = Ids.newId(0x0123456789ab)
    expect(id[14]).toBe('7')
    expect(id.slice(0, 13)).toBe('01234567-89ab')
    expect('89ab').toContain(id[19])
  })

  it('sha1 matches known vectors', () => {
    const hex = (s: string) => Array.from(sha1(new TextEncoder().encode(s)), (b) => b.toString(16).padStart(2, '0')).join('')
    expect(hex('')).toBe('da39a3ee5e6b4b0d3255bfef95601890afd80709')
    expect(hex('abc')).toBe('a9993e364706816aba3e25717850c26c9cd0d89d')
    expect(hex('a'.repeat(1000))).toBe('291e9a6c66994949b57ba5e650361e98fc36b1ba')
  })
})

describe('Units', () => {
  it('merge converts within kind', () => {
    expect(Units.mergeInto(1, 'kg', 500, 'g')).toBeCloseTo(1.5, 9)
    expect(Units.mergeInto(null, Units.UNIT, null, Units.UNIT)).toBeCloseTo(2, 9)
  })

  it('merge refuses different kinds', () => expect(Units.mergeInto(1, 'kg', 1, 'l')).toBeNull())

  it('describe', () => {
    expect(Units.describe(null, Units.UNIT)).toBe('')
    expect(Units.describe(100, 'g')).toBe('100 g')
    expect(Units.describe(1.25, 'l')).toBe('1.25 L')
    expect(Units.describe(3, Units.UNIT)).toBe('×3')
  })

  it('formats like Kotlin', () => {
    expect([1.0, 1.5, 1.25, 0.333333, 2.005, 100.0, 1.10, 0.1 + 0.2].map(Units.formatAmount).join(',')).toBe(k1('FMT'))
    expect([Units.describe(null, 'unit'), Units.describe(2, 'unit'), Units.describe(null, 'kg'), Units.describe(500, 'ml'),
      Units.describe(1.5, 'floz')].join(',')).toBe(k1('DESC'))
  })

  it('offers metric plus the current imperial unit', () => {
    expect(Units.choices('unit').map((u) => u.code)).toEqual(['unit', 'g', 'kg', 'ml', 'l'])
    expect(Units.choices('lb').map((u) => u.code)).toContain('lb')
    expect(Units.word('unit')).toBe('each')
    expect(Units.of('nonsense').code).toBe('unit')
  })

  it('name key normalises', () => {
    expect(nameKey('  Bags   Chips ')).toBe('bags chips')
    expect(`[${nameKey('  Bags \t  Chips ')}] [${normalizeName(' A  b ')}]`).toBe(k1('KEY'))
  })
})

describe('Seed', () => {
  it('catalogue has no duplicate names', () => {
    expect(new Set(Seed.catalog.map(([, n]) => nameKey(n))).size).toBe(Seed.catalog.length)
    expect(Seed.catalog.length).toBeGreaterThan(320)
  })

  it('ids, names and categories are byte-identical to the Kotlin seed', () => {
    expect(Seed.MAIN_LIST_ID).toBe(k1('MAIN'))
    expect(Seed.UNCATEGORIZED_ID).toBe(k1('UNCAT'))
    expect(Seed.categories.map(([k, n, c]) => `${Seed.categoryId(k)}|${n}|${c}`)).toEqual(kotlin.get('CAT'))
    expect(Seed.catalog.map(([cat, name]) => `${Ids.seedId(`catalog:${nameKey(name)}`)}|${name}|${Seed.categoryId(cat)}`))
      .toEqual(kotlin.get('ITEM'))
  })
})

describe('noLongerShared', () => {
  it('names one list or several', async () => {
    const { noLongerShared } = await import('../src/sync/syncManager')
    expect(noLongerShared(['Family (Bob)'])).toBe('Family (Bob) is no longer shared with you')
    expect(noLongerShared(['A (Bob)', 'B (Bob)', 'C (Sue)'])).toBe('A (Bob), B (Bob) and C (Sue) are no longer shared with you')
  })
})
