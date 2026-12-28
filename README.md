<p align="center">
  <img src="assets/banner.svg" alt="Veyra" width="100%">
</p>

<p align="center">
  <a href="https://tauri.app"><img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-171717?logo=tauri&logoColor=white"></a>
  <a href="https://react.dev"><img alt="React 19" src="https://img.shields.io/badge/React-19-171717?logo=react&logoColor=white"></a>
  <a href="https://www.rust-lang.org"><img alt="Rust 1.90+" src="https://img.shields.io/badge/Rust-1.90%2B-171717?logo=rust&logoColor=white"></a>
  <img alt="Version" src="https://img.shields.io/badge/version-0.1.3-c8b99f">
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Linux%20%7C%20Windows%20%7C%20macOS%20%7C%20Android-171717">
</p>

<p align="center">
  <strong>A music player built around your library, your listening habits, and real audio playback.</strong><br>
  Local music and online sources in one carefully designed experience.
</p>

---

## About

**Veyra** is a cross-platform music player built with **Tauri 2, React 19, TypeScript, and Rust**. It combines a native audio engine with a local music library, discovery tools, online music providers, and a responsive interface for desktop and Android.

Playback and core application services live on the native side. The frontend presents and controls that state instead of trying to act as the audio engine itself.

The visual design uses a quiet obsidian and charcoal foundation, warm-sand accents, and artwork-led layouts. The desktop and mobile interfaces adapt to their respective screen sizes.

## Screens and experience

- **Home:** Listening-based shelves, quick access to your library, recommendations, recently played music, and the Mix Lab entry point.
- **Search and Discover:** Find music across enabled providers, browse artists and albums, and explore recommendations.
- **Your Library:** Browse folders, tracks, albums, artists, playlists, and liked songs.
- **Now Playing:** Artwork, playback controls, queue, progress seeking, and lyrics.
- **Stats:** Listening activity, play counts, top songs, and top artists.
- **Settings:** Configure playback, appearance, library folders, providers, lyrics, and integrations.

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
- Discord Rich Presence on supported desktop builds (Linux, Windows and macOS) and Android builds.
- Android playback service integration with native media-session, notification, and audio-focus handling.

## Music providers

Veyra keeps provider capabilities separate so it is clear where a track comes from and what actions are available.

| Provider | Search / metadata | Audio playback in Veyra | Details |
|---|:---:|:---:|---|
| **Local library** | Yes | Yes | Plays files from folders you add. |
| **Jamendo** | Yes | Yes | Catalogue tracks include their licence and attribution information. Configure your client ID in Settings. |
| **YouTube Music** | Yes | Yes | Enabled by default. Uses yt-dlp; desktop builds bundle the required yt-dlp and Deno sidecars. Track downloads also require `ffmpeg` on `PATH`. |
| **Spotify** | Yes | No | Metadata, supported playlist import, and remote control of an existing Spotify session. Veyra does not stream Spotify audio. |

YouTube Music search includes song, album, and artist results. Top results are cached to improve repeat access and playback preparation. You can disable the provider in **Settings → Providers**.

For YouTube Music, Veyra may need a browser-exported cookies.txt when YouTube blocks unauthenticated requests. Keep that file private and only configure it on a device you control.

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

    sudo apt install ./veyra_*.deb

Or download the AppImage, make it executable, and run it:

    chmod +x Veyra_*.AppImage
    ./Veyra_*.AppImage

The DEB is a local package install. Veyra does not currently provide a hosted APT repository, so sudo apt install veyra is not available.

### Install on Windows

Download and run the Veyra NSIS EXE installer from the latest GitHub Release.

### Install on Android

Download the veyra-debug-apk artifact from a successful Android Actions run, extract the APK, and install it on an ARM64 Android device. Debug APKs are for testing and are not signed production Play Store releases.

### Install on macOS

See [docs/macos-installation.md](docs/macos-installation.md) for complete instructions including:

- Choosing Apple Silicon vs Intel
- DMG and ZIP installation
- Gatekeeper "Open Anyway" approval
- SHA-256 checksum verification
- Updating and uninstalling
- Common problems

The macOS build publishes only what CI can verify. The physical-hardware tests
that are still outstanding are tracked in
[docs/macos-testing-checklist.md](docs/macos-testing-checklist.md).

## Build from source

### Requirements

- Node.js **22.22.2 or newer**
- Rust **1.90 or newer**
- Git
- Platform-specific Tauri build dependencies

On Debian or Ubuntu, install the native dependencies:

    sudo apt update
    sudo apt install -y build-essential curl wget file pkg-config cmake unzip libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libasound2-dev

