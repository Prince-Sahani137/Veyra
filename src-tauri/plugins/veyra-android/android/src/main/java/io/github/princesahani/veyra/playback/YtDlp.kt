package io.github.princesahani.veyra.playback

import android.content.Context
import org.json.JSONObject

/**
 * Runs yt-dlp in the embedded Chaquopy Python interpreter.
 *
 * Chaquopy is only linked into the app module (its Gradle plugin cannot run in a
 * library), so it is reached by reflection. If the app was built without it, every
 * call answers `{"unavailable": ...}` and Rust falls back to its native resolver.
 */
internal object YtDlp {
    private const val PY = "com.chaquo.python"

    private val lock = Any()
    private var module: Any? = null

    // Python startup and stdout redirection are process-global. Serialize the
    // complete bridge call, including first-time initialization.
    fun run(context: Context, args: Array<String>): String = synchronized(lock) {
        try {
            val loaded = module ?: load(context.applicationContext).also { module = it }
            val callAttr = Class.forName("$PY.PyObject")
                .getMethod("callAttr", String::class.java, Array<Any?>::class.java)
            // callAttr(String, Object...): pass the yt-dlp String[] as one Python argument.
            callAttr.invoke(loaded, "run", arrayOf<Any?>(args)).toString()
        } catch (e: ClassNotFoundException) {
            unavailable("yt-dlp is not bundled in this build")
        } catch (e: Throwable) {
            unavailable((e.cause ?: e).toString())
        }
    }

    private fun load(context: Context): Any {
        val python = Class.forName("$PY.Python")
        if (!(python.getMethod("isStarted").invoke(null) as Boolean)) {
            val platform = Class.forName("$PY.android.AndroidPlatform")
                .getConstructor(Context::class.java)
                .newInstance(context)
            python.getMethod("start", Class.forName("$PY.Python\$Platform")).invoke(null, platform)
        }
        val instance = python.getMethod("getInstance").invoke(null)
        return python.getMethod("getModule", String::class.java).invoke(instance, "veyra_ytdlp")!!
    }

    private fun unavailable(reason: String) = JSONObject().put("unavailable", reason).toString()
}
