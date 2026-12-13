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
    ],
    version = 1,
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
    abstract fun changeLog(): ChangeLogDao
    abstract fun sync(): SyncDao

    companion object {
        fun build(context: Context, name: String? = "spice.db"): SpiceDatabase {
            val b = if (name == null) Room.inMemoryDatabaseBuilder(context, SpiceDatabase::class.java)
            else Room.databaseBuilder(context, SpiceDatabase::class.java, name)
            return b.build()
        }

    }
}
