package app.spice.grocery.data

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

@Dao
interface ListDao {
    @Query("SELECT * FROM lists WHERE deleted = 0 ORDER BY sortKey, nameKey")
    fun observe(): Flow<List<ShoppingList>>

    @Query("SELECT * FROM lists WHERE deleted = 0 ORDER BY sortKey, nameKey")
    suspend fun all(): List<ShoppingList>

    @Query("SELECT * FROM lists WHERE id = :id")
    suspend fun get(id: String): ShoppingList?

    @Upsert suspend fun upsert(list: ShoppingList)
    @Upsert suspend fun upsertAll(lists: List<ShoppingList>)

    @Query("SELECT id FROM lists") suspend fun allIds(): List<String>
    @Query("SELECT * FROM lists WHERE accountId = :accountId AND remoteId = :remoteId LIMIT 1")
    suspend fun byRemote(accountId: String, remoteId: String): ShoppingList?
    @Query("SELECT * FROM lists WHERE accountId IS NOT NULL") suspend fun shared(): List<ShoppingList>
    @Query("DELETE FROM lists WHERE id = :id") suspend fun purge(id: String)
}

@Dao
interface CategoryDao {
    @Query("SELECT * FROM categories WHERE deleted = 0 ORDER BY sortKey")
    fun observe(): Flow<List<Category>>

    @Query("SELECT * FROM categories WHERE deleted = 0 ORDER BY sortKey")
    suspend fun all(): List<Category>

    @Query("SELECT * FROM categories WHERE id = :id")
    suspend fun get(id: String): Category?

    @Upsert suspend fun upsert(c: Category)
    @Insert(onConflict = OnConflictStrategy.IGNORE) suspend fun insertIgnore(c: List<Category>)
    @Query("SELECT id FROM categories") suspend fun allIds(): List<String>
}

@Dao
interface CatalogDao {
    @Query("SELECT * FROM catalog WHERE deleted = 0")
    fun observe(): Flow<List<CatalogItem>>

    @Query("SELECT * FROM catalog WHERE deleted = 0 AND nameKey = :key LIMIT 1")
    suspend fun byKey(key: String): CatalogItem?

    @Query("SELECT * FROM catalog WHERE id = :id")
    suspend fun get(id: String): CatalogItem?

    @Query("SELECT * FROM catalog WHERE deleted = 0 AND categoryId = :categoryId")
    suspend fun inCategory(categoryId: String): List<CatalogItem>

    @Query("SELECT * FROM catalog WHERE deleted = 0 AND lastBoughtAt IS NOT NULL ORDER BY lastBoughtAt DESC, name LIMIT :limit")
    fun observeRecentlyBought(limit: Int): Flow<List<CatalogItem>>

    @Upsert suspend fun upsert(c: CatalogItem)
    @Insert(onConflict = OnConflictStrategy.IGNORE) suspend fun insertIgnore(c: List<CatalogItem>)
    @Query("SELECT id FROM catalog") suspend fun allIds(): List<String>
}

@Dao
interface BarcodeDao {
    @Query("SELECT * FROM barcodes WHERE deleted = 0 AND code = :code LIMIT 1")
    suspend fun byCode(code: String): Barcode?

    @Query("SELECT * FROM barcodes WHERE deleted = 0 AND catalogItemId = :catalogItemId ORDER BY createdAt")
    fun observeFor(catalogItemId: String): Flow<List<Barcode>>

    @Query("SELECT * FROM barcodes WHERE id = :id")
    suspend fun get(id: String): Barcode?

    @Upsert suspend fun upsert(b: Barcode)
    @Query("SELECT id FROM barcodes") suspend fun allIds(): List<String>
}

@Dao
interface ItemDao {
    @Query("SELECT * FROM items WHERE deleted = 0 AND listId = :listId")
    fun observeList(listId: String): Flow<List<Item>>

    /** Items on every live list (the All lists view). */
    @Query("SELECT items.* FROM items JOIN lists ON lists.id = items.listId WHERE items.deleted = 0 AND lists.deleted = 0")
    fun observeAllLists(): Flow<List<Item>>

    @Query("SELECT * FROM items WHERE deleted = 0 AND listId = :listId AND state = :state")
    suspend fun inState(listId: String, state: ItemState): List<Item>

    @Query("SELECT * FROM items WHERE deleted = 0 AND state = :state")
    suspend fun allInState(state: ItemState): List<Item>

    @Query("SELECT * FROM items WHERE deleted = 0 AND listId = :listId AND state = :state AND nameKey = :key")
    suspend fun findSame(listId: String, state: ItemState, key: String): List<Item>

    @Query("SELECT * FROM items WHERE deleted = 0 AND nameKey = :key")
    suspend fun allWithName(key: String): List<Item>

    @Query("SELECT * FROM items WHERE deleted = 0 AND listId = :listId")
    suspend fun allInList(listId: String): List<Item>

    @Query("SELECT COUNT(*) FROM items WHERE deleted = 0 AND listId = :listId")
    fun observeCount(listId: String): Flow<Int>

    @Query("SELECT listId, COUNT(*) AS n FROM items WHERE deleted = 0 AND state = 'BUY' GROUP BY listId")
    fun observeBuyCounts(): Flow<List<ListCount>>

    @Query("SELECT * FROM items WHERE id = :id")
    suspend fun get(id: String): Item?

