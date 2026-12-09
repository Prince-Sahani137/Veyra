package io.github.princesahani.veyra.playback;

/** JNI declarations implemented by the optional veyra_discord native library. */
final class DiscordNativeBridge {
    private DiscordNativeBridge() {}

    static native void nativeInitialize(String applicationId);
    static native void nativeSetEnabled(boolean enabled);
    static native void nativeUpdate(
        String status,
        String title,
        String artist,
        String album,
        long durationMs,
        long positionMs
    );
    static native void nativeRunCallbacks();
    static native boolean nativeIsConnected();
}
