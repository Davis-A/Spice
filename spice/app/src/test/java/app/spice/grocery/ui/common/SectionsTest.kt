package app.spice.grocery.ui.common

import app.spice.grocery.data.Category
import app.spice.grocery.data.SortMethod
import org.junit.Assert.assertEquals
import org.junit.Test

class SectionsTest {
    private val fruit = Category("f", "Fruit & Veg", "fruit & veg", 1, "a1", 0, "")
    private val dairy = Category("d", "Fridge & Freezer", "fridge & freezer", 7, "a2", 0, "")
    private val day = 86_400_000L
    private val now = 1_765_400_000_000L

    private fun s(name: String, cat: Category, key: String, time: Long = now) = Sortable(name, name, name, cat, key, time)

    private fun render(rows: List<Row<String>>) = rows.map { if (it is Row.Header) "#${it.title}" else (it as Row.Entry).value }

    @Test fun categorySortGroupsInCategoryOrderThenManualOrder() {
        val rows = sectioned(listOf(s("Milk", dairy, "a0"), s("Apples", fruit, "a1"), s("Bananas", fruit, "Zz")), SortMethod.CATEGORY)
        assertEquals(listOf("#Fruit & Veg", "Bananas", "Apples", "#Fridge & Freezer", "Milk"), render(rows))
    }

    @Test fun alphabeticalUsesFirstLetterHeaders() {
        val rows = sectioned(listOf(s("milk", dairy, "a0"), s("Apples", fruit, "a1"), s("Avocado", fruit, "a2")), SortMethod.ALPHA)
        assertEquals(listOf("#A", "Apples", "Avocado", "#M", "milk"), render(rows))
    }

    @Test fun newerFirstUsesDateBuckets() {
        val rows = sectioned(
            listOf(s("Old", fruit, "a0", now - 40 * day), s("New", fruit, "a1", now), s("Week", fruit, "a2", now - 3 * day)),
            SortMethod.NEWER, now = now,
        )
        assertEquals(listOf("#Today", "New", "#This week", "Week", "#Earlier", "Old"), render(rows))
    }

    @Test fun manualHasNoHeaders() {
        val rows = sectioned(listOf(s("B", fruit, "a1"), s("A", dairy, "a0")), SortMethod.MANUAL)
        assertEquals(listOf("A", "B"), render(rows))
    }

    @Test fun relativeTimeSingularAndPlural() {
        assertEquals("1 hour", relativeTime(now - 3_600_000L, now))
        assertEquals("2 days", relativeTime(now - 2 * day, now))
        assertEquals("5 seconds", relativeTime(now - 5_000L, now))
    }
}
