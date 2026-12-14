package app.spice.grocery.sync

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.room.withTransaction
import app.spice.grocery.SpiceApp
import app.spice.grocery.data.Hlc
import app.spice.grocery.data.ListRef
import app.spice.grocery.data.SpiceDatabase
import app.spice.grocery.data.SyncConfig
import app.spice.grocery.work.SweepScheduler
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.sse.EventSource
import java.util.concurrent.TimeUnit

data class SyncStatus(
    val configured: Boolean = false,
    val running: Boolean = false,
    val lastSyncAt: Long? = null,
    val error: String? = null,
    val username: String? = null,
    /** Names of people who share lists with you. */
    val sharedBy: List<String> = emptyList(),
    /** Settings → Sync can show "Add a device" (the server supports it) and "Invite people" (you're an admin). */
    val canInviteDevices: Boolean = false,
    val canInvitePeople: Boolean = false,
    val problems: List<String> = emptyList(),
)

/**
 * When to sync (SYNC.md, "Client"): soon after a local change (after the undo window), when the server pushes
 * a change while the app is open, on resume, and every 15 minutes in the background.
 */
/** "Family (Bob) is no longer shared with you", or "A and B are …". */
fun noLongerShared(names: List<String>): String {
    val who = if (names.size <= 1) names.joinToString("") else names.dropLast(1).joinToString(", ") + " and " + names.last()
    return "$who ${if (names.size <= 1) "is" else "are"} no longer shared with you"
}

class SyncManager(private val app: SpiceApp, private val db: SpiceDatabase, private val hlc: Hlc) {
    private val _status = MutableStateFlow(SyncStatus())
    val status: StateFlow<SyncStatus> = _status.asStateFlow()

    private val mutex = Mutex()
    private var engine: Pair<SyncConfig, SyncEngine>? = null
    private val requests = MutableSharedFlow<Long>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    private var push: EventSource? = null
    private var foreground = false
    private lateinit var scope: CoroutineScope

    private val _pending = MutableStateFlow(false)

    /**
     * Local changes the server hasn't confirmed yet: not sent, or sent and waiting for the reply (entries leave the
     * change log only once the server has answered). Only ever true when signed in. The main screen shows a small
     * indicator while it's true.
     */
    val pending: StateFlow<Boolean> = _pending.asStateFlow()

    /** After a failed sync with changes still to send: the next retry's delay (doubles up to [RETRY_MAX_MS]). */
    private var retryMs = RETRY_MS

    fun start(scope: CoroutineScope) {
        this.scope = scope
        scope.launch {
            app.settings.syncConfig.collect { c ->
                _status.update { it.copy(configured = c != null) }
                if (c != null) { SyncWorker.schedule(app); request(0) } else SyncWorker.cancel(app)
            }
        }
        // Local edits: wait out the undo snackbar so a quick undo never reaches the server.
        scope.launch { db.changeLog().observeLatest().drop(1).collect { request(LOCAL_DELAY_MS) } }
        scope.launch { requests.collectLatest { d -> delay(d); scope.launch { syncNow() } } }
        scope.launch {
            combine(app.settings.syncConfig, db.changeLog().observeCount()) { c, n -> c != null && n > 0 }
                .collect { _pending.value = it }
        }
    }

    fun request(delayMs: Long = 0) {
        requests.tryEmit(delayMs)
    }

    private fun engineFor(c: SyncConfig): SyncEngine =
        engine?.takeIf { it.first == c }?.second ?: SyncEngine(db, JmapClient(c.url, c.token), hlc).also { engine = c to it }