    @Query("SELECT * FROM items WHERE id = :id")
    fun observe(id: String): Flow<Item?>

    @Upsert suspend fun upsert(i: Item)
    @Upsert suspend fun upsertAll(i: List<Item>)
    @Query("SELECT items.id FROM items JOIN lists ON lists.id = items.listId WHERE lists.accountId IS NULL")
    suspend fun ownIds(): List<String>
    @Query("SELECT id FROM items WHERE listId = :listId") suspend fun idsInListIncludingDeleted(listId: String): List<String>
    @Query("DELETE FROM items WHERE listId = :listId") suspend fun purgeList(listId: String)
}

data class ListCount(val listId: String, val n: Int)

@Dao
interface CombinedListDao {
    @Query("SELECT * FROM combined_lists WHERE deleted = 0 ORDER BY sortKey, nameKey")
    fun observe(): Flow<List<CombinedList>>

    @Query("SELECT * FROM combined_lists WHERE deleted = 0 ORDER BY sortKey, nameKey")
    suspend fun all(): List<CombinedList>

    @Query("SELECT * FROM combined_lists WHERE id = :id")
    suspend fun get(id: String): CombinedList?

    @Query("SELECT id FROM combined_lists")
    suspend fun allIds(): List<String>

    @Upsert suspend fun upsert(c: CombinedList)
}

@Dao
interface BundleDao {
    @Query("SELECT * FROM bundles WHERE deleted = 0 ORDER BY sortKey")
    fun observe(): Flow<List<Bundle>>

    @Query("SELECT * FROM bundles WHERE deleted = 0 ORDER BY sortKey")
    suspend fun all(): List<Bundle>

    @Query("SELECT * FROM bundles WHERE id = :id")
    suspend fun get(id: String): Bundle?

    @Query("SELECT * FROM bundles WHERE id = :id")
    fun observeOne(id: String): Flow<Bundle?>

    @Query("SELECT * FROM bundle_items WHERE deleted = 0 AND bundleId = :bundleId")
    fun observeItems(bundleId: String): Flow<List<BundleItem>>

    @Query("SELECT * FROM bundle_items WHERE deleted = 0 AND bundleId = :bundleId")
    suspend fun items(bundleId: String): List<BundleItem>

    @Query("SELECT * FROM bundle_items WHERE deleted = 0")
    fun observeAllItems(): Flow<List<BundleItem>>

    @Query("SELECT * FROM bundle_items WHERE id = :id")
    suspend fun getItem(id: String): BundleItem?

    @Query("SELECT * FROM bundle_items WHERE id = :id")
    fun observeItem(id: String): Flow<BundleItem?>

    @Query("SELECT * FROM bundle_items WHERE deleted = 0 AND bundleId = :bundleId AND nameKey = :key")
    suspend fun findSame(bundleId: String, key: String): List<BundleItem>

    @Upsert suspend fun upsert(b: Bundle)
    @Upsert suspend fun upsertItem(i: BundleItem)
    @Query("SELECT id FROM bundles") suspend fun allIds(): List<String>
    @Query("SELECT id FROM bundle_items") suspend fun allItemIds(): List<String>
}

@Dao
interface ChangeLogDao {
    @Query("DELETE FROM change_log WHERE entity = :entity AND rowId = :rowId AND field = :field")
    suspend fun compact(entity: String, rowId: String, field: String)

    @Insert suspend fun insert(e: ChangeLogEntry)

    @Query("SELECT COUNT(*) FROM change_log")
    suspend fun count(): Int

    // ---- used by sync (SYNC.md, "The outbox")
    @Query("SELECT * FROM change_log ORDER BY seq") suspend fun all(): List<ChangeLogEntry>
    @Query("SELECT field FROM change_log WHERE entity = :entity AND rowId = :rowId")
    suspend fun pendingFields(entity: String, rowId: String): List<String>
    @Query("DELETE FROM change_log WHERE entity = :entity AND rowId = :rowId AND seq <= :upTo")
    suspend fun clear(entity: String, rowId: String, upTo: Long = Long.MAX_VALUE)
    @Query("SELECT MAX(seq) FROM change_log") fun observeLatest(): Flow<Long?>
    @Query("SELECT COUNT(*) FROM change_log") fun observeCount(): Flow<Int>
}

@Dao
interface SyncDao {
    @Query("SELECT * FROM sync_rows WHERE entity = :entity AND id = :id") suspend fun row(entity: String, id: String): SyncRow?
    @Upsert suspend fun putRow(r: SyncRow)
    @Query("DELETE FROM sync_rows WHERE entity = :entity AND id = :id") suspend fun deleteRow(entity: String, id: String)
    @Query("SELECT id FROM sync_rows WHERE entity = :entity AND accountId = :accountId")
    suspend fun rowIds(entity: String, accountId: String): List<String>
    @Query("DELETE FROM sync_rows WHERE accountId = :accountId") suspend fun deleteRowsFor(accountId: String)
    @Query("SELECT state FROM sync_state WHERE accountId = :accountId AND type = :type")
    suspend fun state(accountId: String, type: String): String?
    @Upsert suspend fun putState(s: SyncState)
    @Query("DELETE FROM sync_state WHERE accountId = :accountId") suspend fun deleteStatesFor(accountId: String)
    @Query("DELETE FROM sync_state") suspend fun clearStates()
    @Query("DELETE FROM sync_rows") suspend fun clearRows()
}
