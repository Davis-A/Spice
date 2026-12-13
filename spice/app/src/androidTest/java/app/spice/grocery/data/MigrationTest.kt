package app.spice.grocery.data

import androidx.room.testing.MigrationTestHelper
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Database upgrades keep what's there (people have installed the app). */
@RunWith(AndroidJUnit4::class)
class MigrationTest {
    private val name = "migration-test"

    @get:Rule
    val helper = MigrationTestHelper(InstrumentationRegistry.getInstrumentation(), SpiceDatabase::class.java)

    @Test fun v1ToV2KeepsListsAndAddsCombinedLists() {
        helper.createDatabase(name, 1).use { db ->
            db.execSQL(
                "INSERT INTO lists (id, name, nameKey, sortKey, createdAt, updatedAt, deleted, canWrite) " +
                    "VALUES ('l1', 'Groceries', 'groceries', 'a0', 0, '', 0, 1)",
            )
        }
        helper.runMigrationsAndValidate(name, 2, true, SpiceDatabase.MIGRATION_1_2).use { db ->
            db.query("SELECT name FROM lists").use { c -> c.moveToFirst(); assertEquals("Groceries", c.getString(0)) }
            db.query("SELECT COUNT(*) FROM combined_lists").use { c -> c.moveToFirst(); assertEquals(0, c.getInt(0)) }
        }
    }
}
