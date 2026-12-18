package app.spice.grocery.ui.common

/**
 * Web addresses in free text (item notes): `http://`, `https://` and bare `www.` ones. A full stop, comma or the like
 * straight after an address is the sentence's, not the address's, as is a closing bracket with no opening one in it.
 * Kept in step with the web app's links.ts.
 */
object Links {
    /** [range] in the text; [url] is what to open (a bare `www.` address gets `https://`). */
    data class Link(val range: IntRange, val url: String) {
        /** The site, for showing in place of the whole address: `woolworths.com.au`. */
        val host: String get() = url.substringAfter("://").substringBefore('/').substringBefore('?').substringBefore('#')
            .substringAfterLast('@').substringBefore(':').lowercase().removePrefix("www.")
    }

    private val pattern = Regex("""(?i)\b(?:https?://|www\.)[^\s<>"]+""")
    private const val TRAILING = ".,;:!?'\"*"

    fun find(text: String): List<Link> = pattern.findAll(text).mapNotNull { m ->
        var s = m.value
        while (s.isNotEmpty()) {
            val last = s.last()
            s = when {
                last in TRAILING -> s.dropLast(1)
                last == ')' && s.count { it == '(' } < s.count { it == ')' } -> s.dropLast(1)
                last == ']' && s.count { it == '[' } < s.count { it == ']' } -> s.dropLast(1)
                else -> break
            }
        }
        val bare = s.substringAfter("://", s).removePrefix("www.").removePrefix("WWW.")
        if (bare.isEmpty() || bare.startsWith('/')) return@mapNotNull null
        val url = if (s.startsWith("www.", ignoreCase = true)) "https://$s" else s
        Link(m.range.first until m.range.first + s.length, url)
    }.toList()

    /** [text] with each address replaced by its site, for a one-line summary such as a list row. */
    fun shorten(text: String): String {
        val links = find(text)
        if (links.isEmpty()) return text
        val b = StringBuilder()
        var at = 0
        for (l in links) {
            b.append(text, at, l.range.first).append(l.host)
            at = l.range.last + 1
        }
        return b.append(text, at, text.length).toString()
    }
}