### Run the desktop development build

    git clone https://github.com/Prince-Sahani137/Veyra.git
    cd Veyra
    npm ci
    npm run tauri dev

The Tauri development/build hooks prepare the required desktop sidecars automatically. To run the frontend in a browser without native playback or filesystem access:

    npm run dev

### Build desktop packages

Linux:

    npm run tauri build -- --bundles deb,appimage

Windows (from a Windows environment with the Rust MSVC toolchain and Visual Studio C++ build tools):

    npm run tauri build -- --bundles nsis

The release workflow builds the desktop installers, signs the in-app updater bundles, publishes `latest.json`, and attaches everything to the GitHub Release when a matching version tag is pushed. Desktop builds check for updates on launch and offer a one-click update and restart; Android updates still come from the APK. See [docs/releasing.md](docs/releasing.md).

### Android build

The Android project uses Tauri's Android tooling, JDK 17, Android SDK/NDK, CMake, and Python 3.12 for the embedded yt-dlp integration. The current automated Android target builds an **ARM64 debug APK**.

After installing the Android toolchain and configuring the Android target:

    npm ci
    npm run tauri android init -- --ci
    node scripts/android-patch-project.mjs
    npm run tauri android build -- --debug --apk --target aarch64 --ci

The Android GitHub Actions workflow configures the build environment and produces the veyra-debug-apk artifact. Some Android integration dependencies are supplied to the workflow through the project's private build configuration.

## Quality checks

Run from the repository root:

    npm ci
    npm run lint
    npm run typecheck
    npm test
    npm run build
    npm run prepare:sidecars

For Rust checks:

    cd src-tauri
    cargo fmt --all -- --check
    cargo clippy --all-targets --locked -- -D warnings
    cargo test --locked

The repository has GitHub Actions workflows for desktop CI, cross-platform preview builds, Android debug APKs, and tagged desktop releases. A successful CI run confirms the checks and build steps in that workflow; it does not replace playback testing on physical audio hardware.

## Project structure

    veyra/
    ├── src/                         React + TypeScript frontend
    │   ├── components/              Player, navigation, cards, library UI
    │   ├── pages/                   Home, Search, Discover, Library, Stats, Settings
    │   ├── hooks/                   Frontend data and player hooks
    │   ├── services/                Typed bridge to native commands
    │   ├── stores/                  Player, UI, and library state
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
    └── .github/workflows/           CI, preview, Android, and release workflows

## Release 0.1.3

### What changed

- Added native macOS support for Apple Silicon and Intel (macOS 14.2+): `.app`
  bundle, DMG and ZIP packages, Now Playing / Control Center integration,
  hardware media keys, and Apple Keychain credential storage.
- Fixed external links and YouTube Music downloads on macOS, including
  discovery of Homebrew/MacPorts `ffmpeg` from Finder-launched apps.
- Hardened desktop YouTube Music downloads with pinned, SHA-256 verified
  yt-dlp releases, process-group cleanup on timeouts, and ffmpeg preflight hints.
- Moved credential-store calls off the main thread for import readiness and
  Spotify disconnect.
- Improved Android playback recovery after audio interruptions and preferred
  native streams.
- Added signed APT repository publishing when signing secrets are configured.
- Updated CI, macOS native builds, and tagged release packaging.

### Release packages

The tagged desktop release workflow produces:

- Linux x86_64 DEB
- Linux x86_64 AppImage
- Windows x86_64 NSIS EXE
- macOS Apple Silicon DMG and ZIP
- macOS Intel DMG and ZIP
- One combined `SHA256SUMS.txt` covering all seven files

The Android ARM64 debug APK is produced separately by the Android Actions workflow.

`v0.1.2` was tagged before macOS packaging existed, so that release contains only
the Linux, Windows and checksum assets. macOS packages ship starting with 0.1.3.

## Legal and provider notes

- Veyra is not affiliated with YouTube, Google, Spotify, Jamendo, or Discord.
- Spotify support is limited to metadata, supported playlist import, and remote control. Veyra does not decode, stream, or bypass DRM for Spotify audio.
- Jamendo tracks may have different licences. Review the licence and attribution shown for each track before redistribution or other use.
- YouTube Music support uses unofficial endpoints and yt-dlp. You are responsible for complying with the terms that apply to the services and content you access.
- Provider availability and behaviour can change independently of Veyra.

## Licence

Veyra is licensed under **MIT OR Apache-2.0**. See [LICENSE-MIT](LICENSE-MIT) and [LICENSE-APACHE](LICENSE-APACHE).

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo.svg" alt="Veyra" height="36">
  </picture><br>
  <sub>Built with Tauri, React, TypeScript, and Rust.</sub>
</p>
