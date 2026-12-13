// requestAnimationFrame tweens with Compose's easing curves, for animations CSS transitions can't express.

/** A cubic Bézier easing (like CSS cubic-bezier), solved numerically. */
export function bezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by
  const x = (t: number) => ((ax * t + bx) * t + cx) * t
  const y = (t: number) => ((ay * t + by) * t + cy) * t
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx
  return (p) => {
    if (p <= 0) return 0
    if (p >= 1) return 1
    let t = p
    for (let i = 0; i < 8; i++) {
      const e = x(t) - p
      const d = dx(t)
      if (Math.abs(e) < 1e-5 || Math.abs(d) < 1e-6) break
      t -= e / d
    }
    return y(Math.max(0, Math.min(1, t)))
  }
}

export const FastOutSlowIn = bezier(0.4, 0, 0.2, 1)
export const FastOutLinearIn = bezier(0.4, 0, 1, 1)
export const LinearOutSlowIn = bezier(0, 0, 0.2, 1)

/** Animate a value from `from` to `to`; resolves when done. */
export function tween(from: number, to: number, ms: number, easing: (t: number) => number, onValue: (v: number) => void): Promise<void> {
  return new Promise((resolve) => {
    const t0 = performance.now()
    const frame = (now: number) => {
      const p = Math.min(1, (now - t0) / ms)
      onValue(from + (to - from) * easing(p))
      if (p < 1) requestAnimationFrame(frame)
      else resolve()
    }
    requestAnimationFrame(frame)
  })
}
