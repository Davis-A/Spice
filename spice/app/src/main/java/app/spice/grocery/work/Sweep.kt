package app.spice.grocery.work

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.spice.grocery.SpiceApp
import kotlinx.coroutines.launch
import java.util.concurrent.TimeUnit

/**
 * End-of-trip sweep: runs on resume and as a scheduled job at the next due time, so trolley items come off
 * the list (as bought) even if the app isn't opened.
 */
class SweepWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as SpiceApp
        SweepScheduler.sweepAndSchedule(app)
        return Result.success()
    }
}

object SweepScheduler {
    private const val NAME = "trip-sweep"

    fun reschedule(app: SpiceApp) {
        app.appScope.launch { sweepAndSchedule(app) }
    }

    suspend fun sweepAndSchedule(app: SpiceApp) {
        val s = app.settings.current()
        val next = app.repo.sweep(s.inactiveMinutes * 60_000L, !s.dontAutoClearCart)
        val wm = WorkManager.getInstance(app)
        if (next == null) {
            wm.cancelUniqueWork(NAME)
        } else {
            val delay = (next - System.currentTimeMillis()).coerceAtLeast(0) + 1_000
            wm.enqueueUniqueWork(
                NAME, ExistingWorkPolicy.REPLACE,
                OneTimeWorkRequestBuilder<SweepWorker>().setInitialDelay(delay, TimeUnit.MILLISECONDS).build(),
            )
        }
    }
}
