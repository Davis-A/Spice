package app.spice.grocery.ui.common

import org.junit.Assert.assertEquals
import org.junit.Test

class LinksTest {
    private fun urls(text: String) = Links.find(text).map { it.url }
    private fun spans(text: String) = Links.find(text).map { text.substring(it.range) }

    @Test fun findsHttpHttpsAndWww() {
        assertEquals(
            listOf("https://www.woolworths.com.au/shop/productdetails/1234/souvlaki-bread", "http://coles.com.au/x", "https://www.aldi.com.au"),
            urls("Woolies https://www.woolworths.com.au/shop/productdetails/1234/souvlaki-bread or http://coles.com.au/x or www.aldi.com.au"),
        )
    }

    @Test fun sentencePunctuationAfterAnAddressIsNotPartOfIt() {
        assertEquals(listOf("https://a.com/x"), spans("See https://a.com/x."))
        assertEquals(listOf("https://a.com/x"), spans("(https://a.com/x), then"))
        assertEquals(listOf("https://a.com/x"), spans("\"https://a.com/x\"!"))
        assertEquals(listOf("https://en.wikipedia.org/wiki/Pita_(bread)"), spans("(https://en.wikipedia.org/wiki/Pita_(bread))"))
        assertEquals(listOf("https://a.com/?q=1&b=2#top"), spans("https://a.com/?q=1&b=2#top"))
    }

    @Test fun notAddresses() {
        assertEquals(emptyList<String>(), urls("2 packs, the soft ones. e.g. www. or https:// or ftp://x.com"))
        assertEquals(emptyList<String>(), urls("mailto:a@b.com wwwx.com"))
    }

    @Test fun hostIsTheSite() {
        assertEquals(listOf("woolworths.com.au", "coles.com.au", "shop.example.com"),
            Links.find("https://www.woolworths.com.au/a WWW.Coles.com.au http://u:p@shop.example.com:8080/x").map { it.host })
    }

    @Test fun shortenShowsJustTheSite() {
        assertEquals("the soft ones woolworths.com.au, or coles.com.au.",
            Links.shorten("the soft ones https://www.woolworths.com.au/shop/productdetails/1234/x, or https://www.coles.com.au/product/y."))
        assertEquals("no links here", Links.shorten("no links here"))
        assertEquals("1 pack - woolworths.com.au", itemSubtitle("1 pack", "https://www.woolworths.com.au/shop/1"))
    }
}
