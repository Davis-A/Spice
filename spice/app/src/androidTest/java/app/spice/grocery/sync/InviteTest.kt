package app.spice.grocery.sync

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

/** Invite links in every form (Invite uses android.net.Uri, so this runs on a device). */
@RunWith(AndroidJUnit4::class)
class InviteTest {
    @Test fun sharedServerLink() {
        val i = Invite.parse("Join me: https://spice.example.net/join?code=ABCD-EFGH&group=1.")!!
        assertEquals(Invite("https://spice.example.net", "ABCD-EFGH", true), i)
        assertEquals("https://example.net/spice", Invite.parse("https://example.net/spice/join?code=X1")!!.server)
    }

    @Test fun appAndWebAppLinks() {
        assertEquals(Invite("https://s.example", "AB"), Invite.parse("spice://join?server=https%3A%2F%2Fs.example&code=AB"))
        assertEquals(
            Invite("https://s.example", "AB", true),
            Invite.parse("https://me.github.io/Spice/?server=https%3A%2F%2Fs.example&code=AB&group=1"),
        )
    }

    @Test fun otherLinksAreIgnored() {
        assertNull(Invite.parse("https://example.net/other?code=1"))
        assertNull(Invite.parse("no link here"))
    }
}
