// Port of Hlc.kt: the hybrid logical clock, ids (UUIDv7 and UUIDv5) and name normalisation.
import { sha1 } from './sha1'

/**
 * Hybrid logical clock. Encoded as a fixed-width string so plain string comparison orders it:
 * "<15-digit wall ms>-<5-digit counter>-<device id>".
 */
export class Hlc {
  private lastMs = 0
  private counter = 0

  constructor(private readonly deviceId: string, private readonly clock: () => number = Date.now) {}

  now(): string {
    const wall = this.clock()
    if (wall > this.lastMs) {
      this.lastMs = wall
      this.counter = 0
    } else {
      this.counter++
    }
    return Hlc.encode(this.lastMs, this.counter, this.deviceId)
  }

  /** Merge a remote timestamp. */
  receive(remote: string): void {
    const [ms, c] = Hlc.decode(remote)
    const wall = this.clock()
    if (wall > this.lastMs && wall > ms) {
      this.lastMs = wall
      this.counter = 0
    } else if (ms > this.lastMs) {
      this.lastMs = ms
      this.counter = c + 1
    } else if (ms === this.lastMs) {
      this.counter = Math.max(this.counter, c) + 1
    } else {
      this.counter++
    }
  }

  static encode(ms: number, counter: number, device: string): string {
    return `${String(ms).padStart(15, '0')}-${String(counter).padStart(5, '0')}-${device}`
  }

  static decode(s: string): [number, number] {
    const parts = s.split('-')
    return [Number(parts[0]), Number(parts[1])]
  }
}

function hex(b: Uint8Array): string {
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`
}

function parseUuid(s: string): Uint8Array {
  const h = s.replace(/-/g, '')
  return Uint8Array.from({ length: 16 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16))
}

const SEED_NAMESPACE = parseUuid('5b1c3d2e-8f4a-4c6b-9d7e-0a1b2c3d4e5f')
const utf8 = new TextEncoder()

export const Ids = {
  /** UUIDv7: time-ordered random id for user-created rows. */
  newId(nowMs: number = Date.now()): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    for (let i = 0; i < 6; i++) bytes[i] = Math.floor(nowMs / 2 ** (8 * (5 - i))) & 0xff
    bytes[6] = (bytes[6] & 0x0f) | 0x70
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    return hex(bytes)
  },

  /** UUIDv5 for seed rows so fresh installs agree on ids. Must match the Kotlin ids byte for byte. */
  seedId(key: string): string {
    const name = utf8.encode(key)
    const input = new Uint8Array(16 + name.length)
    input.set(SEED_NAMESPACE)
    input.set(name, 16)
    const hash = sha1(input).slice(0, 16)
    hash[6] = (hash[6] & 0x0f) | 0x50
    hash[8] = (hash[8] & 0x3f) | 0x80
    return hex(hash)
  },
}

/** Lower-case, trim and collapse whitespace: the identity of a name. */
export function nameKey(name: string): string {
  return normalizeName(name).toLowerCase()
}

// Java's `\s` is ASCII whitespace only (no NBSP etc.), unlike JavaScript's, so spell it out.
const JAVA_SPACES = /[ \t\n\x0B\f\r]+/g

export function normalizeName(name: string): string {
  return name.trim().replace(JAVA_SPACES, ' ')
}
