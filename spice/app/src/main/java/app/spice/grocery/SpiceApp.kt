package app.spice.grocery

import android.app.Application
import app.spice.grocery.data.Hlc
import app.spice.grocery.data.Repository
import app.spice.grocery.data.SettingsStore
import app.spice.grocery.data.SpiceDatabase
import app.spice.grocery.sync.SyncManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking

class SpiceApp : Application() {
    lateinit var settings: SettingsStore
        private set
    lateinit var repo: Repository
        private set
    lateinit var sync: SyncManager
        private set
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    override fun onCreate() {
        super.onCreate()
        settings = SettingsStore(this)
        val deviceId = runBlocking { settings.deviceId() }
        val db = SpiceDatabase.build(this)
        val hlc = Hlc(deviceId)
        repo = Repository(db, hlc)
        sync = SyncManager(this, db, hlc)
        appScope.launch {
            settings.setCatalogVersion(repo.ensureSeeded(settings.catalogVersion()))
            sync.start(appScope)
        }
    }
}
