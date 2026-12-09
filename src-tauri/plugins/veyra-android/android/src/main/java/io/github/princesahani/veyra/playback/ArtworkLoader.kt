package io.github.princesahani.veyra.playback

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/** Loads lock-screen artwork from a local file or an https URL. Blocking: call off the main thread. */
object ArtworkLoader {
    private const val MAX_SIDE = 512
    private const val MAX_BYTES = 5 * 1024 * 1024
    private const val TIMEOUT_MS = 5_000

    fun load(source: String): Bitmap? = try {
        val bytes = when {
            source.startsWith("https://") -> download(source)
            source.startsWith("/") -> File(source).takeIf { it.isFile && it.length() <= MAX_BYTES }?.readBytes()
            else -> null // plain http and other schemes are refused on purpose
        }
        bytes?.let(::decode)
    } catch (e: Exception) {
        null
    }

    private fun download(url: String): ByteArray? {
        val connection = URL(url).openConnection() as HttpURLConnection
        return try {
            connection.connectTimeout = TIMEOUT_MS
            connection.readTimeout = TIMEOUT_MS
            if (connection.responseCode != HttpURLConnection.HTTP_OK) return null
            connection.inputStream.use { stream ->
                val buffer = java.io.ByteArrayOutputStream()
                val chunk = ByteArray(8 * 1024)
                while (true) {
                    val read = stream.read(chunk)
                    if (read < 0) break
                    buffer.write(chunk, 0, read)
                    if (buffer.size() > MAX_BYTES) return null
                }
                buffer.toByteArray()
            }
        } finally {
            connection.disconnect()
        }
    }

    private fun decode(bytes: ByteArray): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (bounds.outWidth / sample > MAX_SIDE || bounds.outHeight / sample > MAX_SIDE) {
            sample *= 2
        }
        val options = BitmapFactory.Options().apply { inSampleSize = sample }
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    }
}
