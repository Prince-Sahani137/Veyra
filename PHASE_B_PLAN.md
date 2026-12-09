# Veyra Android - Phase B plan

Phase A made the app boot. Phase B makes it a music player you can actually live with
on a phone. Order is by risk: the things that can invalidate the architecture come first.

**Rule for every milestone:** it ends with a green desktop test run, a device test, and a
commit. Do not start the next milestone on top of an unverified one.

## Gate 0 - Phase A must build

B1 is written but sits on Phase A. Before testing B1, `ANDROID_PROGRESS.md` steps 1-5 must pass
(debug APK installs and the UI renders).

## B1 - Background playback  (CODE WRITTEN, UNVERIFIED)

**Decision:** keep the Rust engine (EQ, gapless, DSP). A Kotlin foreground service mirrors its
state to a MediaSession and forwards button presses back, through the existing
`MediaCommand` / `AppController` that the desktop media keys already use.

```
 phone controls --> MediaSession --> VeyraBridge.send --JNI--> AppController --> engine
 engine --> publish_player --> android_media::publish --JNI--> VeyraBridge.onPlayerState
                                                        --> PlaybackService (notification, focus)
```

| Piece | File |
|-------|------|
| Foreground service, MediaSession, notification, audio focus, wake lock, headphone-unplug pause | `src-tauri/plugins/veyra-android/android/.../PlaybackService.kt` |
| JNI seam, notification permission (Android 13+) | `VeyraBridge.kt`, `VeyraPlugin.kt`, `PlaybackInfo.kt` |
| Lock-screen artwork (local file or https URL) | `ArtworkLoader.kt` |
| Rust JNI exports and publish hook | `src/platform/android_media.rs`, `state.rs::publish_player` |
| Engine state -> JSON (unit-tested on desktop) | `src/media/session_payload.rs` |
| Gradle module, manifest permissions, R8 keep rules | `plugins/veyra-android/` |

Known limits, on purpose:
- Audio focus loss (calls, navigation prompts) **pauses** instead of ducking; the engine has no ducking gain stage yet.
- Online artwork needs an https URL; plain http is refused.
- After the user pauses, the service leaves the foreground, so Android may eventually kill the process.
- The output-device picker is not hidden yet (B4).

**Verify on a device (all must pass):**
1. Play a track, lock the screen: the lock-screen card shows title, artist, artwork and working buttons.
2. Screen off for 30+ minutes of playback: no gaps or underruns.
3. Pull the headphones / disconnect Bluetooth: playback pauses.
4. Incoming call: pauses, and resumes after the call ends.
5. Start another music app: Veyra pauses and does not resume by itself.
6. Swipe the app out of recents while playing: music continues; tapping the notification reopens the app.
7. Android 13+: the notification permission prompt appears once, on first play.
8. `adb logcat -s veyra VeyraBridge PlaybackService` shows "android media bridge linked" and no FATAL.

**Decision gate:** if Oboe/cpal underruns with the screen off after tuning buffers, fall back to
Media3 ExoPlayer for output and keep Rust for library and metadata only. Decide after check 2.

**Host check you can run today:** `cd src-tauri && cargo test session_payload` (payload mapping and artwork URL parsing).

## B2 - Local library  (next)

Scoped storage blocks raw-path scanning, and Tauri's dialog plugin has no folder picker on Android.
- Kotlin `LibraryPlugin` queries **MediaStore** (`READ_MEDIA_AUDIO` on 13+, `READ_EXTERNAL_STORAGE` up to 12): returns id, uri, title, artist, album, duration, modified time. No tag parsing needed for the first scan.
- Optional second source: Storage Access Framework tree (`ACTION_OPEN_DOCUMENT_TREE`) for SD cards and chosen folders.
- Rust: a `TrackSource` that is either a path or a file descriptor (`ParcelFileDescriptor.detachFd` -> `File::from_raw_fd`) so Symphonia and lofty read `content://` items.
- DB migration adds a `uri` column; the scanner's change detection uses MediaStore's modified time; deleted items are detected by id diff.
- **Done when:** a 5k-track phone scans, rescans incrementally, and plays a track from MediaStore.