    /** Send local changes now, without fetching (see [SyncEngine.flush]). Failures wait for the next sync. */
    suspend fun flushNow() = mutex.withLock {
        val c = app.settings.syncConfig.first() ?: return@withLock
        try {
            engineFor(c).flush()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Offline or the like: the changes stay queued (WorkManager's one-off sync picks them up).
        }
    }

    suspend fun syncNow(): Boolean = mutex.withLock {
        val c = app.settings.syncConfig.first() ?: return false
        val eng = engineFor(c)
        _status.update { it.copy(running = true) }
        try {
            val r = eng.sync()
            if (r.lost.isNotEmpty()) {
                // Lists no longer shared with you leave your combined lists, and you hear about it.
                app.repo.dropFromCombined(r.lost.map { ListRef.of(it) })
                noticeQueue.trySend(noLongerShared(r.lost.map { it.displayName }))
            }
            _status.update {
                it.copy(
                    running = false, lastSyncAt = System.currentTimeMillis(), error = null, username = r.session.username,
                    sharedBy = r.session.accounts.filter { a -> !a.isPersonal }.map { a -> a.name }, problems = r.problems,
                    canInviteDevices = r.session.canInviteDevices, canInvitePeople = r.session.canInvitePeople,
                )
            }
            if (r.pulled > 0) SweepScheduler.reschedule(app)
            if (foreground && push == null) listen()
            retryMs = RETRY_MS
            true
        } catch (e: CancellationException) {
            _status.update { it.copy(running = false) }
            throw e
        } catch (e: Exception) {
            _status.update { it.copy(running = false, error = e.message ?: e.javaClass.simpleName) }
            // Changes still waiting (offline, a dropped connection, the server restarting): try again soon, backing
            // off, rather than leaving them for the 15-minute background sync.
            if (db.changeLog().count() > 0) {
                request(retryMs)
                retryMs = (retryMs * 2).coerceAtMost(RETRY_MAX_MS)
            }
            false
        }
    }

    /**
     * Sharing for one of your own lists, or null when not signed in. Syncs first, so a list made on this phone
     * exists on the server before it's shared.
     */
    suspend fun sharing(): Sharing? {
        val c = app.settings.syncConfig.first() ?: return null
        syncNow()
        return Sharing(JmapClient(c.url, c.token))
    }

    /**
     * Make an invite link to show as a QR code: for another of your devices ([signOutOthers] when moving to a new
     * phone), or, for admins, for new people ([people]). It's on this device's server address, so the new device
     * uses the same one.
     */
    suspend fun makeInvite(people: Boolean, signOutOthers: Boolean): Pair<String, MadeInvite> {
        val c = app.settings.syncConfig.first() ?: throw JmapException("not signed in")
        val made = JmapClient(c.url, c.token).makeInvite(people, signOutOthers)
        // The shared form, <server>/join?code=…: any phone camera opens the server's invite page (which offers this
        // app and the web app), and both apps read it when scanned.
        val link = android.net.Uri.parse(c.url.trimEnd('/') + "/join").buildUpon()
            .appendQueryParameter("code", made.code)
            .apply { if (people) appendQueryParameter("group", "1") }
            .build().toString()
        return link to made
    }

    /**
     * Things to tell the person about after a sync (e.g. a list no longer shared with them). Queued until the main
     * screen shows them, so a background sync's news isn't lost.
     */
    private val noticeQueue = kotlinx.coroutines.channels.Channel<String>(capacity = 8, onBufferOverflow = kotlinx.coroutines.channels.BufferOverflow.DROP_OLDEST)
    val notices: kotlinx.coroutines.flow.Flow<String> = noticeQueue.receiveAsFlow()

    /** An invite waiting for the user to confirm (from a scanned QR code, a tapped link or typed details). */
    val pendingInvite = MutableStateFlow<Invite?>(null)

    /** Use an invite. If this phone was signed in to a server already, that connection is replaced. */
    suspend fun join(invite: Invite, name: String?): JoinResult {
        val r = redeemInvite(invite, deviceName(), name)
        if (r is JoinResult.Joined) {
            if (app.settings.syncConfig.first() != null) disconnect()
            app.settings.setSyncConfig(SyncConfig(invite.server, r.token))
            pendingInvite.value = null
        }
        return r
    }

    /** "Pixel 9", "Samsung SM-S921B": shown by `spice-server devices`. */
    private fun deviceName(): String {
        val make = android.os.Build.MANUFACTURER.replaceFirstChar { it.uppercase() }
        val model = android.os.Build.MODEL
        return if (model.startsWith(make, ignoreCase = true) || make.equals("Google", ignoreCase = true)) model else "$make $model"
    }

    /** Check the server and token, then save them. Returns an error message, or null on success. */
    suspend fun connect(url: String, token: String): String? {
        val clean = url.trim().trimEnd('/').let { if ("://" in it) it else "https://$it" }
        return try {
            JmapClient(clean, token.trim()).session()
            app.settings.setSyncConfig(SyncConfig(clean, token.trim()))
            null
        } catch (e: Exception) {
            e.message ?: e.javaClass.simpleName
        }
    }

    /** Stop syncing. Your data stays; lists other people shared with you are removed from this phone. */
    suspend fun disconnect() = mutex.withLock {
        push?.cancel(); push = null
        engine = null
        app.settings.setSyncConfig(null)
        db.withTransaction {
            for (l in db.lists().shared()) { db.items().purgeList(l.id); db.lists().purge(l.id) }
            db.sync().clearRows()
            db.sync().clearStates()
        }
        _status.value = SyncStatus()
    }

    fun onForeground() {
        foreground = true
        request(0)
    }

    fun onBackground() {
        foreground = false
        // Leaving the app with changes not yet sent: send them now, without waiting out the undo snackbar (it's gone).
        // Android may freeze or end the process any moment, so WorkManager also gets a one-off sync to run as soon as
        // there's a network, whatever happens to the process.
        scope.launch {
            if (_pending.value || (app.settings.syncConfig.first() != null && db.changeLog().count() > 0)) {
                SyncWorker.flush(app)
                flushNow()
            }
        }
        push?.cancel(); push = null
    }

    private fun listen() {
        val eng = engine ?: return
        scope.launch {
            push = runCatching {
                JmapClient(eng.first.url, eng.first.token).listen(
                    onState = { request(0) },
                    onClosed = {
                        push = null
                        if (foreground) scope.launch { delay(30_000); if (foreground && push == null) listen() }
                    },
                )
            }.getOrNull()
        }
    }

    companion object {
        const val LOCAL_DELAY_MS = 5_000L
        const val RETRY_MS = 15_000L
        const val RETRY_MAX_MS = 5 * 60_000L
    }
}

class SyncWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as SpiceApp
        // Signed out since this was queued: nothing to do.
        if (app.settings.syncConfig.first() == null) return Result.success()
        return if (app.sync.syncNow()) Result.success() else Result.retry()
    }

    companion object {
        private const val NAME = "spice-sync"

        fun schedule(ctx: Context) {
            val req = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, req)
        }

        /** A one-off sync as soon as there's a network (retried with backoff if it fails): changes left unsent. */
        fun flush(ctx: Context) {
            val req = OneTimeWorkRequestBuilder<SyncWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(ctx).enqueueUniqueWork("$NAME-flush", ExistingWorkPolicy.REPLACE, req)
        }

        fun cancel(ctx: Context) = WorkManager.getInstance(ctx).cancelUniqueWork(NAME)
    }
}
