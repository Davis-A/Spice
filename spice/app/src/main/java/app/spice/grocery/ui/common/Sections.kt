package app.spice.grocery.ui.common

import app.spice.grocery.data.Category
import app.spice.grocery.data.SortMethod
import java.util.Calendar

/** A row in a sectioned list: either a sticky header or an entry. */
sealed interface Row<out T> {
    val key: String
    data class Header(val title: String, val categoryId: String?) : Row<Nothing> {
        override val key = "h:$title"
    }
    data class Entry<T>(val value: T, override val key: String, val categoryId: String) : Row<T>
}

class Sortable<T>(
    val value: T,
    val key: String,
    val name: String,
    val category: Category,
    val sortKey: String,
    val time: Long,
)

/**
 * Sort and group:
 * Category → category order, then manual order (new items are inserted at the top), then name.
 */
fun <T> sectioned(items: List<Sortable<T>>, sort: SortMethod, now: Long = System.currentTimeMillis(), headers: Boolean = true): List<Row<T>> {
    val out = ArrayList<Row<T>>()
    fun emit(groups: List<Pair<String?, List<Sortable<T>>>>, catId: (String?) -> String?) {
        for ((title, list) in groups) {
            if (list.isEmpty()) continue
            if (title != null && headers) out += Row.Header(title, catId(title))
            list.forEach { out += Row.Entry(it.value, it.key, it.category.id) }
        }
    }
    when (sort) {
        SortMethod.CATEGORY -> {
            val groups = items.groupBy { it.category.id }
                .values
                .sortedBy { it.first().category.sortKey }
                .map { g -> g.first().category.name to g.sortedWith(compareBy<Sortable<T>> { it.sortKey }.thenBy { it.name.lowercase() }) }
            val ids = items.associate { it.category.name to it.category.id }
            emit(groups) { ids[it] }
        }
        SortMethod.ALPHA -> {
            val sorted = items.sortedBy { it.name.lowercase() }
            emit(sorted.groupBy { it.name.firstOrNull()?.uppercaseChar()?.toString() ?: "?" }.toList()) { null }
        }
        SortMethod.NEWER, SortMethod.OLDER -> {
            val sorted = if (sort == SortMethod.NEWER) items.sortedByDescending { it.time } else items.sortedBy { it.time }
            val buckets = LinkedHashMap<String, MutableList<Sortable<T>>>()
            sorted.forEach { buckets.getOrPut(dateBucket(it.time, now)) { mutableListOf() } += it }
            emit(buckets.toList()) { null }
        }
        SortMethod.MANUAL -> emit(listOf(null to items.sortedBy { it.sortKey })) { null }
    }
    return out
}

fun dateBucket(t: Long, now: Long): String {
    val c = Calendar.getInstance().apply { timeInMillis = now; set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }
    val today = c.timeInMillis
    val day = 86_400_000L
    return when {
        t >= today -> "Today"
        t >= today - day -> "Yesterday"
        t >= today - 7 * day -> "This week"
        t >= today - 30 * day -> "This month"
        else -> "Earlier"
    }
}

/** "5 minutes", "1 hour" …. */
fun relativeTime(t: Long, now: Long = System.currentTimeMillis()): String {
    val s = ((now - t) / 1000).coerceAtLeast(0)
    val (n, unit) = when {
        s >= 365L * 86400 -> s / (365L * 86400) to "year"
        s >= 31L * 86400 -> s / (31L * 86400) to "month"
        s >= 86400 -> s / 86400 to "day"
        s >= 3600 -> s / 3600 to "hour"
        s >= 60 -> s / 60 to "minute"
        else -> s to "second"
    }
    return "$n $unit${if (n == 1L) "" else "s"}"
}
