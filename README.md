<p align="center">
  <img src="assets/banner.svg" alt="Veyra" width="100%">
</p>

<p align="center">
  <a href="https://tauri.app"><img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-171717?logo=tauri&logoColor=white"></a>
  <a href="https://react.dev"><img alt="React 19" src="https://img.shields.io/badge/React-19-171717?logo=react&logoColor=white"></a>
  <a href="https://www.rust-lang.org"><img alt="Rust 1.90+" src="https://img.shields.io/badge/Rust-1.90%2B-171717?logo=rust&logoColor=white"></a>
  <img alt="Version" src="https://img.shields.io/badge/version-0.2.4-c8b99f">
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Linux%20%7C%20Windows%20%7C%20macOS%20%7C%20Android-171717">
</p>

<p align="center">
  <strong>Your music, your library, one clean player.</strong><br>
  Local files and online sources together on desktop and Android.
</p>

Veyra is a fast, native music player built with **Tauri 2, React, TypeScript, and Rust**. It plays your local library, connects to music providers, and keeps playback in a real native audio engine.

## Install Veyra

Grab the latest build from [GitHub Releases](https://github.com/Prince-Sahani137/Veyra/releases), or use the platform steps below.

Prefer a CLI? Install the launcher from npm, then let it fetch and install the latest stable build:

```bash
npm install --global veyra-music
veyra-music install
```

### Linux

**Recommended — signed APT repository** (x86_64 Debian/Ubuntu):

```bash
sudo install -d -m 0755 /etc/apt/keyrings

curl -fsSL https://prince-sahani137.github.io/Veyra/veyra-archive-keyring.gpg \
  | sudo tee /etc/apt/keyrings/veyra-archive-keyring.gpg >/dev/null

sudo chmod 0644 /etc/apt/keyrings/veyra-archive-keyring.gpg

echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/veyra-archive-keyring.gpg] https://prince-sahani137.github.io/Veyra stable main" \
  | sudo tee /etc/apt/sources.list.d/veyra.list >/dev/null

sudo apt update
sudo apt install veyra
```

Update later with:

```bash
sudo apt update && sudo apt upgrade
```

Prefer not to add the repository? Install the downloaded DEB directly:

```bash
sudo apt install ./veyra_*.deb
```

Or run the portable AppImage:

```bash
chmod +x Veyra_*.AppImage
./Veyra_*.AppImage
```

The in-app updater does not update APT or manually installed DEB packages; use `apt` for those.

### Windows

Download the latest `_x64-setup.exe` from [Releases](https://github.com/Prince-Sahani137/Veyra/releases) and run it.

The installer is not code-signed yet, so Windows SmartScreen may ask for confirmation.

### macOS

Requires **macOS 14.2 or newer**.

1. Download the DMG for your Mac: **Apple Silicon** (`arm64`) or **Intel** (`x86_64`).
2. Open the DMG and drag **Veyra** into **Applications**.
3. On first launch, if Gatekeeper blocks the app, open **System Settings → Privacy & Security → Open Anyway**.

Full macOS instructions, ZIP options, checksums, and troubleshooting: [docs/macos-installation.md](docs/macos-installation.md).

### Android

Android is experimental. Download the `veyra-debug-apk` artifact from a successful run of the [Android workflow](https://github.com/Prince-Sahani137/Veyra/actions/workflows/android.yml), extract it, and install the ARM64 APK. These are debug builds, not Play Store releases.

### Command line (Linux and Windows)

```bash
npm install --global veyra-music
veyra-music install
```

## Quick start

1. **Open Settings → Library** and add a music folder. Veyra scans tags and artwork locally and keeps your files untouched.
2. **Open Settings → Providers** to configure online sources. YouTube Music works out of the box on desktop; use **Update yt-dlp** there if playback starts failing.
3. **Head to Home or Search** and start playing. Use the queue button to manage upcoming tracks, or open **Now Playing** for lyrics and controls.
4. **Check Settings → Updates** for manual update checks and version details.

## What you get

- **Native playback:** MP3, FLAC, WAV, AAC, ALAC, Ogg Vorbis, Opus, AIFF, and supported PCM formats.
- **Real player features:** gapless playback with optional 0–12 s track crossfade, queue control with Undo after remove/clear, shuffle, repeat, sleep timer, output-device selection, per-device sound profiles (EQ, ReplayGain, crossfade), 10-band EQ with live spectrum, ReplayGain, and audio-device recovery.
- **Library tools:** folder scanning, embedded tags and artwork, in-place tag editing for local files, search, playlists, likes, listening history, and richer stats (top albums/genres, listening windows, streaks).
- **Discovery:** Home recommendations, Mix Lab, Discover shelves, and optional ListenBrainz/Last.fm similarity.
- **Lyrics:** local `.lrc` files with a built-in editor, enhanced word-by-word timing, per-track offset, optional romanization for kana/Cyrillic, and optional online lookup through LRCLIB.
- **Appearance:** full dark, light and system themes, Liquid Glass intensity presets, artwork ambience, and reduced-motion controls.
- **Desktop integrations:** Linux MPRIS, Windows SMTC, macOS Now Playing/Control Center, tray controls, and Discord Rich Presence.
- **Android integration:** native media session, notification controls, playback service, and audio-focus handling.
- **Updates and announcements:** signed one-click desktop updates and broadcast in-app notifications.

### Music providers

| Provider | Search | Playback | Notes |
|---|:---:|:---:|---|
| **Local library** | Yes | Yes | Your own files; nothing is uploaded. |
| **YouTube Music** | Yes | Yes | Unofficial, powered by yt-dlp. Desktop bundles yt-dlp and Deno; track downloads need `ffmpeg` on `PATH`. |
| **Jamendo** | Yes | Yes | Add your client ID in Settings. Check each track's licence. |
| **Spotify** | Yes | No | Metadata, playlist import, and remote control only. Veyra does not stream Spotify audio. |

For YouTube Music, a browser-exported `cookies.txt` may be needed if YouTube blocks anonymous requests. Keep it private and use it only on a device you control. The ten most-played YouTube Music tracks are cached offline in the background; Settings → Providers shows cache size and lets you refresh or clear it.

Spotify playback through the official Web Playback SDK requires Spotify Premium and a DRM-capable webview. Linux WebKitGTK does not provide that DRM support, so Veyra shows the capability status and keeps Spotify to metadata, importing and remote control rather than bypassing DRM.

## Updates and notifications

Desktop builds check for signed updates on launch and every six hours. When an update is ready, Veyra shows release notes, download progress, and a one-click update-and-restart action.

- Supported: Linux AppImage, Windows NSIS installer, and macOS `.app` builds.
- Installs from `0.1.3` or older need one manual install of `0.2.0` or newer; after that, updates are in-app.
- Android APKs update manually. Linux DEB installs update through APT or a newer DEB.
- New broadcasts also appear as native system notifications, once per broadcast; the in-app card keeps the full message and link.
- The maintainer can send announcements from **Actions → Send in-app notification** without publishing a new release.

See [docs/releasing.md](docs/releasing.md) for the release process and signing setup.

## Build from source

You need **Node.js 22.22.2+**, **Rust 1.90+**, Git, and the platform build dependencies for Tauri.

On Debian/Ubuntu:

```bash
sudo apt update
sudo apt install -y build-essential curl wget file pkg-config cmake unzip \
  libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev \
  librsvg2-dev libasound2-dev
```

Clone and run the desktop app:

```bash
git clone https://github.com/Prince-Sahani137/Veyra.git
cd Veyra
npm ci
npm run tauri dev
```

Build desktop packages:

```bash
# Linux
npm run tauri build -- --bundles deb,appimage

# Windows (MSVC toolchain + Visual Studio C++ build tools)
npm run tauri build -- --bundles nsis
```

Frontend-only preview in a browser (no native audio or filesystem access):

```bash
npm run dev
```

Android builds require JDK 17, the Android SDK/NDK, CMake, and Python 3.12. The current automated target is an ARM64 debug APK:

```bash
npm ci
npm run tauri android init -- --ci
node scripts/android-patch-project.mjs
npm run tauri android build -- --debug --apk --target aarch64 --ci
```

### Checks

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm run prepare:sidecars

cd src-tauri
cargo fmt --all -- --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked
```

More build guides: [Linux](docs/linux-build.md) · [Windows](docs/windows-build.md) · [macOS](docs/macos-build.md) · [APT repository](docs/apt-repository.md).

## Release notes

### 0.2.4

- Added colour themes, blur and corner controls, and a performance mode.
- Removed native Spotify playback; Spotify is remote control and imports only.
- Fixed the sidebar and player bar layout.
- New installs no longer show old in-app notifications.

### 0.2.3

- Fixed slow and unreliable YouTube Music playback on Windows: desktop builds now use the fast native resolver first and fall back to yt-dlp only when needed, avoiding the slow yt-dlp/Deno cold start on most plays.
- Detecting the bundled yt-dlp no longer blocks on a Windows Defender version probe, and the loader still falls back to yt-dlp for cookies, bot checks, and format retries.

### 0.2.2

- Fixed "yt-dlp did not respond in time" on slow or congested YouTube connections: hung clients fall back faster, network operations are bounded, and transient timeouts are no longer cached.
- Fixed songs stalling mid-playback by shortening remote stream read timeouts and bounding reconnect attempts.

### 0.2.1

- Broadcasts now also arrive as native system notifications (desktop and Android).
- Made notification cards solid and higher-contrast so messages and links stay readable over page content.

### 0.2.0

- Added signed in-app desktop updates with one-click install and relaunch.
- Added broadcast in-app notifications and the notification workflow.
- Added in-app yt-dlp updates and ambient desktop wallpaper support.
- Improved playback recovery, gapless/seek behavior, queue safety, library scanning, and large-library responsiveness.
- Fixed Android idle-disconnect and audio-focus recovery issues.
- Published a live signed APT repository for Linux.

### 0.1.3

- Added native macOS support for Apple Silicon and Intel (macOS 14.2+).
- Improved macOS media integration, external links, and `ffmpeg` discovery.
- Hardened YouTube Music downloads and Android playback recovery.

## Legal

Veyra is not affiliated with YouTube, Google, Spotify, Jamendo, or Discord. Provider availability can change independently of Veyra. Spotify support does not decode, stream, or bypass DRM. Review Jamendo track licences before redistribution or other use. YouTube Music support uses unofficial endpoints and yt-dlp; you are responsible for complying with the applicable terms.

Veyra is licensed under **MIT OR Apache-2.0**. See [LICENSE-MIT](LICENSE-MIT) and [LICENSE-APACHE](LICENSE-APACHE).

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo.svg" alt="Veyra" height="36">
  </picture><br>
  <sub>Built with Tauri, React, TypeScript, and Rust.</sub>
</p>
