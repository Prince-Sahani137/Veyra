package io.github.princesahani.veyra.playback

import org.json.JSONObject

/** Now-playing state sent from Rust as JSON (see `media/session_payload.rs`). */
data class PlaybackInfo(
    val status: String,
    val title: String,
    val artist: String,
    val album: String?,
    val durationMs: Long,
    val positionMs: Long,
    /** Absolute file path, or an https URL, or null. */
    val artwork: String?,
) {
    val playing: Boolean get() = status == "playing"
    val buffering: Boolean get() = status == "buffering"
    val idle: Boolean get() = status == "idle"

    companion object {
        fun parse(json: String): PlaybackInfo? = try {
            val o = JSONObject(json)
            PlaybackInfo(
                status = o.optString("status", "idle"),
                title = o.optString("title", ""),
                artist = o.optString("artist", ""),
                album = o.stringOrNull("album"),
                durationMs = o.optLong("durationMs", 0L),
                positionMs = o.optLong("positionMs", 0L),
                artwork = o.stringOrNull("artwork"),
            )
        } catch (e: Exception) {
            null
        }

        // org.json returns the text "null" for a JSON null, so check explicitly.
        private fun JSONObject.stringOrNull(key: String): String? =
            if (isNull(key)) null else optString(key).ifEmpty { null }
    }
}
