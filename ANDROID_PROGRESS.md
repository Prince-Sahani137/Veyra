# Veyra Android - progress

Status: **Android implementation is present but not yet compiled or run.** The latest
stabilization pass updates the Chaquopy integration, Gradle compatibility, Python packaging,
and the bounded JNI execution path. These source changes still require a real Android CI
build and device validation. Do not describe Android yt-dlp or playback as working until
those checks pass.

Desktop (Windows/Linux) behaviour is intended to remain unchanged: Android-specific Rust
branches are guarded by `cfg(target_os = "android")`, and mobile-only UI is selected through
`isAndroid()` / the mobile breakpoint. The desktop yt-dlp executable path remains unchanged;
Android now uses the embedded Python bridge.

## Do these first

1. **Refresh `Cargo.lock`.** It lacks the Android-only dependency entries for
   `tracing-android`, `jni` and `tauri-plugin-veyra-android`. Run the **Refresh Cargo.lock**
   workflow from the Actions tab (`.github/workflows/refresh-lockfile.yml`) on this branch,
   then verify the resulting lockfile diff before merging. The Android build workflow also
   runs `cargo metadata` so its own build workspace can resolve the missing entries.
2. **Run the Android workflow** (`android.yml`). It generates the Gradle project when
   `src-tauri/gen/android` is missing, then runs `scripts/android-patch-project.mjs`, which
   adds `INTERNET` to the manifest and enforces `minSdk = 26` (and fails the build if it
   cannot). Commit the generated `gen/android` once it works.
3. **Desktop must stay green:** `npm run lint && npm run typecheck && npm test`, and in
   `src-tauri/`: `cargo fmt --check && cargo clippy --locked && cargo test --locked`.

## What changed in this round

| Area | Change | Files |
|------|--------|-------|
| **yt-dlp on Android** | The real yt-dlp runs inside an embedded Python (Chaquopy). Rust's `run()` calls it over JNI with the same arguments as desktop, so the client chain, caching, prefetch and error handling are shared. Calls are serialised in Python (stdout is process-global) and time out on the Rust side. | `plugins/veyra-android/python/veyra_ytdlp.py`, `YtDlp.kt`, `VeyraBridge.runYtDlp`, `platform/android_media.rs::ytdlp_run`, `ytmusic.rs::run` |
| Build wiring | `scripts/android-patch-project.mjs` (run by `android.yml` after `tauri android init`) configures Chaquopy through the modern plugin DSL, pins yt-dlp/certifi, enforces API 37 and minSdk 26, limits the first build to ARM64, and copies the Python bridge into the app module. CI sets up Python 3.12. | `scripts/android-patch-project.mjs`, `.github/workflows/android.yml` |
| Fallback resolver | If yt-dlp is missing or every client fails, a native InnerTube resolver (`ANDROID_VR`, then `IOS`) is tried. Unit-tested on desktop. | `providers/android_stream.rs`, `ytmusic.rs::resolve_stream_url` |
| Hooks into yt-dlp provider | `detect()` always succeeds on Android; `run()` and `resolve_stream_url` are the only changed functions. The desktop yt-dlp body is unchanged (`resolve_stream_url_ytdlp`). | `providers/ytmusic.rs` |
| Secure credentials | `KeystoreStore`: AES-GCM key in the Android Keystore, ciphertext in private SharedPreferences, reached over the existing JNI link. Spotify sign-in can now store tokens. | `credentials/mod.rs`, `SecretStore.kt`, `VeyraBridge.kt`, `platform/android_media.rs`, `platform/android.rs` |
| External links | `util::browser::open_url` fires an `ACTION_VIEW` intent (http/https only) via the bridge. | `util/browser.rs`, `VeyraBridge.kt` |
| Mobile UI | Floating glass tab bar (Home, Discover, Search, Library, More); **More** sheet reaches Liked, Playlists, Albums, Artists, Recent, Queue, Stats, Import, Settings. Mini player above it. Full-screen Now Playing sheet (cover, title, like, seek, transport, Lyrics / Up next), swipe the top bar down to close. | `components/mobile/MobileChrome.tsx`, `components/player/MobileNowPlaying.tsx`, `components/layout/AppShell.tsx` |
| Back button | Sheets own one history entry so Android back closes them before leaving the page. | `hooks/useBackClose.ts` |
| Touch | 44 px icon buttons on coarse pointers; track/queue actions no longer hidden behind hover; seek thumb always visible; `h-dvh` shell. | `IconButton.tsx`, `TrackRow.tsx`, `ProviderResults.tsx`, `QueueList.tsx`, `styles/base.css` |