## B3 - Online providers and secrets  (CODE WRITTEN, UNVERIFIED: native resolver, Keystore, link opener; deep link not done)

- **Licensing gate first** (see the earlier discussion): LastWave-Native, Metrolist, NewPipeExtractor are GPL-3.0. Decide permissive-only vs a GPL-isolated Android module before choosing a resolver.
- `StreamResolver` trait between `commands/player.rs` and the provider; desktop keeps yt-dlp, Android gets its own implementation. Spike two options for 2 days (embedded yt-dlp wrapper vs native InnerTube client), then choose.
- `tauri-plugin-opener` replaces `util::browser::open_url` on Android; Spotify OAuth moves from loopback to a deep link (`tauri-plugin-deep-link`), because Android may kill a backgrounded app.
- Kotlin Keystore plugin implements the existing `CredentialStore` trait.
- **Done when:** search -> play on mobile data works, and a Spotify import completes.

## B4 - Mobile UX  (PARTLY WRITTEN: tab bar, mini player, Now Playing sheet, back handling, touch targets)

Monochrome stays: black system bars, themed monochrome launcher icon.
- Full-screen Now Playing sheet over the mini player; swipe down to close.
- 48dp minimum touch targets; hover-only actions (48 files use `hover:`) become long-press / overflow menus.
- Back handling for API 36 predictive back; hide the output-device picker and desktop-only settings.
- Native insets in `MainActivity` if CSS `env(safe-area-inset-*)` is unreliable on device.
- **Done when:** comfortable on 360x800 phones and a tablet; Discover still loads fast.

## B5 - Hardening and release

- Low-end device test: cold start, memory (artwork cache), Doze, network changes; queue restored after process death.
- arm64 first, ABI splits, R8 on, verify 16 KB page alignment.
- Signing keystore kept out of the repo, `tauri android build` for APK/AAB, GitHub Actions with Gradle and cargo caching, GitHub Releases for the full build.
- Play Store: target API 36, Data safety form. YouTube-ripping features are a likely review problem, so a store flavor may need to build with `--no-default-features`.

## Risks (ranked)

1. **B3 stream resolution** - breaks when YouTube changes; also the licensing fork.
2. **B1 audio under Doze** - the thing only a device test can answer.
3. **B2 fd-based decoding** - touches the scanner, DB and decoder at once.
4. Build-system drift - AGP/Kotlin versions in a Tauri-generated project (the plugin's `kotlinOptions` block is the first suspect).

## Unverified in B1 (first places to look if the build fails)

- jni 0.21 API details in `android_media.rs` (`new_local_ref`, `JValue::from(&JString)`).
- `tracing-android` and `kotlinOptions` / AGP compatibility in the plugin's `build.gradle.kts`.
- Plugin `links` / `android_path("android")` wiring: if Gradle can't find `:tauri-android`, check that `plugins/veyra-android/android/.tauri/tauri-api` was generated by the plugin build.
- `media::show_main_window` window calls on mobile (`unminimize`/`set_focus`).

## Building the APK without a local toolchain

`.github/workflows/android.yml` builds the debug APK on GitHub Actions: Actions tab ->
"Android debug APK" -> Run workflow, then download the `veyra-debug-apk` artifact and
`adb install` it (or open it on the phone). Before the first run:

1. `cd src-tauri && cargo check` once on your machine and **commit the updated `Cargo.lock`**.
   The existing CI uses `--locked`, so it fails until the new Android dependencies
   (`jni`, `tracing-android`, the local plugin) are in the lockfile.
2. `cd src-tauri && cargo fmt` - CI runs `cargo fmt --check`, and the Rust here was not run through rustfmt.
3. The NDK version string (`28.2.13676358`) is from memory; if `sdkmanager` can't find it, run
   `sdkmanager --list | grep ndk` and use any r28+ version.
