package app.spice.grocery.data

import java.util.UUID

/**
 * Hybrid logical clock. Encoded as a fixed-width string so plain string comparison orders it:
 * "<15-digit wall ms>-<5-digit counter>-<device id>".
 */
class Hlc(private val deviceId: String, private val clock: () -> Long = System::currentTimeMillis) {
    private var lastMs = 0L
    private var counter = 0

    @Synchronized
    fun now(): String {
        val wall = clock()
        if (wall > lastMs) {
            lastMs = wall
            counter = 0
        } else {
            counter++
        }
        return encode(lastMs, counter, deviceId)
    }

    /** Merge a remote timestamp (for future sync). */
    @Synchronized
    fun receive(remote: String) {
        val (ms, c) = decode(remote)
        val wall = clock()
        when {
            wall > lastMs && wall > ms -> { lastMs = wall; counter = 0 }
            ms > lastMs -> { lastMs = ms; counter = c + 1 }
            ms == lastMs -> counter = maxOf(counter, c) + 1
            else -> counter++
        }
    }

    companion object {
        fun encode(ms: Long, counter: Int, device: String) =
            "%015d-%05d-%s".format(ms, counter, device)

        fun decode(s: String): Pair<Long, Int> {
            val parts = s.split('-')
            return parts[0].toLong() to parts[1].toInt()
        }
    }
}

object Ids {
    /** UUIDv7: time-ordered random id for user-created rows. */
    fun newId(nowMs: Long = System.currentTimeMillis()): String {
        val rnd = java.security.SecureRandom()
        val bytes = ByteArray(16).also { rnd.nextBytes(it) }
        for (i in 0 until 6) bytes[i] = (nowMs ushr (8 * (5 - i))).toByte()
        bytes[6] = ((bytes[6].toInt() and 0x0f) or 0x70).toByte()
        bytes[8] = ((bytes[8].toInt() and 0x3f) or 0x80).toByte()
        return toUuid(bytes).toString()
    }

    private val SEED_NAMESPACE: UUID = UUID.fromString("5b1c3d2e-8f4a-4c6b-9d7e-0a1b2c3d4e5f")

    /** UUIDv5 for seed rows so fresh installs agree on ids. */
    fun seedId(key: String): String {
        val md = java.security.MessageDigest.getInstance("SHA-1")
        val ns = SEED_NAMESPACE
        val nsBytes = java.nio.ByteBuffer.allocate(16).putLong(ns.mostSignificantBits).putLong(ns.leastSignificantBits).array()
        md.update(nsBytes)
        md.update(key.toByteArray(Charsets.UTF_8))
        val hash = md.digest().copyOf(16)
        hash[6] = ((hash[6].toInt() and 0x0f) or 0x50).toByte()
        hash[8] = ((hash[8].toInt() and 0x3f) or 0x80).toByte()
        return toUuid(hash).toString()
    }

    private fun toUuid(b: ByteArray): UUID {
        val bb = java.nio.ByteBuffer.wrap(b)
        return UUID(bb.long, bb.long)
    }
}

/** Lower-case, trim and collapse whitespace: the identity of a name. */
fun nameKey(name: String): String = normalizeName(name).lowercase()

fun normalizeName(name: String): String = name.trim().replace(Regex("\\s+"), " ")
