package app.spice.grocery.data

import android.content.Context
import androidx.datastore.preferences.core.MutablePreferences
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import java.util.UUID

enum class ThemeMode(val label: String) {
    SYSTEM("System default"), LIGHT("Light"), DARK("Dark"),
    /** Pure black backgrounds, so an OLED screen leaves those pixels off. */
    OLED("OLED dark (pure black)"),
}

enum class SortMethod(val label: String) {
    CATEGORY("Category"),
    NEWER("Newest first"),
    OLDER("Oldest first"),
    ALPHA("A to Z"),
    MANUAL("My own order"),
}

/** Per-device preferences. Never synced. */
data class Settings(
    val theme: ThemeMode = ThemeMode.SYSTEM,
    val largerText: Boolean = false,
    val nextTimeEnabled: Boolean = true,
    val dontAutoClearCart: Boolean = false,
    val keepDropdownOpen: Boolean = false,
    val showLastBought: Boolean = true,
    val mergeExisting: Boolean = true,
    val hideCheckButton: Boolean = false,
    val showBundleName: Boolean = true,
    val generateBundles: Boolean = true,
    val sort: SortMethod = SortMethod.CATEGORY,
    val bundleSort: SortMethod = SortMethod.CATEGORY,
    val currentListId: String? = null,
    val autoBundleSize: Int = 10,
    val inactiveMinutes: Int = 60,
    val seenManualSortHint: Boolean = false,
)

data class SyncConfig(val url: String, val token: String)

/** [Settings.currentListId] for the All lists view: every list, yours and shared with you, together. */
const val ALL_LISTS = "all"

/** [Settings.currentListId] for a combined list: this prefix, then its id. */
const val COMBINED_PREFIX = "combined:"

private val Context.dataStore by preferencesDataStore("settings")

class SettingsStore(private val context: Context) {
    private object K {
        val theme = stringPreferencesKey("theme")
        val largerText = booleanPreferencesKey("largerText")
        val nextTime = booleanPreferencesKey("nextTimeEnabled")
        val dontAutoClear = booleanPreferencesKey("dontAutoClearCart")
        val keepOpen = booleanPreferencesKey("keepDropdownOpen")
        val showLastBought = booleanPreferencesKey("showLastBought")
        val merge = booleanPreferencesKey("mergeExisting")
        val hideCheck = booleanPreferencesKey("hideCheckButton")
        val showBundleName = booleanPreferencesKey("showBundleName")
        val generateBundles = booleanPreferencesKey("generateBundles")
        val sort = stringPreferencesKey("sort")
        val bundleSort = stringPreferencesKey("bundleSort")
        val currentList = stringPreferencesKey("currentListId")
        val autoBundleSize = intPreferencesKey("autoBundleSize")
        val inactiveMinutes = intPreferencesKey("inactiveMinutes")
        val deviceId = stringPreferencesKey("deviceId")
        val seenManualHint = booleanPreferencesKey("seenManualSortHint")
        val syncUrl = stringPreferencesKey("syncUrl")
        val syncToken = stringPreferencesKey("syncToken")
        val catalogVersion = intPreferencesKey("catalogVersion")
    }

    /** The sync server, if one is connected (SYNC.md). The token sits in app-private storage. */
    val syncConfig: Flow<SyncConfig?> = context.dataStore.data.map { p ->
        val url = p[K.syncUrl]; val token = p[K.syncToken]
        if (url != null && token != null) SyncConfig(url, token) else null
    }

    suspend fun setSyncConfig(c: SyncConfig?) = edit {
        if (c == null) { it.remove(K.syncUrl); it.remove(K.syncToken) } else { it[K.syncUrl] = c.url; it[K.syncToken] = c.token }
    }

    val flow: Flow<Settings> = context.dataStore.data.map { it.toSettings() }

    suspend fun current(): Settings = flow.first()

    private fun Preferences.toSettings(): Settings {
        val d = Settings()
        return Settings(
            theme = this[K.theme]?.let { runCatching { ThemeMode.valueOf(it) }.getOrNull() } ?: d.theme,
            largerText = this[K.largerText] ?: d.largerText,
            nextTimeEnabled = this[K.nextTime] ?: d.nextTimeEnabled,
            dontAutoClearCart = this[K.dontAutoClear] ?: d.dontAutoClearCart,
            keepDropdownOpen = this[K.keepOpen] ?: d.keepDropdownOpen,
            showLastBought = this[K.showLastBought] ?: d.showLastBought,
            mergeExisting = this[K.merge] ?: d.mergeExisting,
            hideCheckButton = this[K.hideCheck] ?: d.hideCheckButton,
            showBundleName = this[K.showBundleName] ?: d.showBundleName,
            generateBundles = this[K.generateBundles] ?: d.generateBundles,
            sort = this[K.sort].toSort(d.sort),
            bundleSort = this[K.bundleSort].toSort(d.bundleSort),
            currentListId = this[K.currentList],
            autoBundleSize = this[K.autoBundleSize] ?: d.autoBundleSize,
            inactiveMinutes = this[K.inactiveMinutes] ?: d.inactiveMinutes,
            seenManualSortHint = this[K.seenManualHint] ?: d.seenManualSortHint,
        )
    }

    private fun String?.toSort(d: SortMethod) = this?.let { runCatching { SortMethod.valueOf(it) }.getOrNull() } ?: d

    private suspend fun edit(block: (MutablePreferences) -> Unit) {
        context.dataStore.edit { block(it) }
    }

    suspend fun setTheme(v: ThemeMode) = edit { it[K.theme] = v.name }
    suspend fun setLargerText(v: Boolean) = edit { it[K.largerText] = v }
    suspend fun setNextTimeEnabled(v: Boolean) = edit { it[K.nextTime] = v }
    suspend fun setDontAutoClearCart(v: Boolean) = edit { it[K.dontAutoClear] = v }
    suspend fun setKeepDropdownOpen(v: Boolean) = edit { it[K.keepOpen] = v }
    suspend fun setShowLastBought(v: Boolean) = edit { it[K.showLastBought] = v }
    suspend fun setMergeExisting(v: Boolean) = edit { it[K.merge] = v }
    suspend fun setHideCheckButton(v: Boolean) = edit { it[K.hideCheck] = v }
    suspend fun setShowBundleName(v: Boolean) = edit { it[K.showBundleName] = v }
    suspend fun setGenerateBundles(v: Boolean) = edit { it[K.generateBundles] = v }
    suspend fun setSort(v: SortMethod) = edit { it[K.sort] = v.name }
    suspend fun setBundleSort(v: SortMethod) = edit { it[K.bundleSort] = v.name }
    suspend fun setCurrentList(id: String) = edit { it[K.currentList] = id }
    suspend fun setAutoBundleSize(v: Int) = edit { it[K.autoBundleSize] = v }
    suspend fun setSeenManualSortHint() = edit { it[K.seenManualHint] = true }

    /** The starter catalogue version this device last seeded (see Seed.CATALOG_VERSION). Installs from before it are 1. */
    suspend fun catalogVersion(): Int = context.dataStore.data.first()[K.catalogVersion] ?: 1
    suspend fun setCatalogVersion(v: Int) = edit { it[K.catalogVersion] = v }

    suspend fun deviceId(): String {
        var id: String? = null
        context.dataStore.edit {
            id = it[K.deviceId] ?: UUID.randomUUID().toString().also { new -> it[K.deviceId] = new }
        }
        return id!!
    }
}
