// Port of work/Sweep.kt. WorkManager's one-off job becomes a setTimeout for the next due time; SpiceApp also runs
// it on start and whenever the page becomes visible again (Android runs it on resume). A timer can't fire while the
// page is closed, so the visibility/start runs are what catch a trip that ended meanwhile.
import type { SpiceApp } from '../app'

const timers = new WeakMap<SpiceApp, ReturnType<typeof setTimeout>>()

/**
 * End-of-trip sweep: trolley items come off the list (as bought) once the list has been left alone for the
 * inactivity time.
 */
export const SweepScheduler = {
  reschedule(app: SpiceApp): void {
    void SweepScheduler.sweepAndSchedule(app).catch(() => {})
  },

  async sweepAndSchedule(app: SpiceApp): Promise<void> {
    const s = await app.settings.current()
    const next = await app.repo.sweep(s.inactiveMinutes * 60_000, !s.dontAutoClearCart)
    SweepScheduler.cancel(app)
    if (next != null && !app.closed) {
      const delay = Math.max(next - Date.now(), 0) + 1_000
      timers.set(app, setTimeout(() => {
        timers.delete(app)
        SweepScheduler.reschedule(app)
      }, delay))
    }
  },

  /** Drop the pending timer (not in Kotlin; for app shutdown). */
  cancel(app: SpiceApp): void {
    clearTimeout(timers.get(app))
    timers.delete(app)
  },
}
