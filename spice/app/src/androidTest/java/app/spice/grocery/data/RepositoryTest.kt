package app.spice.grocery.data

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class RepositoryTest {
    private lateinit var db: SpiceDatabase
    private lateinit var repo: Repository
    private var now = 1_700_000_000_000L
    private val list = Seed.MAIN_LIST_ID
    private val hour = 3_600_000L

    @Before fun setUp() = runBlocking {
        db = SpiceDatabase.build(InstrumentationRegistry.getInstrumentation().targetContext, name = null)
        repo = Repository(db, Hlc("test") { now }) { now }
        repo.ensureSeeded()
        Unit
    }

    @After fun tearDown() = db.close()

    private suspend fun tab(state: ItemState) = repo.observeListItems(list).first().filter { it.item.state == state }

    @Test fun seedCreatesCategoriesCatalogueAndMainList() = runBlocking {
        assertEquals(12, repo.observeCategories().first().size)
        assertEquals("Groceries", repo.observeLists().first().single().name)
        assertEquals("Fridge & Freezer", repo.categoryFor("milk").name)
    }

    // ---- starter items added in a later catalogue version (Seed.added)

    private val souvlaki = Ids.seedId("catalog:${nameKey("Souvlaki bread")}")

    /** An install seeded before Souvlaki bread was in the starter catalogue. */
    private fun oldInstall() = db.openHelper.writableDatabase.execSQL("DELETE FROM catalog WHERE id = ?", arrayOf(souvlaki))

    private fun logged(id: String, field: String): Boolean =
        db.query("SELECT COUNT(*) FROM change_log WHERE rowId = ? AND field = ?", arrayOf(id, field)).use { it.moveToFirst(); it.getInt(0) > 0 }

    @Test fun newInstallHasLaterStarterItemsWithoutLoggingThem() = runBlocking {
        assertEquals(Seed.categoryId("bakery"), repo.catalogFor("souvlaki bread")?.categoryId)
        assertTrue(!logged(souvlaki, "name"))
    }

    @Test fun olderInstallGetsLaterStarterItemsOnceThroughTheChangeLog() = runBlocking {
        oldInstall()
        assertEquals(Seed.CATALOG_VERSION, repo.ensureSeeded(1))
        val c = repo.catalogFor("souvlaki bread")
        assertEquals(souvlaki, c?.id)
        assertEquals(Seed.categoryId("bakery"), c?.categoryId)
        assertTrue(logged(souvlaki, "name"))
    }

    @Test fun deletedStarterItemStaysDeleted() = runBlocking {
        repo.removeFromCatalog(souvlaki)
        repo.ensureSeeded(1)
        assertNull(repo.catalogFor("souvlaki bread"))
    }

    @Test fun starterItemYouAlreadyHaveIsNotDuplicated() = runBlocking {
        oldInstall()
        repo.addItem(list, ItemState.BUY, "souvlaki bread", merge = true)
        val mine = repo.catalogFor("souvlaki bread")!!.id
        repo.ensureSeeded(1)
        assertEquals(listOf(mine), repo.observeCatalog().first().filter { it.catalog.nameKey == "souvlaki bread" }.map { it.catalog.id })
    }

    @Test fun laterStarterItemInDeletedCategoryIsUncategorised() = runBlocking {
        oldInstall()
        repo.deleteCategory(Seed.categoryId("bakery"), null)
        repo.ensureSeeded(1)
        assertEquals(Seed.UNCATEGORIZED_ID, repo.catalogFor("souvlaki bread")?.categoryId)
    }

    @Test fun typedNameMatchingCatalogueUsesCanonicalNameAndCategory() = runBlocking {
        repo.addItem(list, ItemState.BUY, "  mILK ", merge = true)
        val i = tab(ItemState.BUY).single()
        assertEquals("Milk", i.item.name)
        assertEquals("Fridge & Freezer", i.category.name)
    }

    @Test fun unknownNameBecomesUncategorizedCatalogueEntry() = runBlocking {
        repo.addItem(list, ItemState.BUY, "Dragon Fruit", merge = true)
        assertEquals("Uncategorised", tab(ItemState.BUY).single().category.name)
        assertNotNull(repo.catalogFor("dragon fruit"))
    }

    @Test fun addingSameItemMergesQuantity() = runBlocking {
        repo.addItem(list, ItemState.BUY, "Flour", merge = true, amount = 1.0, unit = "kg")
        repo.addItem(list, ItemState.BUY, "Flour", merge = true, amount = 500.0, unit = "g")
        val i = tab(ItemState.BUY).single().item
        assertEquals(1.5, i.amount!!, 1e-9)
    }

    @Test fun swipeToCartAndUndo() = runBlocking {
        val (id, _) = repo.addItem(list, ItemState.BUY, "Eggs", merge = true)
        val undo = repo.moveItem(id, ItemState.CART)
        assertEquals(1, tab(ItemState.CART).size)
        repo.undo(undo)
        assertEquals(1, tab(ItemState.BUY).size)
        assertEquals(0, tab(ItemState.CART).size)
    }

    @Test fun sweepAfterInactivityBuysCartAndMovesNextToBuy() = runBlocking {
        val (a, _) = repo.addItem(list, ItemState.BUY, "Bread", merge = true)
        val (b, _) = repo.addItem(list, ItemState.BUY, "Coffee", merge = true)
        repo.moveItem(a, ItemState.CART)
        repo.moveItem(b, ItemState.NEXT)
        val cartAt = now
        now += 30 * 60_000L
        assertNotNull(repo.sweep(hour, autoClear = true)) // not yet due
        assertEquals(1, tab(ItemState.CART).size)
        now += 2 * hour
        assertNull(repo.sweep(hour, autoClear = true))
        assertEquals(0, tab(ItemState.CART).size)
        assertEquals(listOf("Coffee"), tab(ItemState.BUY).map { it.item.name })
        assertEquals(cartAt + hour, repo.catalogFor("bread")!!.lastBoughtAt) // back-dated
    }

    @Test fun dontAutoClearDisablesSweep() = runBlocking {
        val (a, _) = repo.addItem(list, ItemState.BUY, "Bread", merge = true)
        repo.moveItem(a, ItemState.CART)
        now += 5 * hour
        repo.sweep(hour, autoClear = false)
        assertEquals(1, tab(ItemState.CART).size)
    }

    @Test fun boughtLeavesTheListAndUndoBringsItBack() = runBlocking {
        val (a, _) = repo.addItem(list, ItemState.BUY, "Milk", merge = true)
        repo.moveItem(a, ItemState.CART)
        val before = repo.catalogFor("milk")!!.lastBoughtAt
        now += hour
        val undo = repo.markBought(a)
        assertEquals(0, tab(ItemState.CART).size)
        assertEquals(now, repo.catalogFor("milk")!!.lastBoughtAt)
        repo.undo(undo)
        assertEquals(1, tab(ItemState.CART).size)
        assertEquals(before, repo.catalogFor("milk")!!.lastBoughtAt)
    }

    /** A list someone shared read-only, as sync would store it. */
    private suspend fun sharedReadOnlyList(): String {
        val id = "shared-ro"
        db.lists().upsert(ShoppingList(id, "Family", "family", "a1", null, now, "", accountId = "uBob", remoteId = "l1", ownerName = "Bob", canWrite = false))
        return id
    }

    @Test fun combinedListsKeepTheirListsByServerReference() = runBlocking {
        val ro = sharedReadOnlyList()
        val mine = repo.createList("Hardware")
        val refs = listOf(ListRef(ListRef.SELF, list), ListRef("uBob", "l1"))
        val id = repo.createCombinedList("Family groceries", refs)
        val c = repo.observeCombinedLists().first().single()
        assertEquals(id, c.id)
        assertEquals(refs, c.refs)
        assertEquals(ListRef("uBob", "l1"), ListRef.of(db.lists().get(ro)!!))
        assertTrue(repo.combinedNameTaken("family GROCERIES"))
        repo.updateCombinedList(id, "Weekend", refs + ListRef(ListRef.SELF, mine))
        assertEquals(3, repo.observeCombinedLists().first().single().refs.size)
        // A deleted list, and one no longer shared, come out of it.
        repo.deleteList(mine, null)
        assertEquals(refs, repo.observeCombinedLists().first().single().refs)
        repo.dropFromCombined(listOf(ListRef("uBob", "l1")))
        assertEquals(listOf(ListRef(ListRef.SELF, list)), repo.observeCombinedLists().first().single().refs)
        repo.deleteCombinedList(id)
        assertTrue(repo.observeCombinedLists().first().isEmpty())
    }

    @Test fun allListsViewShowsEveryLiveList() = runBlocking {
        val other = repo.createList("Hardware")
        repo.addItem(list, ItemState.BUY, "Milk", merge = true)
        repo.addItem(other, ItemState.BUY, "Nails", merge = true)
        val gone = repo.createList("Old")
        repo.addItem(gone, ItemState.BUY, "Glue", merge = true)
        repo.deleteList(gone, null)
        assertEquals(listOf("Milk", "Nails"), repo.observeAllListItems().first().map { it.item.name }.sorted())
    }

    @Test fun movingInPlaceKeepsEachItemOnItsList() = runBlocking {
        val other = repo.createList("Hardware")
        val (a, _) = repo.addItem(list, ItemState.BUY, "Milk", merge = true)
        val (b, _) = repo.addItem(other, ItemState.BUY, "Nails", merge = true)
        repo.moveItemsInPlace(listOf(a, b), ItemState.CART)
        val moved = repo.observeAllListItems().first().associate { it.item.name to it.item }
        assertEquals(ItemState.CART, moved["Milk"]!!.state)
        assertEquals(list, moved["Milk"]!!.listId)
        assertEquals(other, moved["Nails"]!!.listId)
    }

    @Test fun sweepLeavesReadOnlyListsToTheirOwner() = runBlocking {
        val ro = sharedReadOnlyList()
        db.items().upsert(Item("i1", ro, ItemState.CART, "Bread", "bread", sortKey = "a", addedAt = now, stateChangedAt = now, createdAt = now, updatedAt = ""))
        db.lists().upsert(db.lists().get(ro)!!.copy(sideActivityAt = now))
        now += 5 * hour
        repo.sweep(hour, autoClear = true)
        assertEquals(ItemState.CART, db.items().get("i1")!!.state)
        assertEquals(false, db.items().get("i1")!!.deleted)
    }

    /** Deleting one bundle item must persist. */
    @Test fun deletingSingleBundleItemPersists() = runBlocking {
        val bundle = repo.createBundle("Pancakes")
        repo.addBundleItem(bundle, "Eggs", merge = true)
        val milk = repo.addBundleItem(bundle, "Milk", merge = true)
        repo.deleteBundleItem(milk)
        assertEquals(listOf("Eggs"), repo.bundleItems(bundle).map { it.name })
        assertTrue(db.bundles().getItem(milk)!!.deleted)
    }

    @Test fun categoryChangeAppliesToEveryItemWithThatName() = runBlocking {
        repo.addItem(list, ItemState.BUY, "Tomatoes", merge = true)
        val other = repo.addCategory("Salad", 14)
        repo.setCategoryForName("tomatoes", other)
        assertEquals("Salad", tab(ItemState.BUY).single().category.name)
    }

    @Test fun barcodeLinkAndLookup() = runBlocking {
        repo.linkBarcode("9300633000000", "EAN_13", "Vegemite")
        assertEquals("Vegemite", repo.lookupBarcode("9300633000000")!!.name)
        repo.linkBarcode("9300633000001", "EAN_13", "vegemite")
        val c = repo.catalogFor("Vegemite")!!
        assertEquals(2, repo.observeBarcodes(c.id).first().size)
    }

    @Test fun everyWriteIsLogged() = runBlocking {
        val before = repo.changeLogSize()
        repo.addItem(list, ItemState.BUY, "Apples", merge = true)
        assertTrue(repo.changeLogSize() > before)
    }

    /** A shared item spelled differently ("baz") shows in this person's own spelling and category ("BaZ"). */
    @Test fun itemsShowInYourOwnSpellingAndCategory() = runBlocking {
        val (mine, _) = repo.addItem(list, ItemState.BUY, "BaZ", merge = true)
        repo.setCategoryForName("BaZ", Seed.categoryId("drinks"))
        repo.deleteItem(mine)
        // As if it arrived on a shared list, added by someone who typed it differently.
        val theirs = db.items().get(mine)!!.copy(id = "shared-item-1", name = "baz", nameKey = nameKey(" baz "), deleted = false)
        db.items().upsert(theirs)
        val v = tab(ItemState.BUY).single()
        assertEquals("BaZ", v.name)
        assertEquals("the stored item keeps the spelling it was added with", "baz", v.item.name)
        assertEquals("Drinks", v.category.name)
    }
}
