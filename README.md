<p align="center">
  <img src="assets/banner.svg" alt="Veyra" width="100%">
</p>

<p align="center">
  <a href="https://tauri.app"><img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-171717?logo=tauri&logoColor=white"></a>
  <a href="https://react.dev"><img alt="React 19" src="https://img.shields.io/badge/React-19-171717?logo=react&logoColor=white"></a>
  <a href="https://www.rust-lang.org"><img alt="Rust 1.90+" src="https://img.shields.io/badge/Rust-1.90%2B-171717?logo=rust&logoColor=white"></a>
  <img alt="Version" src="https://img.shields.io/badge/version-0.2.0-c8b99f">
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Linux%20%7C%20Windows%20%7C%20macOS%20%7C%20Android-171717">
</p>

<p align="center">
  <strong>A music player built around your library, your listening habits, and real audio playback.</strong><br>
  Local music and online sources in one carefully designed experience.
</p>

---

## Contents

- [Overview](#overview)
- [Screens](#screens)
- [Features](#features)
- [Music providers](#music-providers)
- [Updates and announcements](#updates-and-announcements)
- [Platforms and downloads](#platforms-and-downloads)
- [Build from source](#build-from-source)
- [Quality checks](#quality-checks)
- [Project structure](#project-structure)
- [Release notes](#release-notes)
- [Legal and licence](#legal-and-licence)

## Overview

**Veyra** is a cross-platform music player built with **Tauri 2, React 19, TypeScript, and Rust**. It combines a native audio engine with a local music library, discovery tools, online music providers, and a responsive interface for desktop and Android.

Playback and core application services live on the native side. The frontend presents and controls that state instead of trying to act as the audio engine itself.

The visual design uses a quiet obsidian and charcoal foundation, warm-sand accents, and artwork-led layouts. The desktop and mobile interfaces adapt to their respective screen sizes.

## Screens

- **Home:** Listening-based shelves, quick access to your library, recommendations, recently played music, and the Mix Lab entry point.
- **Search and Discover:** Find music across enabled providers, browse artists and albums, and explore recommendations.
- **Your Library:** Browse folders, tracks, albums, artists, playlists, and liked songs.
- **Now Playing:** Artwork, playback controls, queue, progress seeking, and lyrics.
- **Stats:** Listening activity, play counts, top songs, and top artists.
- **Settings:** Configure playback, appearance, library folders, providers, lyrics, updates, and integrations.

## Features

### Playback

- Native playback engine built with **CPAL**, **Symphonia**, **Rubato**, and a ring buffer.
- Local playback for MP3, FLAC, WAV, AAC, ALAC, Ogg Vorbis, Opus, AIFF, and supported PCM formats.
- Online playback through providers that Veyra supports.
- Queue management, play next, shuffle, repeat, and sleep timer.
- Seeking, track preloading, and gapless-transition support.
- Output-device selection and recovery handling.
- 10-band equalizer and ReplayGain support.
- Playback position based on audio consumed by the output device rather than only decoder progress.

The real-time audio callback is kept separate from decoding and network work. This helps prevent slow file or stream operations from blocking the output callback.

### Library and organisation

- Scan and manage local music folders.
- Read embedded tags and artwork, with a local artwork cache.
- Search your local catalogue.
- Create and manage playlists.
- Like local and online tracks.
- Recently played history and listening statistics.
- Save and manage favourite artists.
- Import playlists from supported Spotify links and accounts.

### Discovery and personalisation

- Home recommendations seeded from your listening history, liked tracks, and favourite artists.
- Mix Lab and Discover shelves.
- Quick access to frequently played and saved music.
- Local recommendations that can work without an online recommendation account.
- Optional online similarity sources, including ListenBrainz and Last.fm.
- Hide tracks from future recommendations.

### Lyrics and listening stats

- Synced lyrics with current-line highlighting.
- Optional online lyric lookup through LRCLIB.
- Local LRC files take priority when available.
- Listening activity graph, top artists, top songs, total plays, and listening time.
- Online listening history is included where provider metadata is available.

### Desktop and Android integrations

- Linux **MPRIS** media controls, Windows **System Media Transport Controls**, and macOS **Now Playing / Control Center**.
- Desktop system tray integration on Linux and Windows, plus a macOS menu bar icon with close-to-tray.
- Discord Rich Presence on supported desktop builds (Linux, Windows, and macOS) and Android builds.
- Android playback service integration with native media-session, notification, and audio-focus handling.
- In-app update notifier with one-click update and restart on desktop builds.
- In-app broadcast announcements that work without publishing a new release.

## Music providers

Veyra keeps provider capabilities separate so it is clear where a track comes from and what actions are available.

| Provider | Search / metadata | Audio playback in Veyra | Details |
|---|:---:|:---:|---|
| **Local library** | Yes | Yes | Plays files from folders you add. |
| **Jamendo** | Yes | Yes | Catalogue tracks include their licence and attribution information. Configure your client ID in Settings. |
| **YouTube Music** | Yes | Yes | Enabled by default. Uses yt-dlp; desktop builds bundle the required yt-dlp and Deno sidecars. Track downloads also require `ffmpeg` on `PATH`. |
| **Spotify** | Yes | No | Metadata, supported playlist import, and remote control of an existing Spotify session. Veyra does not stream Spotify audio. |

YouTube Music search includes song, album, and artist results. Top results are cached to improve repeat access and playback preparation. You can disable the provider in **Settings → Providers**.

For YouTube Music, Veyra may need a browser-exported `cookies.txt` when YouTube blocks unauthenticated requests. Keep that file private and only configure it on a device you control.

## Updates and announcements

### Automatic app updates

Desktop builds check the latest release manifest on launch and every six hours. When a newer version is available, Veyra shows a persistent update card with release notes, download progress, and a one-click update-and-restart action. You can dismiss it with **Later** or retry after a failure.

- Supported: Linux AppImage, Windows NSIS installer, and macOS app bundles.
- Not supported: Android (install the newer APK manually) and browser preview builds.
- Linux DEB installs are not updated by the in-app updater; use the APT repository or install a newer DEB manually.
- Installs from `0.1.3` or earlier do not include the updater and need one manual install of a newer build.

Releases are signed with the Tauri updater key, and the workflow publishes `latest.json` and `*.sig` assets alongside the installers. See [docs/releasing.md](docs/releasing.md) for the signing setup, release process, and asset list.

### Custom in-app announcements

The maintainer can broadcast a notification without cutting a new app release:

1. Open **Actions → Send in-app notification → Run workflow** on GitHub.
2. Enter a title, message, and level (`info`, `warning`, or `critical`).
3. Optionally add a link, an expiry time, or a stable ID to replace an existing notification later.
4. To remove a notification, run the workflow with **Remove** enabled and the matching ID.

Notifications are read from the `notifications` branch on launch and every 30 minutes on desktop, Android, and browser development builds. They appear as persistent cards, can link to an external page, and are dismissed individually. Malformed, expired, or offline manifests fail silently so they never block the app.

## Platforms and downloads

| Platform | Current build | Distribution status |
|---|---|---|
| **Linux x86_64** | DEB and AppImage | Desktop release packages are built by GitHub Actions. |
| **Windows x86_64** | NSIS EXE installer | Desktop release installer is built by GitHub Actions. |
| **macOS Apple Silicon** | DMG and ZIP | Desktop release packages are built by GitHub Actions. |
| **macOS Intel** | DMG and ZIP | Desktop release packages are built by GitHub Actions. |
| **Android ARM64** | Debug APK | Experimental target; APK is built by the Android workflow and is not currently part of the desktop release workflow. |

Get desktop packages from [GitHub Releases](https://github.com/Prince-Sahani137/Veyra/releases).

For the Android debug APK, open [GitHub Actions](https://github.com/Prince-Sahani137/Veyra/actions/workflows/android.yml), select a successful **Android debug APK** run, and download the **veyra-debug-apk** artifact.

### Install on Linux

Download the DEB from the Releases page, then install it:

```bash
sudo apt install ./veyra_*.deb
```

Or download the AppImage, make it executable, and run it:

```bash
chmod +x Veyra_*.AppImage
./Veyra_*.AppImage
```

The DEB is a local package install. Veyra does not currently provide a hosted APT repository, so `sudo apt install veyra` is not available.

### Install on Windows

Download and run the Veyra NSIS EXE installer from the latest GitHub Release.

### Install on macOS

See [docs/macos-installation.md](docs/macos-installation.md) for complete instructions, including:

- Choosing Apple Silicon vs. Intel
- DMG and ZIP installation
- Gatekeeper "Open Anyway" approval
- SHA-256 checksum verification
- Updating and uninstalling
- Common problems

The macOS build publishes only what CI can verify. The physical-hardware tests that are still outstanding are tracked in [docs/macos-testing-checklist.md](docs/macos-testing-checklist.md).

### Install on Android

Download the `veyra-debug-apk` artifact from a successful Android Actions run, extract the APK, and install it on an ARM64 Android device. Debug APKs are for testing and are not signed production Play Store releases.

## Build from source

### Requirements

- Node.js **22.22.2 or newer**
- Rust **1.90 or newer**
- Git
- Platform-specific Tauri build dependencies

On Debian or Ubuntu, install the native dependencies:

```bash
sudo apt update
sudo apt install -y build-essential curl wget file pkg-config cmake unzip \
  libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev \
  librsvg2-dev libasound2-dev
```

### Run the desktop development build

```bash
git clone https://github.com/Prince-Sahani137/Veyra.git
cd Veyra
npm ci
npm run tauri dev
```

The Tauri development/build hooks prepare the required desktop sidecars automatically. To run the frontend in a browser without native playback or filesystem access:

```bash
npm run dev
```

### Build desktop packages

Linux:

```bash
npm run tauri build -- --bundles deb,appimage
```

Windows (from a Windows environment with the Rust MSVC toolchain and Visual Studio C++ build tools):

```bash
npm run tauri build -- --bundles nsis
```

The release workflow builds the desktop installers, signs the in-app updater bundles, publishes `latest.json`, and attaches everything to the GitHub Release when a matching version tag is pushed. See [docs/releasing.md](docs/releasing.md) for details.

### Build Android

The Android project uses Tauri's Android tooling, JDK 17, Android SDK/NDK, CMake, and Python 3.12 for the embedded yt-dlp integration. The current automated Android target builds an **ARM64 debug APK**.

After installing the Android toolchain and configuring the Android target:

```bash
npm ci
npm run tauri android init -- --ci
node scripts/android-patch-project.mjs
npm run tauri android build -- --debug --apk --target aarch64 --ci
```

The Android GitHub Actions workflow configures the build environment and produces the `veyra-debug-apk` artifact. Some Android integration dependencies are supplied to the workflow through the project's private build configuration.

## Quality checks

Run from the repository root:

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm run prepare:sidecars
```

For Rust checks:

```bash
cd src-tauri
cargo fmt --all -- --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked
```

The repository has GitHub Actions workflows for desktop CI, cross-platform preview builds, Android debug APKs, custom in-app notifications, and tagged desktop releases. A successful CI run confirms the checks and build steps in that workflow; it does not replace playback testing on physical audio hardware.

## Project structure

```text
veyra/
├── src/                         React + TypeScript frontend
│   ├── components/              Player, navigation, cards, notifications, library UI
│   ├── pages/                   Home, Search, Discover, Library, Stats, Settings
│   ├── hooks/                   Frontend data and player hooks
│   ├── services/                Native bridge, updater, and notification helpers
│   ├── stores/                  Player, UI, update, notification, and library state
│   └── styles/                  Theme tokens and responsive styling
├── src-tauri/
│   ├── src/
│   │   ├── audio/               Decoder, output, DSP, queue, stream sources
│   │   ├── commands/            Tauri command handlers
│   │   ├── database/            SQLite storage and migrations
│   │   ├── providers/           Local, Jamendo, Spotify, YouTube Music
│   │   ├── scanner/             Local library scanner
│   │   ├── recommend/           Recommendation logic
│   │   └── media/               Desktop media integrations
│   ├── plugins/veyra-android/   Android playback and platform bridge
│   └── gen/android/             Generated Android project
├── scripts/                     Sidecar and Android build helpers
├── docs/                        Platform and release guides
└── .github/workflows/           CI, preview, Android, release, and notify workflows
```

## Release notes

### 0.2.0

- Added signed in-app updates on desktop: Veyra checks for updates at launch and every six hours, shows release notes and download progress, and can update, install, and relaunch in one click.
- Added manual update controls and current-version details in Settings and the mobile About screen.
- Added custom in-app broadcasts with the **Send in-app notification** GitHub Actions workflow and an announcement notifier on desktop, Android, and browser development builds.
- Hardened audio playback, queue handling, library scanning, YouTube Music downloads, and Android focus/route recovery.
- Made synthetic audio tests deterministic across Linux, Windows, and macOS to keep CI reliable.
- Added signed APT repository publishing when signing secrets are configured.

`0.1.3` and earlier installs do not include the updater or broadcast notifier, so `0.2.0` needs one manual install. After that, desktop updates are delivered in-app.

The tagged desktop release workflow publishes:

- Linux x86_64 DEB and AppImage
- Windows x86_64 NSIS EXE
- macOS Apple Silicon and Intel DMG and ZIP packages
- macOS `.app.tar.gz` updater archives
- `.sig` updater signatures for the AppImage, NSIS installer, and both macOS archives
- `latest.json` updater manifest
- One combined `SHA256SUMS.txt` covering all shipped release files

The Android ARM64 debug APK is produced separately by the Android Actions workflow.

### 0.1.3

- Added native macOS support for Apple Silicon and Intel (macOS 14.2+): `.app` bundle, DMG and ZIP packages, Now Playing / Control Center integration, hardware media keys, and Apple Keychain credential storage.
- Fixed external links and YouTube Music downloads on macOS, including discovery of Homebrew/MacPorts `ffmpeg` from Finder-launched apps.
- Hardened desktop YouTube Music downloads with pinned, SHA-256 verified yt-dlp releases, process-group cleanup on timeouts, and ffmpeg preflight hints.
- Moved credential-store calls off the main thread for import readiness and Spotify disconnect.
- Improved Android playback recovery after audio interruptions and preferred native streams.
- Added signed APT repository publishing when signing secrets are configured.
- Updated CI, macOS native builds, and tagged release packaging.

`v0.1.2` was tagged before macOS packaging existed, so that release contains only the Linux, Windows, and checksum assets. macOS packages ship starting with 0.1.3.

## Legal and licence

- Veyra is not affiliated with YouTube, Google, Spotify, Jamendo, or Discord.
- Spotify support is limited to metadata, supported playlist import, and remote control. Veyra does not decode, stream, or bypass DRM for Spotify audio.
- Jamendo tracks may have different licences. Review the licence and attribution shown for each track before redistribution or other use.
- YouTube Music support uses unofficial endpoints and yt-dlp. You are responsible for complying with the terms that apply to the services and content you access.
- Provider availability and behaviour can change independently of Veyra.

Veyra is licensed under **MIT OR Apache-2.0**. See [LICENSE-MIT](LICENSE-MIT) and [LICENSE-APACHE](LICENSE-APACHE).

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo.svg" alt="Veyra" height="36">
  </picture><br>
  <sub>Built with Tauri, React, TypeScript, and Rust.</sub>
</p>
