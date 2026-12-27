package io.github.princesahani.veyra.playback

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import java.lang.ref.WeakReference

/**
 * The seam between Kotlin and the Rust audio engine.
 *
 * Rust -> Kotlin: [onPlayerState] is called over JNI from `android_media.rs`.
 * Kotlin -> Rust: [send] calls the exported `nativeCommand` function.
 *
 * The command codes MUST match `command_from_code` in `android_media.rs`.
 */
object VeyraBridge {
    private const val TAG = "VeyraBridge"
    private const val REQUEST_NOTIFICATIONS = 4711

    const val CMD_PLAY = 1
    const val CMD_PAUSE = 2
    const val CMD_NEXT = 3
    const val CMD_PREVIOUS = 4
    const val CMD_SEEK = 5
    const val CMD_STOP = 6
    const val CMD_RECOVER_OUTPUT = 7

    @Volatile private var activityRef: WeakReference<Activity>? = null
    @Volatile private var appContext: Context? = null
    @Volatile private var nativeReady = false
    @Volatile private var notificationPermissionAsked = false

    @JvmStatic external fun nativeInit()
    @JvmStatic external fun nativeCommand(code: Int, arg: Long)

    fun attach(activity: Activity) {
        activityRef = WeakReference(activity)
        appContext = activity.applicationContext
        DiscordPresenceBridge.attach(activity)
        if (!nativeReady) {
            try {
                nativeInit()
                nativeReady = true
            } catch (e: UnsatisfiedLinkError) {
                Log.e(TAG, "Rust bridge is not linked; background playback controls are disabled", e)
            }
        }
    }

    fun send(code: Int, arg: Long = 0L) {
        if (!nativeReady) return
        try {
            nativeCommand(code, arg)
        } catch (e: UnsatisfiedLinkError) {
            Log.e(TAG, "nativeCommand failed", e)
        }
    }

    /** Called from Rust over JNI, on any thread. */
    @JvmStatic
    fun onPlayerState(json: String) {
        val context = appContext ?: return
        val info = PlaybackInfo.parse(json) ?: return
        DiscordPresenceBridge.update(info)
        if (info.playing || info.buffering) askNotificationPermissionOnce()
        if (info.idle) {
            PlaybackService.halt(context)
        } else {
            PlaybackService.submit(context, info)
        }
    }

    private val secrets: SecretStore?
        get() = appContext?.let { SecretStore(it) }

    /** Called from Rust over JNI. Only http(s) links are handed to the system. */
    @JvmStatic
    fun openUrl(url: String): Boolean {
        val context = appContext ?: return false
        val uri = Uri.parse(url)
        if (uri.scheme != "https" && uri.scheme != "http") return false
        return try {
            context.startActivity(
                Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            true
        } catch (e: Exception) {
            Log.w(TAG, "no app can open the link", e)
            false
        }
    }

    /** Called from Rust over JNI: runs yt-dlp and returns {"code","stdout","stderr"} JSON. */
    @JvmStatic
    fun runYtDlp(args: Array<String>): String {
        val context = appContext ?: return "{\"unavailable\":\"the app is not ready\"}"
        return YtDlp.run(context, args)
    }

    /** Android Discord Social SDK availability is a build-time/local-AAR capability. */
    @JvmStatic
    fun discordSdkAvailable(): Boolean = DiscordPresenceBridge.isAvailable()

    /** True after Discord has acknowledged a Rich Presence update. */
    @JvmStatic
    fun discordPresenceConnected(): Boolean = DiscordPresenceBridge.isConnected()

    /** Called from Rust when the user's persisted Discord setting changes. */
    @JvmStatic
    fun setDiscordEnabled(value: String): Boolean {
        if (!DiscordPresenceBridge.isAvailable()) return false
        DiscordPresenceBridge.setEnabled(value.equals("true", ignoreCase = true))
        return true
    }

    /** Called from Rust over JNI: Keystore-backed credential storage. */
    @JvmStatic fun secretGet(key: String): String? = secrets?.get(key)
    @JvmStatic fun secretSet(key: String, value: String): Boolean = secrets?.set(key, value) ?: false
    @JvmStatic fun secretDelete(key: String): Boolean = secrets?.delete(key) ?: false

    /** Android 13+ needs a runtime grant for the playback notification. Asked once, on first play. */
    private fun askNotificationPermissionOnce() {
        if (Build.VERSION.SDK_INT < 33 || notificationPermissionAsked) return
        val activity = activityRef?.get() ?: return
        val granted = ContextCompat.checkSelfPermission(
            activity, Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED
        if (granted) return
        notificationPermissionAsked = true
        activity.runOnUiThread {
            ActivityCompat.requestPermissions(
                activity,
                arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                REQUEST_NOTIFICATIONS,
            )
        }
    }
}
