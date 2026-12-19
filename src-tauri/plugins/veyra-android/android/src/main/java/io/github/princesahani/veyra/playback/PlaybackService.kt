package io.github.princesahani.veyra.playback

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.media.AudioAttributesCompat
import androidx.media.AudioFocusRequestCompat
import androidx.media.AudioManagerCompat
import java.util.concurrent.Executors

/**
 * Keeps the process alive while music plays and exposes it to the system:
 * lock screen, notification, Bluetooth and headset buttons, audio focus.
 *
 * Audio itself is still produced by the Rust engine; this service only mirrors
 * its state and forwards user commands back through [VeyraBridge].
 */
class PlaybackService : Service() {
    private lateinit var session: MediaSessionCompat
    private lateinit var audioManager: AudioManager
    private lateinit var notifications: NotificationManager
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()

    private var info: PlaybackInfo? = null
    private var artwork: Bitmap? = null
    private var artworkSource: String? = null
    private var inForeground = false
    private var wakeLock: PowerManager.WakeLock? = null
    private var focusRequest: AudioFocusRequestCompat? = null
    private var resumeOnFocusGain = false
    private var focusResumeGeneration = 0
    private var pendingFocusResume: Runnable? = null

    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            // Headphones unplugged or Bluetooth dropped: stop blasting the speaker.
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
                VeyraBridge.send(VeyraBridge.CMD_PAUSE)
            }
        }
    }

    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        when (change) {
            AudioManager.AUDIOFOCUS_GAIN -> {
                if (resumeOnFocusGain) {
                    // Voice search and assistant overlays can release the audio
                    // route a fraction after focus is returned. Let Android settle
                    // the route before the Rust/AAudio stream resumes.
                    scheduleFocusResume()
                }
            }
            AudioManager.AUDIOFOCUS_LOSS -> {
                cancelFocusResume()
                resumeOnFocusGain = false
                focusRequest = null
                VeyraBridge.send(VeyraBridge.CMD_PAUSE)
            }
            // Transient loss (call, navigation prompt): pause and resume afterwards.
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                cancelFocusResume()
                if (info?.playing == true || info?.buffering == true || resumeOnFocusGain) {
                    resumeOnFocusGain = true
                    if (info?.playing == true || info?.buffering == true) {
                        VeyraBridge.send(VeyraBridge.CMD_PAUSE)
                    }
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
        audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        notifications = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        createChannel()

        session = MediaSessionCompat(this, "Veyra").apply {
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() {
                    cancelFocusResume()
                    resumeOnFocusGain = false
                    VeyraBridge.send(VeyraBridge.CMD_PLAY)
                }
                override fun onPause() {
                    cancelFocusResume()
                    resumeOnFocusGain = false
                    VeyraBridge.send(VeyraBridge.CMD_PAUSE)
                }
                override fun onSkipToNext() = VeyraBridge.send(VeyraBridge.CMD_NEXT)
                override fun onSkipToPrevious() = VeyraBridge.send(VeyraBridge.CMD_PREVIOUS)
                override fun onSeekTo(pos: Long) = VeyraBridge.send(VeyraBridge.CMD_SEEK, pos)
                override fun onStop() = VeyraBridge.send(VeyraBridge.CMD_STOP)
            })
            isActive = true
        }

        ContextCompat.registerReceiver(
            this,
            noisyReceiver,
            IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PLAY_PAUSE -> {
                cancelFocusResume()
                resumeOnFocusGain = false
                VeyraBridge.send(if (info?.playing == true) VeyraBridge.CMD_PAUSE else VeyraBridge.CMD_PLAY)
            }
            ACTION_NEXT -> VeyraBridge.send(VeyraBridge.CMD_NEXT)
            ACTION_PREVIOUS -> VeyraBridge.send(VeyraBridge.CMD_PREVIOUS)
            else -> pending?.let {
                pending = null
                apply(it)
            }
        }
        // startForegroundService() must be answered with startForeground() quickly.
        if (!inForeground && info?.idle != true) enterForeground()
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        instance = null
        cancelFocusResume()
        try {
            unregisterReceiver(noisyReceiver)
        } catch (e: IllegalArgumentException) {
            // Not registered; nothing to undo.
        }
        releaseWakeLock()
        abandonFocus()
        session.isActive = false
        session.release()
        worker.shutdownNow()
        super.onDestroy()
    }

    // ---- state ---------------------------------------------------------

    fun post(next: PlaybackInfo) {
        main.post { apply(next) }
    }

    private fun apply(next: PlaybackInfo) {
        info = next
        if (next.idle) {
            shutdown()
            return
        }
        updateArtwork(next.artwork)
        session.setMetadata(buildMetadata(next))
        session.setPlaybackState(buildPlaybackState(next))

        if (next.playing || next.buffering) {
            acquireWakeLock()
            if (!ensureFocus()) {
                VeyraBridge.send(VeyraBridge.CMD_PAUSE)
                return
            }
            enterForeground()
        } else if (resumeOnFocusGain) {
            // Paused only because a call, assistant or alarm took focus. Stay a
            // foreground service with the audio focus request held so a long
            // interruption cannot freeze or kill the process; focus gain then
            // resumes through scheduleFocusResume().
            releaseWakeLock()
            enterForeground()
        } else {
            releaseWakeLock()
            abandonFocus()
            leaveForeground()
        }
    }

    private fun shutdown() {
        cancelFocusResume()
        releaseWakeLock()
        abandonFocus()
        resumeOnFocusGain = false
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        inForeground = false
        stopSelf()
    }

    private fun enterForeground() {
        try {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                buildNotification(),
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
            )
            inForeground = true
        } catch (e: Exception) {
            // Android 12+ can refuse a foreground start from the background.
            Log.w(TAG, "Could not enter foreground", e)
        }
    }

    private fun leaveForeground() {
        // Keep the notification so it can be swiped away, but stop being a foreground service.
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH)
        inForeground = false
        notifications.notify(NOTIFICATION_ID, buildNotification())
    }

    // ---- audio focus and wake lock ---------------------------------------

    private fun ensureFocus(): Boolean {
        if (focusRequest != null) return true
        val request = AudioFocusRequestCompat.Builder(AudioManagerCompat.AUDIOFOCUS_GAIN)
            .setAudioAttributes(
                AudioAttributesCompat.Builder()
                    .setUsage(AudioAttributesCompat.USAGE_MEDIA)
                    .setContentType(AudioAttributesCompat.CONTENT_TYPE_MUSIC)
                    .build(),
            )
            .setOnAudioFocusChangeListener(focusListener)
            // Pause rather than duck: the Rust engine has no ducking gain stage yet.
            .setWillPauseWhenDucked(true)
            .build()
        val granted = AudioManagerCompat.requestAudioFocus(audioManager, request) ==
            AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        if (granted) focusRequest = request
        return granted
    }

    private fun abandonFocus() {
        focusRequest?.let { AudioManagerCompat.abandonAudioFocusRequest(audioManager, it) }
        focusRequest = null
    }

    private fun scheduleFocusResume() {
        cancelFocusResume()
        val generation = focusResumeGeneration
        val resume = Runnable {
            if (generation == focusResumeGeneration && resumeOnFocusGain) {
                pendingFocusResume = null
                resumeOnFocusGain = false
                // Rebuild CPAL/AAudio and reopen the decoder at its last position.
                // A plain PLAY can resume a route-invalidated stream and crackle.
                VeyraBridge.send(VeyraBridge.CMD_RECOVER_OUTPUT)
            }
        }
        pendingFocusResume = resume
        main.postDelayed(resume, FOCUS_RESUME_DELAY_MS)
    }

    private fun cancelFocusResume() {
        focusResumeGeneration += 1
        pendingFocusResume?.let(main::removeCallbacks)
        pendingFocusResume = null
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Veyra:playback").apply {
            setReferenceCounted(false)
            acquire(WAKE_LOCK_TIMEOUT_MS)
        }
    }

    private fun releaseWakeLock() {
        wakeLock?.takeIf { it.isHeld }?.release()
        wakeLock = null
    }

    // ---- session metadata and notification ----------------------------------

    private fun buildMetadata(i: PlaybackInfo): MediaMetadataCompat =
        MediaMetadataCompat.Builder().apply {
            putString(MediaMetadataCompat.METADATA_KEY_TITLE, i.title)
            putString(MediaMetadataCompat.METADATA_KEY_ARTIST, i.artist)
            i.album?.let { putString(MediaMetadataCompat.METADATA_KEY_ALBUM, it) }
            putLong(MediaMetadataCompat.METADATA_KEY_DURATION, i.durationMs)
            artwork?.let { putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, it) }
        }.build()

    private fun buildPlaybackState(i: PlaybackInfo): PlaybackStateCompat {
        val state = when {
            i.playing -> PlaybackStateCompat.STATE_PLAYING
            i.buffering -> PlaybackStateCompat.STATE_BUFFERING
            else -> PlaybackStateCompat.STATE_PAUSED
        }
        val actions = PlaybackStateCompat.ACTION_PLAY or
            PlaybackStateCompat.ACTION_PAUSE or
            PlaybackStateCompat.ACTION_PLAY_PAUSE or
            PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
            PlaybackStateCompat.ACTION_SEEK_TO or
            PlaybackStateCompat.ACTION_STOP
        return PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(state, i.positionMs, if (i.playing) 1f else 0f, SystemClock.elapsedRealtime())
            .build()
    }

    private fun updateArtwork(source: String?) {
        if (source == artworkSource) return
        artworkSource = source
        artwork = null
        if (source == null) return
        worker.execute {
            val bitmap = ArtworkLoader.load(source)
            main.post {
                if (artworkSource != source) return@post // the track changed meanwhile
                artwork = bitmap
                info?.let { session.setMetadata(buildMetadata(it)) }
                notifications.notify(NOTIFICATION_ID, buildNotification())
            }
        }
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT < 26) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Playback",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Controls for the music that is playing"
            setShowBadge(false)
        }
        notifications.createNotificationChannel(channel)
    }

    private fun buildNotification(): Notification {
        val i = info
        val active = i?.playing == true || i?.buffering == true
        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_veyra)
            .setContentTitle(i?.title?.ifEmpty { null } ?: "Veyra")
            .setContentText(i?.artist.orEmpty())
            .setSubText(i?.album)
            .setLargeIcon(artwork)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setOngoing(active)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
            .addAction(
                android.R.drawable.ic_media_previous, "Previous", actionIntent(ACTION_PREVIOUS),
            )
            .addAction(
                if (active) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
                if (active) "Pause" else "Play",
                actionIntent(ACTION_PLAY_PAUSE),
            )
            .addAction(android.R.drawable.ic_media_next, "Next", actionIntent(ACTION_NEXT))
            .setStyle(
                androidx.media.app.NotificationCompat.MediaStyle()
                    .setMediaSession(session.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2),
            )
        packageManager.getLaunchIntentForPackage(packageName)?.let { launch ->
            builder.setContentIntent(
                PendingIntent.getActivity(
                    this, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                ),
            )
        }
        return builder.build()
    }

    private fun actionIntent(action: String): PendingIntent =
        PendingIntent.getService(
            this,
            action.hashCode(),
            Intent(this, PlaybackService::class.java).setAction(action),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

    companion object {
        private const val TAG = "PlaybackService"
        private const val CHANNEL_ID = "veyra_playback"
        private const val FOCUS_RESUME_DELAY_MS = 450L
        private const val NOTIFICATION_ID = 4201
        private const val WAKE_LOCK_TIMEOUT_MS = 6 * 60 * 60 * 1000L

        private const val ACTION_PLAY_PAUSE = "io.github.princesahani.veyra.playback.PLAY_PAUSE"
        private const val ACTION_NEXT = "io.github.princesahani.veyra.playback.NEXT"
        private const val ACTION_PREVIOUS = "io.github.princesahani.veyra.playback.PREVIOUS"

        @Volatile private var instance: PlaybackService? = null
        @Volatile private var pending: PlaybackInfo? = null

        /** Delivers a new state; starts the service the first time playback begins. */
        fun submit(context: Context, info: PlaybackInfo) {
            val running = instance
            if (running != null) {
                running.post(info)
                return
            }
            // Only a play/buffering state may start the service; a stray pause must not.
            if (!(info.playing || info.buffering)) return
            pending = info
            try {
                ContextCompat.startForegroundService(
                    context, Intent(context, PlaybackService::class.java),
                )
            } catch (e: Exception) {
                pending = null
                Log.w(TAG, "Could not start the playback service", e)
            }
        }

        fun halt(context: Context) {
            pending = null
            if (instance != null) {
                context.stopService(Intent(context, PlaybackService::class.java))
            }
        }
    }
}
