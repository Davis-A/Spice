package app.spice.grocery.data

/**
 * Fractional indexing (after rocicorp/fractional-indexing): string sort keys such that a key can always be
 * generated between any two others, so reordering rewrites only the moved row.
 * Keys compare with plain String ordering (ASCII), which matches base-62 digit order "0-9A-Za-z".
 */
object FractionalIndex {
    private const val DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
    private const val INTEGER_ZERO = "a0"
    private val SMALLEST_INTEGER = "A" + "0".repeat(26)

    fun between(a: String?, b: String?): String {
        if (a != null && b != null) require(a < b) { "$a >= $b" }
        if (a == null && b == null) return INTEGER_ZERO
        if (a == null) {
            val ib = integerPart(b!!)
            val fb = b.substring(ib.length)
            if (ib == SMALLEST_INTEGER) return ib + midpoint("", fb)
            if (ib < b) return ib
            return decrementInteger(ib) ?: error("cannot decrement any more")
        }
        if (b == null) {
            val ia = integerPart(a)
            val fa = a.substring(ia.length)
            val i = incrementInteger(ia)
            return i ?: (ia + midpoint(fa, null))
        }
        val ia = integerPart(a)
        val fa = a.substring(ia.length)
        val ib = integerPart(b)
        val fb = b.substring(ib.length)
        if (ia == ib) return ia + midpoint(fa, fb)
        val i = incrementInteger(ia) ?: error("cannot increment any more")
        return if (i < b) i else ia + midpoint(fa, null)
    }

    /** Keys for n items in order, starting after [after]. */
    fun sequence(n: Int, after: String? = null): List<String> {
        val out = ArrayList<String>(n)
        var prev = after
        repeat(n) { prev = between(prev, null); out.add(prev!!) }
        return out
    }

    private fun midpoint(a: String, b: String?): String {
        if (b != null) {
            var n = 0
            while ((a.getOrElse(n) { '0' }) == b[n]) n++
            if (n > 0) return b.substring(0, n) + midpoint(a.drop(n), b.substring(n))
        }
        val digitA = if (a.isNotEmpty()) DIGITS.indexOf(a[0]) else 0
        val digitB = if (b != null) DIGITS.indexOf(b[0]) else DIGITS.length
        return if (digitB - digitA > 1) {
            DIGITS[Math.round(0.5 * (digitA + digitB)).toInt()].toString()
        } else if (b != null && b.length > 1) {
            b.substring(0, 1)
        } else {
            DIGITS[digitA] + midpoint(a.drop(1), null)
        }
    }

    private fun integerLength(head: Char): Int = when (head) {
        in 'a'..'z' -> head - 'a' + 2
        in 'A'..'Z' -> 'Z' - head + 2
        else -> error("invalid order key head: $head")
    }

    private fun integerPart(key: String): String {
        val len = integerLength(key[0])
        require(len <= key.length) { "invalid order key: $key" }
        return key.substring(0, len)
    }

    private fun incrementInteger(x: String): String? {
        val head = x[0]
        val digs = x.substring(1).toCharArray().toMutableList()
        var carry = true
        var i = digs.size - 1
        while (carry && i >= 0) {
            val d = DIGITS.indexOf(digs[i]) + 1
            if (d == DIGITS.length) digs[i] = '0' else { digs[i] = DIGITS[d]; carry = false }
            i--
        }
        if (carry) {
            if (head == 'Z') return "a0"
            if (head == 'z') return null
            val h = head + 1
            if (h > 'a') digs.add('0') else digs.removeAt(digs.size - 1)
            return h + digs.joinToString("")
        }
        return head + digs.joinToString("")
    }

    private fun decrementInteger(x: String): String? {
        val head = x[0]
        val digs = x.substring(1).toCharArray().toMutableList()
        var borrow = true
        var i = digs.size - 1
        while (borrow && i >= 0) {
            val d = DIGITS.indexOf(digs[i]) - 1
            if (d == -1) digs[i] = DIGITS.last() else { digs[i] = DIGITS[d]; borrow = false }
            i--
        }
        if (borrow) {
            if (head == 'a') return "Z" + DIGITS.last()
            if (head == 'A') return null
            val h = head - 1
            if (h < 'Z') digs.add(DIGITS.last()) else digs.removeAt(digs.size - 1)
            return h + digs.joinToString("")
        }
        return head + digs.joinToString("")
    }
}
