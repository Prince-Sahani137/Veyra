package io.github.princesahani.veyra.playback

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.lang.ref.WeakReference

/**
 * Optional Android Rich Presence bridge.
 *
 * The proprietary Discord AAR is a local-only dependency. Reflection keeps the
 * normal Android build compilable when that AAR is absent; the UI reports the
 * feature as unavailable in that case.
 */
object DiscordPresenceBridge {
    private const val TAG = "VeyraDiscordPresence"
    private val main = Handler(Looper.getMainLooper())

    @Volatile private var activityRef: WeakReference<Activity>? = null
    @Volatile private var sdkInitialized = false
    @Volatile private var enabled = false
    @Volatile private var latestState: PlaybackInfo? = null
    private var lastSentState: PlaybackInfo? = null
    private var callbackPumpStarted = false
    private var nativeLibraryLoaded = false

    private val callbackPump = object : Runnable {
        override fun run() {
            if (!sdkInitialized) return
            try {
                DiscordNativeBridge.nativeRunCallbacks()
            } catch (error: Throwable) {
                Log.w(TAG, "Discord callback pump stopped", error)
                callbackPumpStarted = false
                return
            }
            main.postDelayed(this, 100L)
        }
    }

    fun attach(activity: Activity) {
        activityRef = WeakReference(activity)
        runOnMain { initialize(activity) }
    }

    fun update(info: PlaybackInfo) {
        latestState = info
        main.post {
            if (sdkInitialized && enabled && info != lastSentState) {
                lastSentState = info
                send(info)
            }
        }
    }

    fun setEnabled(value: Boolean) {
        enabled = value
        main.post {
            if (!sdkInitialized) {
                activityRef?.get()?.let(::initialize)
            }
            if (sdkInitialized) {
                try {
                    DiscordNativeBridge.nativeSetEnabled(value)
                    if (value) {
                        latestState?.let {
                            lastSentState = it
                            send(it)
                        }
                    } else {
                        lastSentState = null
                    }
                } catch (error: Throwable) {
                    Log.w(TAG, "Could not change Discord Rich Presence state", error)
                }
            }
        }
    }

    fun isAvailable(): Boolean =
        BuildConfig.DISCORD_SOCIAL_SDK_AVAILABLE &&
            BuildConfig.DISCORD_APPLICATION_ID.isNotBlank() &&
            sdkInitialized

    fun isConnected(): Boolean {
        if (!isAvailable()) return false
        return try {
            DiscordNativeBridge.nativeIsConnected()
        } catch (_: Throwable) {
            false
        }
    }

    private fun initialize(activity: Activity) {
        if (!BuildConfig.DISCORD_SOCIAL_SDK_AVAILABLE ||
            BuildConfig.DISCORD_APPLICATION_ID.isBlank()
        ) {
            return
        }

        try {
            if (!nativeLibraryLoaded) {
                System.loadLibrary("veyra_discord")
                nativeLibraryLoaded = true
            }

            // The Social SDK routes Android RPC through this Activity context.
            // Use reflection so builds without the proprietary AAR still compile.
            Class.forName("com.discord.socialsdk.DiscordSocialSdkInit")
                .getMethod("setEngineActivity", Activity::class.java)
                .invoke(null, activity)

            if (!sdkInitialized) {
                DiscordNativeBridge.nativeInitialize(BuildConfig.DISCORD_APPLICATION_ID)
                sdkInitialized = true
                DiscordNativeBridge.nativeSetEnabled(enabled)
                if (enabled) {
                    latestState?.let {
                        lastSentState = it
                        send(it)
                    }
                }
            }

            if (!callbackPumpStarted) {
                callbackPumpStarted = true
                main.post(callbackPump)
            }
        } catch (error: Throwable) {
            sdkInitialized = false
            Log.e(TAG, "Discord Social SDK initialization failed", error)
        }
    }

    private fun send(info: PlaybackInfo) {
        try {
            DiscordNativeBridge.nativeUpdate(
                info.status,
                info.title,
                info.artist,
                info.album,
                info.durationMs,
                info.positionMs,
            )
        } catch (error: Throwable) {
            Log.w(TAG, "Could not publish Android playback state to Discord", error)
        }
    }

    private inline fun runOnMain(crossinline action: () -> Unit) {
        if (Looper.myLooper() == main.looper) {
            action()
        } else {
            main.post { action() }
        }
    }
}
