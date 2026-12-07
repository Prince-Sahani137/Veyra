package io.github.princesahani.veyra.playback

import android.app.Activity
import android.webkit.WebView
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Plugin

/**
 * Entry point Tauri instantiates. It has no commands: it only gives
 * [VeyraBridge] the Activity and loads the JNI link to the Rust engine.
 */
@TauriPlugin
class VeyraPlugin(private val activity: Activity) : Plugin(activity) {
    override fun load(webView: WebView) {
        super.load(webView)
        VeyraBridge.attach(activity)
    }
}
