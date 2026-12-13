package app.spice.grocery.sync

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.spice.grocery.data.Hlc
import app.spice.grocery.data.ItemState
import app.spice.grocery.data.Repository
import app.spice.grocery.data.Seed
import app.spice.grocery.data.SpiceDatabase
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Three "phones" (in-memory databases) against a real spice-server. Run with
 * `server/run-android-sync-test.sh`, which starts a server and passes fresh users' tokens:
 * -e syncServer http://10.0.2.2:8787 -e aliceToken … -e bobToken …
 */
@RunWith(AndroidJUnit4::class)
class SyncEndToEndTest {
    private val args = InstrumentationRegistry.getArguments()
    private val server: String? = args.getString("syncServer")
    private val ctx = InstrumentationRegistry.getInstrumentation().targetContext

    inner class Phone(token: String, val device: String) {
        val db = SpiceDatabase.build(ctx, name = null)
        val hlc = Hlc(device)
        val repo = Repository(db, hlc)
        val client = JmapClient(server!!, token)
        val engine = SyncEngine(db, client, hlc)
        suspend fun sync() = engine.sync().also { assertEquals("sync problems", emptyList<String>(), it.problems) }
        suspend fun items(listId: String = Seed.MAIN_LIST_ID) = repo.observeListItems(listId).first().map { it.item }
        suspend fun item(name: String, listId: String = Seed.MAIN_LIST_ID) = items(listId).let { all ->
            all.singleOrNull { it.name == name } ?: error("$device: no single $name in ${all.map { "${it.name}/${it.state}" }}; " +
                "lists ${repo.observeLists().first().map { it.displayName }}")
        }
    }

    private lateinit var alice1: Phone
    private lateinit var alice2: Phone
    private lateinit var bob: Phone

    @Before fun setUp() = runBlocking {
        assumeTrue("needs -e syncServer", server != null)
        alice1 = Phone(args.getString("aliceToken")!!, "alice-1")
        alice2 = Phone(args.getString("aliceToken")!!, "alice-2")
        bob = Phone(args.getString("bobToken")!!, "bob")
        listOf(alice1, alice2, bob).forEach { it.repo.ensureSeeded() }
    }

    @After fun tearDown() {
        if (server != null) listOf(alice1, alice2, bob).forEach { it.db.close() }
    }

    @Test fun twoPhonesOneSharedListOneConflict() = runBlocking {
        // 1. Alice's first phone uploads everything; her second phone merges with it instead of duplicating.
        alice1.repo.addItem(Seed.MAIN_LIST_ID, ItemState.BUY, "Milk", merge = true)
        alice1.repo.addItem(Seed.MAIN_LIST_ID, ItemState.BUY, "Bananas", merge = true)
        alice1.repo.addCategory("Party", 5)
        alice1.sync()
        alice2.repo.addItem(Seed.MAIN_LIST_ID, ItemState.BUY, "Coffee", merge = true)
        alice2.sync()
        alice1.sync()
        for (p in listOf(alice1, alice2)) {
            assertEquals(setOf("Milk", "Bananas", "Coffee"), p.items().map { it.name }.toSet())
            assertEquals(1, p.repo.observeLists().first().size)
            assertEquals(13, p.repo.observeCategories().first().size)
        }
        assertEquals(0, alice1.db.changeLog().count())

        // 2. Different fields edited on each phone both survive.
        alice1.repo.updateItem(alice1.item("Milk").id) { it.copy(notes = "lactose free") }
        alice2.repo.updateItem(alice2.item("Milk").id) { it.copy(amount = 2.0) }
        alice1.sync(); alice2.sync(); alice1.sync()
        for (p in listOf(alice1, alice2)) {
            assertEquals("lactose free", p.item("Milk").notes)
            assertEquals(2.0, p.item("Milk").amount!!, 0.0)
        }

        // 3. The cart beats a stale delete: phone 1 puts Bananas in the cart, phone 2 (not yet synced) deletes them.
        alice1.repo.moveItem(alice1.item("Bananas").id, ItemState.CART)
        alice2.repo.deleteItem(alice2.item("Bananas").id)
        alice1.sync(); alice2.sync()
        for (p in listOf(alice1, alice2)) assertEquals(ItemState.CART, p.item("Bananas").state)

        // 4. Alice shares her Groceries list with Bob (over JMAP), and Bob sees it beside his own.
        val bobAccount = bob.client.session().primary
        val aliceAccount = alice1.client.session().primary
        val r = alice1.client.call(listOf(Call("ShoppingList/set", buildJsonObject {
            put("accountId", aliceAccount)
            put("update", buildJsonObject {
                put(Seed.MAIN_LIST_ID, buildJsonObject { put("shareWith/$bobAccount", buildJsonObject { put("mayRead", true); put("mayWrite", true) }) })
            })
        }, "s")))
        assertTrue(r.single().args.toString(), r.single().args["updated"].toString().contains(Seed.MAIN_LIST_ID))
        bob.sync()
        val bobLists = bob.repo.observeLists().first()
        assertEquals(2, bobLists.size)
        val shared = bobLists.single { it.isShared }
        assertEquals("Groceries (alice)", shared.displayName)
        assertFalse("shared lists get their own local id", shared.id == Seed.MAIN_LIST_ID)
        assertEquals(setOf("Milk", "Bananas", "Coffee"), bob.items(shared.id).map { it.name }.toSet())

        // 5. Bob adds to and ticks off the shared list; Alice sees it.
        bob.repo.addItem(shared.id, ItemState.BUY, "Bread", merge = true)
        bob.repo.moveItem(bob.item("Coffee", shared.id).id, ItemState.CART)
        bob.sync()
        alice1.sync()
        assertEquals(ItemState.BUY, alice1.item("Bread").state)
        assertEquals(ItemState.CART, alice1.item("Coffee").state)
        assertTrue("Bob's own list stays his", bob.items(Seed.MAIN_LIST_ID).isEmpty())

        // 6. Alice stops sharing: the list disappears from Bob's phone.
        alice1.client.call(listOf(Call("ShoppingList/set", buildJsonObject {
            put("accountId", aliceAccount)
            put("update", buildJsonObject { put(Seed.MAIN_LIST_ID, buildJsonObject { put("shareWith", JsonPrimitive(null as String?)) }) })
        }, "u")))
        bob.client.session(refresh = true)
        bob.sync()
        assertEquals(1, bob.repo.observeLists().first().size)
    }
}
