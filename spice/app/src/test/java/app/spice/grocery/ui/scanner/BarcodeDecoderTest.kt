package app.spice.grocery.ui.scanner

import com.google.zxing.BarcodeFormat
import com.google.zxing.MultiFormatWriter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Frames are drawn with ZXing's own writers, the way the camera would see them. */
class BarcodeDecoderTest {
    private val decoder = BarcodeDecoder()

    /** A w×h luminance frame (with `pad` spare bytes per row, like a camera plane) showing the barcode. */
    private fun frame(text: String, format: BarcodeFormat, w: Int, h: Int, pad: Int = 0): Triple<ByteArray, Int, Int> {
        val m = MultiFormatWriter().encode(text, format, w, h)
        val stride = w + pad
        val y = ByteArray(stride * h) { 0x7f }
        for (r in 0 until h) for (c in 0 until w) y[r * stride + c] = if (m[c, r]) 0x10 else 0xF0.toByte()
        return Triple(y, stride, h)
    }

    /** The same frame turned on its side, as a level barcode looks to a portrait phone's landscape sensor. */
    private fun sideways(y: ByteArray, w: Int, h: Int): ByteArray {
        val out = ByteArray(w * h)
        for (r in 0 until h) for (c in 0 until w) out[(w - 1 - c) * h + r] = y[r * w + c]
        return out
    }

    @Test fun readsProductBarcodes() {
        for ((code, format) in listOf(
            "9300633000127" to BarcodeFormat.EAN_13, "96385074" to BarcodeFormat.EAN_8,
            "036000291452" to BarcodeFormat.UPC_A, "SPICE-128" to BarcodeFormat.CODE_128,
        )) {
            val (y, stride, h) = frame(code, format, 640, 200, pad = 32)
            assertEquals(BarcodeDecoder.Code(code, format.name), decoder.decode(y, 640, h, stride))
        }
    }

    @Test fun readsABarcodeOnItsSide() {
        val (y, _, h) = frame("9300633000127", BarcodeFormat.EAN_13, 640, 200)
        val turned = sideways(y, 640, h)
        assertEquals("9300633000127", decoder.decode(turned, h, 640)?.text)
    }

    @Test fun readsInviteQrCodes() {
        val link = "spice://join?server=https%3A%2F%2Fspice.example.net&code=ABCD-EFGH-JKLM-NPQR-STUV"
        val (y, stride, h) = frame(link, BarcodeFormat.QR_CODE, 400, 400)
        assertEquals(BarcodeDecoder.Code(link, "QR_CODE"), decoder.decode(y, 400, h, stride))
    }

    @Test fun blankFramesReadNothing() {
        assertNull(decoder.decode(ByteArray(640 * 480) { 0x40 }, 640, 480))
    }

    /**
     * An invite QR as `spice-server invite` draws it in a dark terminal (a 2-module white margin, then darkness),
     * photographed small and slightly soft inside a 640×480 frame: [px] pixels per module.
     */
    private fun terminalQr(link: String, px: Int, quiet: Int): ByteArray {
        val m = com.google.zxing.qrcode.encoder.Encoder.encode(link, com.google.zxing.qrcode.decoder.ErrorCorrectionLevel.M).matrix
        val (w, h) = 640 to 480
        val y = ByteArray(w * h) { 0x20 } // dark terminal
        val size = (m.width + 2 * quiet) * px
        val x0 = (w - size) / 2; val y0 = (h - size) / 2
        for (r in 0 until size) for (c in 0 until size) {
            val mr = r / px - quiet; val mc = c / px - quiet
            val dark = mr in 0 until m.height && mc in 0 until m.width && m.get(mc, mr).toInt() == 1
            y[(y0 + r) * w + x0 + c] = if (dark) 0x18 else 0xE8.toByte()
        }
        // Soften it a little, like a photo of a screen.
        val out = y.copyOf()
        for (r in 1 until h - 1) for (c in 1 until w - 1) {
            var sum = 0
            for (dr in -1..1) for (dc in -1..1) sum += y[(r + dr) * w + c + dc].toInt() and 0xFF
            out[r * w + c] = (sum / 9).toByte()
        }
        return out
    }

    @Test fun readsATerminalInviteQr() {
        val link = "spice://join?server=https%3A%2F%2Fspice.home.dandy.stream&code=ABCD-EFGH-JKLM-NPQR-STUV"
        for (px in listOf(3, 4, 6)) for (quiet in listOf(2, 4)) {
            assertEquals("$px px per module, $quiet-module margin", link, decoder.decode(terminalQr(link, px, quiet), 640, 480)?.text)
        }
    }
}