## Still unverified (most likely first errors)

- **Chaquopy** is now configured as plugin `17.2.0` through the modern Gradle plugins DSL.
  The app's Android minimum is API 26 because cpal 0.18's AAudio backend requires it. The patch script pins Python 3.12, yt-dlp `2026.12.6`, and certifi `2026.10.23`. This has
  been syntax-checked with a synthetic generated Gradle project, but not run through Gradle.
  The APK grows by roughly 30-40 MB. Release builds need `abiFilters` for every ABI you ship.
- yt-dlp's full YouTube support may require `yt-dlp-ejs` and a supported JavaScript runtime.
  Neither an Android-compatible runtime nor EJS package is bundled yet. The current Android
  client strategy and native InnerTube fallback may work for some public videos, but this must
  be verified on-device. The embedded yt-dlp version is pinned to `2026.12.6`; updating it
  requires changing the version in the patch script and rebuilding.
- Downloads (`run_streaming`) still spawn a process, so they do not work on Android, and no
  ffmpeg is bundled.
- The reflection calls in `YtDlp.kt` into Chaquopy have never run on Android. Initialization
  and invocation are now serialized in Kotlin; actual runtime compatibility remains unverified.

- `cpal` 0.18 on Android (AAudio; API 26 minimum), `tracing-android` 0.2, `jni` 0.21 against
  Tauri's glue, `tauri` feature `tray-icon` on the Android target.
- JNI symbol names must match the Kotlin package `io.github.princesahani.veyra.playback`.
- The new JNI helpers (`call_bool`, `secret_get`) in `android_media.rs` have never been compiled.
- The plugin's `android/settings.gradle` points at `.tauri/tauri-api`, which exists only after init.
- The Rust JNI worker now permits only one in-flight yt-dlp call. A timed-out Python call
  cannot be forcibly killed, so the bridge rejects another request until the original call exits.
- **YouTube clients drift.** `ANDROID_VR` / `IOS` client versions in `android_stream.rs` may need
  a bump, and YouTube can start requiring a PO token from them. If search works but play says
  "no directly playable audio", that is the cause; next step would be a PO-token provider.
- Edge-to-edge: if the header or floating bar sits under the system bars on a device, apply
  window insets natively in `MainActivity`; CSS `env(safe-area-inset-*)` may report 0.
- Spotify sign-in still uses a loopback redirect. Android can kill the backgrounded app while
  the user is in the browser; a deep link (`tauri-plugin-deep-link`) is the robust fix.

## Not done yet

- **Local music library** (B2): MediaStore / Storage Access Framework scanner and a
  `TrackSource` that can read `content://` items. The folder picker still says "not available".
- yt-dlp downloads and in-app yt-dlp updates.
- Output-device picker is not hidden on Android; audio-focus ducking (currently pauses).
- Release: signing, adaptive/monochrome icon, 16 KB page-size check.
- Mobile polish that needs a device: per-page layouts (Home/Library still use the desktop
  pages), predictive back animation, tablet layout (>= 768 px uses the desktop layout).

## Verify on a device

`PHASE_B_PLAN.md` lists the B1 checks. Add: search -> tap a result -> audio plays over mobile
data; lock screen shows the card; Back closes Now Playing and the More sheet; connect Spotify
and restart the app (token survives); tapping a link opens the browser.
