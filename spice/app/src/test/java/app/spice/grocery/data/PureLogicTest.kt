package app.spice.grocery.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FractionalIndexTest {
    @Test fun firstKey() = assertEquals("a0", FractionalIndex.between(null, null))

    @Test fun keysStayOrderedUnderRepeatedPrepend() {
        var first = FractionalIndex.between(null, null)
        repeat(500) {
            val k = FractionalIndex.between(null, first)
            assertTrue("$k < $first", k < first)
            first = k
        }
        assertTrue("prepend keys stay short: $first", first.length < 10)
    }

    @Test fun keysStayOrderedUnderRepeatedInsertBetween() {
        var a = "a0"; val b = "a1"
        repeat(200) {
            val k = FractionalIndex.between(a, b)
            assertTrue(k > a && k < b)
            a = k
        }
    }

    @Test fun sequenceIsAscending() {
        val s = FractionalIndex.sequence(100)
        assertEquals(s.sorted(), s)
        assertEquals(100, s.toSet().size)
    }
}

class HlcTest {
    @Test fun monotonicWithStuckClock() {
        val h = Hlc("dev", clock = { 1000L })
        val a = h.now(); val b = h.now(); val c = h.now()
        assertTrue(a < b && b < c)
    }

    @Test fun monotonicWhenClockGoesBackwards() {
        var t = 5000L
        val h = Hlc("dev", clock = { t })
        val a = h.now(); t = 1000L
        val b = h.now()
        assertTrue(a < b)
    }

    @Test fun receiveAdvancesPastRemote() {
        val h = Hlc("a", clock = { 1000L })
        h.receive(Hlc.encode(9000L, 3, "b"))
        assertTrue(h.now() > Hlc.encode(9000L, 3, "b"))
    }
}

class IdsTest {
    @Test fun seedIdsAreDeterministic() {
        assertEquals(Ids.seedId("catalog:milk"), Ids.seedId("catalog:milk"))
        assertNotEquals(Ids.seedId("catalog:milk"), Ids.seedId("catalog:eggs"))
    }

    @Test fun newIdsAreUuidV7() {
        val id = Ids.newId()
        assertEquals('7', id[14])
    }
}

class UnitsTest {
    @Test fun mergeConvertsWithinKind() {
        assertEquals(1.5, Units.mergeInto(1.0, "kg", 500.0, "g")!!, 1e-9)
        assertEquals(2.0, Units.mergeInto(null, Units.UNIT, null, Units.UNIT)!!, 1e-9)
    }

    @Test fun mergeRefusesDifferentKinds() = assertNull(Units.mergeInto(1.0, "kg", 1.0, "l"))

    @Test fun describe() {
        assertEquals("", Units.describe(null, Units.UNIT))
        assertEquals("100 g", Units.describe(100.0, "g"))
        assertEquals("1.25 L", Units.describe(1.25, "l"))
        assertEquals("×3", Units.describe(3.0, Units.UNIT))
    }

    @Test fun nameKeyNormalises() = assertEquals("bags chips", nameKey("  Bags   Chips "))
}

class SeedTest {
    @Test fun catalogueHasNoDuplicateNames() {
        assertEquals(Seed.catalog.size, Seed.catalog.map { nameKey(it.second) }.toSet().size)
        assertTrue(Seed.catalog.size > 320)
    }
}

/** Combined lists: references to lists, and the notice when a shared list goes. */
class CombinedListTest {
    @Test fun noLongerSharedNamesOneListOrSeveral() {
        assertEquals("Family (Bob) is no longer shared with you", app.spice.grocery.sync.noLongerShared(listOf("Family (Bob)")))
        assertEquals("A (Bob), B (Bob) and C (Sue) are no longer shared with you",
            app.spice.grocery.sync.noLongerShared(listOf("A (Bob)", "B (Bob)", "C (Sue)")))
    }

    @Test fun listRefsRoundTripAndIgnoreJunk() {
        val refs = listOf(ListRef(ListRef.SELF, "l1"), ListRef("uBob", "l2"))
        assertEquals(refs, ListRef.decode(ListRef.encode(refs)))
        assertEquals(emptyList<ListRef>(), ListRef.decode("not json"))
        assertEquals(listOf(ListRef("a", "b")), ListRef.decode("""[{"accountId":"a","listId":"b"},{"listId":"x"},3]"""))
    }
}
