package app.spice.grocery.data

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.TypeConverter
import androidx.room.TypeConverters

class Converters {
    @TypeConverter fun stateToString(s: ItemState): String = s.name
    @TypeConverter fun stringToState(s: String): ItemState = ItemState.valueOf(s)
}

@Database(
    entities = [
        ShoppingList::class, Category::class, CatalogItem::class, Barcode::class,
        Item::class, Bundle::class, BundleItem::class, ChangeLogEntry::class, SyncRow::class, SyncState::class,
        CombinedList::class,
    ],
    version = 2,
    exportSchema = true,
)
@TypeConverters(Converters::class)
abstract class SpiceDatabase : RoomDatabase() {
    abstract fun lists(): ListDao
    abstract fun categories(): CategoryDao
    abstract fun catalog(): CatalogDao
    abstract fun barcodes(): BarcodeDao
    abstract fun items(): ItemDao
    abstract fun bundles(): BundleDao
    abstract fun combinedLists(): CombinedListDao
    abstract fun changeLog(): ChangeLogDao
    abstract fun sync(): SyncDao

    companion object {
        fun build(context: Context, name: String? = "spice.db"): SpiceDatabase {
            val b = if (name == null) Room.inMemoryDatabaseBuilder(context, SpiceDatabase::class.java)
            else Room.databaseBuilder(context, SpiceDatabase::class.java, name)
            return b.addMigrations(MIGRATION_1_2).build()
        }

        /** v2: combined lists. */
        val MIGRATION_1_2 = object : androidx.room.migration.Migration(1, 2) {
            override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
                db.execSQL(
                    "CREATE TABLE IF NOT EXISTS `combined_lists` (`id` TEXT NOT NULL, `name` TEXT NOT NULL, " +
                        "`nameKey` TEXT NOT NULL, `sortKey` TEXT NOT NULL, `lists` TEXT NOT NULL, `createdAt` INTEGER NOT NULL, " +
                        "`updatedAt` TEXT NOT NULL, `deleted` INTEGER NOT NULL, PRIMARY KEY(`id`))",
                )
            }
        }

    }
}
