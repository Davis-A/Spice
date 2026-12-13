package app.spice.grocery.ui.scanner

import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.LuminanceSource
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer

/**
 * Reads product barcodes and invite QR codes from a camera frame's luminance (Y) plane, using ZXing.
 * Not thread-safe: use one per analysis thread.
 */
class BarcodeDecoder {
    data class Code(val text: String, val format: String)

    private val reader = MultiFormatReader().apply {
        setHints(
            mapOf(
                DecodeHintType.POSSIBLE_FORMATS to listOf(
                    BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E,
                    BarcodeFormat.CODE_128, BarcodeFormat.QR_CODE,
                ),
                DecodeHintType.TRY_HARDER to true,
                // Light-on-dark codes too (a QR code shown in a dark-themed app or terminal).
                DecodeHintType.ALSO_INVERTED to true,
            ),
        )
    }

    /**
     * [y] holds [height] rows of [stride] bytes, of which the first [width] are the image. Tries the frame as it is,
     * then turned 90°: the camera's frames are landscape, so a barcode held level in portrait arrives on its side.
     * Format names match the ones stored with barcodes ("EAN_13", "QR_CODE", ...).
     */
    fun decode(y: ByteArray, width: Int, height: Int, stride: Int = width): Code? =
        attempt(PlanarYUVLuminanceSource(y, stride, height, 0, 0, width, height, false))
            ?: attempt(PlanarYUVLuminanceSource(rotate(y, width, height, stride), height, width, 0, 0, height, width, false))

    private fun attempt(source: LuminanceSource): Code? = try {
        val r = reader.decodeWithState(BinaryBitmap(HybridBinarizer(source)))
        r.text?.takeIf { it.isNotBlank() }?.let { Code(it, r.barcodeFormat.name) }
    } catch (_: ReaderException) {
        null
    } finally {
        reader.reset()
    }

    /** Rotate 90° clockwise into a tightly packed height × width buffer. */
    private fun rotate(y: ByteArray, w: Int, h: Int, stride: Int): ByteArray {
        val out = ByteArray(w * h)
        for (row in 0 until h) {
            val base = row * stride
            val col0 = h - 1 - row
            for (col in 0 until w) out[col * h + col0] = y[base + col]
        }
        return out
    }
}
