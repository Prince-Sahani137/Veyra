<p align="center">
  <img src="assets/banner.svg" alt="Veyra" width="100%">
</p>

<p align="center">
  <a href="https://tauri.app"><img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-171717?logo=tauri&logoColor=white"></a>
  <a href="https://react.dev"><img alt="React 19" src="https://img.shields.io/badge/React-19-171717?logo=react&logoColor=white"></a>
  <a href="https://www.rust-lang.org"><img alt="Rust 1.90+" src="https://img.shields.io/badge/Rust-1.90%2B-171717?logo=rust&logoColor=white"></a>
  <img alt="Version" src="https://img.shields.io/badge/version-0.1.2-c8b99f">
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Linux%20%7C%20Windows%20%7C%20Android-171717">
</p>

<p align="center">
  <strong>A music player built around your library, your listening habits, and real audio playback.</strong><br>
  Local music and supported online sources in one carefully designed experience.
</p>

---

## Contents

- [What is Veyra?](#what-is-veyra)
- [How Veyra works](#how-veyra-works)
- [Audio playback pipeline](#audio-playback-pipeline)
- [Music providers](#music-providers)
- [Library, history, and recommendations](#library-history-and-recommendations)
- [Android media integration](#android-media-integration)
- [Features](#features)
- [Platform support and current status](#platform-support-and-current-status)
- [Data, privacy, and credentials](#data-privacy-and-credentials)
- [Install Veyra](#install-veyra)
- [Build from source](#build-from-source)
- [Quality checks](#quality-checks)
- [Repository map](#repository-map)
- [Release process](#release-process)
- [Provider and licensing notes](#provider-and-licensing-notes)

## What is Veyra?

**Veyra** is a cross-platform music player built with **Tauri 2, React 19, TypeScript, and Rust**. It combines a native audio engine with a local music library, discovery tools, online music providers, listening statistics, and a responsive interface for desktop and Android.

The frontend is the presentation and interaction layer. Rust owns playback, provider integration, library persistence, and the commands that connect those systems. On Android, a small Kotlin integration layer connects the same player engine to Android's media session, notification, audio-focus, and foreground-service APIs.

The visual direction is artwork-led: a quiet obsidian and charcoal foundation, warm-sand accents, and glass reserved for the surfaces that benefit from it.

**Project status:** Veyra 0.1.2 has successful Linux and Windows desktop release builds. An ARM64 Android debug APK also builds through GitHub Actions. Android is still an experimental target and is not yet a signed production or Play Store release.

## How Veyra works

Veyra is split into a web-based interface, a native command layer, and platform services. The diagram below shows the main runtime relationships.

~~~mermaid
flowchart TB
    subgraph UI["Presentation layer · React + TypeScript"]
        Screens["Home · Search · Library · Player · Settings"]
        Stores["Zustand stores and React Query"]
        IPC["Typed IPC client"]
        Screens <--> Stores
        Stores <--> IPC
    end

    subgraph Native["Native application · Tauri + Rust"]
        Commands["Tauri command handlers"]
        State["Shared AppState"]
        Engine["Audio engine"]
        DB[("SQLite library database")]
        Providers["Provider registry and adapters"]
        Discovery["Lyrics · recommendations · listening history"]
        Commands <--> State
        State <--> Engine
        State <--> DB
        State <--> Providers
        State <--> Discovery
    end

    IPC <-->|"invoke / typed result"| Commands
    Engine -->|"player state and errors"| Stores

    subgraph Platform["Operating-system integration"]
        Audio["CPAL output backend"]
        Desktop["MPRIS · Windows media controls · tray"]
        Android["Android MediaSession · notification · JNI bridge"]
    end

    Engine --> Audio
    State --> Desktop
    State --> Android
    Audio --> Device["System audio device"]
~~~

### The main pieces

| Layer | Responsibility |
|---|---|
| React UI | Screens, navigation, artwork, transport controls, and user interaction. |
| Zustand / React Query | Frontend player state and native data used by screens. |
| Typed IPC | A typed command map between TypeScript and Tauri; UI code does not directly own the audio engine. |
| Tauri commands | Validate requests and coordinate native services. |
| AppState | Holds the process-wide database, player handle, credentials, and integrations. |
| Rust audio engine | Owns queue traversal, decoder coordination, output recovery, and authoritative playback state. |
| Provider adapters | Normalize provider search results and expose each provider's capabilities. |
| SQLite | Persists the local catalogue, playlists, queue, settings, history, and listening statistics. |
| Platform adapters | Connect the shared player to desktop media controls or Android's media session. |

A normal player action follows this route:

1. A user presses Play, Pause, Next, or Seek in the React interface.
2. The frontend calls a typed command through the IPC client.
3. A Rust command validates the request and reads the needed track or queue data.
4. The player engine performs the operation and returns an authoritative player snapshot.
5. Player events and command results update the visible UI. Platform integrations receive state changes through the native side.

## Audio playback pipeline

Veyra's audio design deliberately keeps file access, network reads, decoding, resampling, and DSP away from the real-time CPAL output callback.

~~~mermaid
flowchart LR
    User["Play a track"]
    Command["Player command"]
    Queue["Queue and track reference"]
    Source{"Track source"}

    Local["Local file"]
    Remote["Provider stream"]
    HTTP["HTTP range source"]

    Decoder["Symphonia decoder worker"]
    Resample["Rubato resampling when required"]
    DSP["DSP chain"]
    Ring["Bounded ring buffer"]
    CPAL["CPAL output callback"]
    Device["Operating-system audio device"]

    User --> Command --> Queue --> Source
    Source -->|"local"| Local --> Decoder
    Source -->|"remote"| Remote --> HTTP --> Decoder
    Decoder --> Resample --> DSP --> Ring --> CPAL --> Device
~~~

### What happens between Play and sound?

- **Track resolution:** A local reference is mapped to a library track. A provider reference is resolved into a playable source when playback starts.
- **Source reading:** Local files and remote HTTP streams share an audio-source interface. Remote reads use bounded, seekable range requests rather than requiring the complete file to download first.
- **Decoding:** Symphonia reads the media container and decodes supported audio formats on a worker thread.
- **Resampling:** Rubato converts decoded samples when the source sample rate differs from the selected output rate.
- **DSP:** The decoder-side DSP chain applies the configured equalizer, preamp, and supported ReplayGain normalization before samples enter the output buffer.
- **Buffer hand-off:** Decoded audio frames are written into a bounded single-producer/single-consumer ring buffer.
- **Output:** CPAL consumes frames and writes them to the active system audio device.

The CPAL callback is kept free of network and file I/O. This separation is important: a slow provider response should not make the operating-system audio callback wait for an HTTP request.

### Queue transitions and recovery

The engine has a command/coordination worker and a separate decoder worker. It can prepare the next queue item before the current track ends, then hand over at the track boundary when gapless playback is enabled.

~~~mermaid
flowchart TD
    Current["Current track playing"]
    Plan["Plan next queue item"]
    Prebuffer["Open and prebuffer standby decoder"]
    Ready{"Standby ready at boundary?"}
    Switch["Hand off to next track"]
    Fallback["Open next track at boundary"]
    Error["Report a playback error or recovery state"]

    Current --> Plan --> Prebuffer --> Ready
    Ready -->|"yes"| Switch --> Current
    Ready -->|"no"| Fallback --> Current
    Prebuffer -->|"open / decode fails"| Error
~~~

The engine also tracks the position that has actually been consumed by the output backend, rather than treating decoder progress as the audible position. When an output route is lost, the engine can attempt to reopen the output and current track at the last audible position.

## Music providers

Providers are adapters, not separate audio engines. They return normalized metadata and declare what capabilities they support. When a provider can supply audio, Veyra resolves its stream and sends it through the same source, decoder, DSP, and output pipeline used for local music.

~~~mermaid
flowchart TD
    Search["Search or discover music"]
    Registry["Enabled provider registry"]
    Capabilities["Check provider capabilities"]
    Results["Normalized tracks, albums, and artists"]
    Select["User selects a track"]
    Playable{"Can Veyra stream this provider?"}
    Resolve["Resolve a fresh stream source"]
    Engine["Shared Veyra audio pipeline"]
    External["External Spotify session"]
    Metadata["Metadata and supported playlist import"]

    Search --> Registry --> Capabilities --> Results --> Select --> Playable
    Playable -->|"yes"| Resolve --> Engine
    Playable -->|"no · Spotify"| Metadata
    Metadata --> External
~~~

| Provider | Search and metadata | Audio inside Veyra | Notes |
|---|:---:|:---:|---|
| **Local library** | Yes | Yes | Reads files from folders added to the desktop library. |
| **Jamendo** | Yes | Yes | Catalogue streams include licence and attribution information. Configure a client ID in Settings. |
| **YouTube Music** | Yes | Yes | Uses yt-dlp and provider-specific resolution. Enabled by default for new installs; can be disabled in Settings. |
| **Spotify** | Yes | No | Metadata, supported playlist import, and remote control of an existing Spotify session. Veyra does not stream Spotify audio. |

### Provider-specific behaviour

- The provider registry stores enabled/disabled state and capability flags in the local database.
- Provider results are normalized into provider-neutral track, album, and artist models.
- Queue entries retain provider metadata rather than relying on a signed stream URL that may expire. A fresh stream can be resolved when the item is played.
- YouTube Music search includes song, album, and artist results. Top results are cached to improve repeat access and playback preparation.
- A provider can be disabled without removing the rest of the application.

For YouTube Music, YouTube may block unauthenticated requests. Veyra supports configuring a browser-exported cookies file where required. Keep that file private and only configure it on a device you control.

## Library, history, and recommendations

The desktop library is stored locally. Scanning, playback reports, playlists, and listening history feed the same database, so the Home page, Stats, and recommendations can use a consistent local view of listening activity.

~~~mermaid
flowchart TD
    Folders["Music folders"]
    Scanner["Library scanner"]
    Tags["Tags and embedded artwork"]
    DB[("SQLite catalogue and artwork index")]
    Actions["Likes · playlists · queue · search"]
    Plays["Completed listening reports"]
    History["Play history and listening totals"]
    Stats["Stats and listening activity"]
    Recommend["Local recommendation engine"]
    Home["Home shelves and Mix Lab seeds"]

    Folders --> Scanner --> Tags --> DB
    Actions <--> DB
    DB --> Plays
    Plays --> History --> DB
    DB --> Stats
    DB --> Recommend --> Home
~~~

The database stores catalogue records, playlists, queue references, favourites, search history, listening history, settings, and statistics. Artwork is cached separately and referenced by the local catalogue.

Recommendations can use local listening history, liked tracks, and favourite artists. Optional online similarity sources include ListenBrainz and Last.fm. These are recommendation inputs; they do not replace Veyra's own playback engine.

## Android media integration

On Android, Kotlin owns the operating-system-facing playback service. It does not decode or output music. The Rust engine remains the source of truth for the track, queue, position, and playback state.

~~~mermaid
sequenceDiagram
    participant Person as User / Android controls
    participant Session as MediaSession
    participant Service as Kotlin PlaybackService
    participant JNI as VeyraBridge / JNI
    participant Rust as Rust player controller
    participant Audio as Rust audio engine

    Person->>Session: Play, pause, next, previous, or seek
    Session->>Service: MediaSession callback
    Service->>JNI: Send native command
    JNI->>Rust: Convert to MediaCommand
    Rust->>Audio: Update the shared player engine
    Audio-->>Rust: New player state
    Rust-->>JNI: Publish player snapshot
    JNI-->>Service: onPlayerState
    Service-->>Session: Update metadata and playback state
    Service-->>Person: Refresh notification and lock-screen controls
~~~

The Android service provides:

- A media notification and lock-screen controls.
- MediaSession metadata and transport actions.
- Audio-focus handling.
- A partial wake lock while playback is active.
- Pause behaviour when headphones or a Bluetooth route disconnects.
- A recovery command when an audio route is invalidated and later becomes available again.

The desktop uses the same native player state for its own integrations: Linux MPRIS, Windows System Media Transport Controls, and the desktop system tray.

## Features

### Playback

- Native Rust playback engine using **CPAL**, **Symphonia**, **Rubato**, and a bounded ring buffer.
- Local playback for MP3, FLAC, WAV, AAC, ALAC, Ogg Vorbis, Opus, AIFF, and supported PCM formats.
- Online playback through providers that expose stream capability.
- Queue management, play next, shuffle, repeat, and sleep timer.
- Seeking, track preloading, and gapless-transition support.
- Output-device selection and recovery handling on supported desktop targets.
- 10-band equalizer and ReplayGain support.
- Audible playback position derived from frames consumed by the output device.

### Library and organisation

- Scan and manage local music folders on desktop.
- Read embedded tags and artwork, with a local artwork cache.
- Search the local catalogue.
- Create, edit, reorder, and manage playlists.
- Like local and online tracks.
- Recently played history and listening statistics.
- Save and manage favourite artists.
- Import playlists from supported Spotify links and accounts.

### Discovery and personalisation

- Home recommendations seeded from listening history, liked tracks, and favourite artists.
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

### Integrations

- Linux MPRIS media controls.
- Windows System Media Transport Controls.
- Desktop system tray integration.
- Discord Rich Presence on supported desktop and Android builds.
- Android media notification, lock-screen controls, MediaSession, audio focus, and foreground playback service.

## Platform support and current status

Veyra has a shared frontend and Rust application core, but platform capabilities are not identical. The table distinguishes current package availability from features that still need Android implementation or device validation.

| Area | Linux desktop | Windows desktop | Android |
|---|---|---|---|
| Current package | DEB, AppImage | NSIS installer | ARM64 debug APK |
| Local folder scanning | Supported | Supported | Native MediaStore / folder scanning is not implemented yet |
| Rust audio engine | Yes | Yes | Android build target exists; validate on a real device |
| System media controls | MPRIS | System Media Transport Controls | MediaSession and notification service |
| Discord Rich Presence | Supported | Supported | Included in supported Android builds |
| Production distribution | Desktop release packages | Desktop release installer | Debug APK only; production signing and store release remain |

### Known limitations

These are intentional status notes, not promises that unfinished features already work:

- **Android local library:** Android still needs a MediaStore scanner, Storage Access Framework folder access, and a file source that can read Android content URIs. The current Android folder picker is not available.
- **Android production release:** The automated workflow builds an ARM64 debug APK. A production signing setup, release APK/AAB, launcher icon variants, and final 16 KB page-size validation remain to be completed.
- **Android YouTube Music:** The embedded yt-dlp bridge builds, but full YouTube support still needs device verification. The Android-compatible yt-dlp EJS / JavaScript-runtime path is not bundled yet; native client fallback may work for some public tracks but should not be assumed to cover every result.
- **Android downloads:** The existing process-based provider download path is not supported on Android yet, and ffmpeg is not bundled there.
- **Android audio focus:** Transient interruptions currently pause playback and resume through output recovery; volume ducking is not implemented in the Rust engine.
- **Android OAuth:** Spotify sign-in still uses a loopback redirect. A deep-link redirect is the more robust mobile flow.
- **Android layout:** Phone navigation and the Now Playing sheet are implemented. Home and Library still need more phone-specific polish, and tablet layouts need dedicated validation.
- **Automatic app updates:** An in-app updater is not implemented yet.
- **Linux package repository:** Releases provide downloadable DEB and AppImage files, but there is no hosted APT repository. Use a local package path when installing a DEB.
- **Windows installer signing:** The current NSIS installer is not code-signed.

The Android implementation notes and milestone plan contain additional engineering details: [ANDROID_PROGRESS.md](ANDROID_PROGRESS.md) and [PHASE_B_PLAN.md](PHASE_B_PLAN.md).

## Data, privacy, and credentials

Veyra is designed around a local library rather than a required hosted account.

- **Library database:** The application stores its catalogue, playlists, queue, settings, and listening history in a local SQLite database in the app data directory.
- **Artwork:** Artwork is cached locally and addressed by content hash.
- **Credentials:** OAuth secrets use the operating-system credential store on desktop (Linux Secret Service and Windows Credential Manager) and Android Keystore through the Kotlin bridge. There is no plaintext or database fallback when the secure credential store is unavailable.
- **Provider cookies:** YouTube Music cookies are user-supplied configuration. Treat the cookies file like a password and never commit it or share it.
- **Cloud sync:** Veyra does not currently provide a Veyra account, hosted library, or cross-device cloud-sync service.

The local database and cache are application data, not a backup service. Back up the app data directory and your original music files separately.

## Install Veyra

### Linux

Download a DEB or AppImage from [GitHub Releases](https://github.com/Prince-Sahani137/Veyra/releases).

Install a DEB:

~~~bash
sudo apt install ./veyra_*.deb
~~~

Or run an AppImage:

~~~bash
chmod +x Veyra_*.AppImage
./Veyra_*.AppImage
~~~

The DEB is a local package install. Veyra does not currently provide a hosted APT repository, so **sudo apt install veyra** is not available.

### Windows

Download and run the Veyra NSIS installer from [GitHub Releases](https://github.com/Prince-Sahani137/Veyra/releases).

The current installer is not code-signed, so Windows may show its normal publisher verification warning.

### Android

The Android workflow currently creates a **debug APK**, not a Play Store release.

1. Open the [Android debug APK workflow](https://github.com/Prince-Sahani137/Veyra/actions/workflows/android.yml).
2. Select a successful run for the branch you want to test. The workflow can also be started manually with **Run workflow**.
3. Download the **veyra-debug-apk** artifact and extract the APK.
4. Install the APK on an ARM64 Android device. Android may ask you to allow installation from the app or browser used to open it.

The workflow runs automatically for pushes to **main** and **android/** branches. For other feature branches, use **Run workflow** and select the branch.

## Build from source

### Requirements

- Node.js **22.22.2 or newer**
- Rust **1.90 or newer**
- Git
- Platform-specific Tauri build dependencies

### Linux development environment

On Debian or Ubuntu, install the native dependencies:

~~~bash
sudo apt update
sudo apt install -y \
  build-essential curl wget file pkg-config cmake unzip \
  libgtk-3-dev libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev librsvg2-dev libasound2-dev
~~~

Clone and install the project:

~~~bash
git clone https://github.com/Prince-Sahani137/Veyra.git
cd Veyra
npm ci
~~~

Run the full Tauri desktop app:

~~~bash
npm run tauri dev
~~~

The Tauri development/build hooks prepare the required desktop sidecars. To run only the frontend in a browser without native playback or filesystem access:

~~~bash
npm run dev
~~~

### Build desktop packages

Linux:

~~~bash
npm run tauri build -- --bundles deb,appimage
~~~

Windows (from a Windows environment with the Rust MSVC toolchain and Visual Studio C++ build tools):

~~~powershell
npm run tauri build -- --bundles nsis
~~~

The tagged desktop release workflow builds the Linux and Windows installers, checks that the version in package.json, tauri.conf.json, and Cargo.toml matches, and publishes a GitHub Release with SHA-256 checksums.

### Android debug build

The Android project uses Tauri's Android tooling, JDK 17, Android SDK/NDK, CMake, and Python 3.12 for the embedded yt-dlp integration.

After installing and configuring the Android toolchain:

~~~bash
npm ci
npm run tauri android init -- --ci
node scripts/android-patch-project.mjs
npm run tauri android build -- --debug --apk --target aarch64 --ci
~~~

The [Android GitHub Actions workflow](https://github.com/Prince-Sahani137/Veyra/actions/workflows/android.yml) configures the build environment and produces the ARM64 debug APK. Some Android integration dependencies are supplied to the workflow through the project's private build configuration.

## Quality checks

Run from the repository root:

~~~bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm run prepare:sidecars
~~~

For Rust checks:

~~~bash
cd src-tauri
cargo fmt --all -- --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked
~~~

A successful CI run confirms the checks that the workflow executed. It does not replace playback testing on real audio hardware or Android device testing.

## Repository map

~~~text
veyra/
├── src/                         React + TypeScript frontend
│   ├── components/              Player, navigation, cards, library UI
│   ├── pages/                   Home, Search, Discover, Library, Stats, Settings
│   ├── hooks/                   Frontend data and player hooks
│   ├── services/                Typed IPC bridge to native commands
│   ├── stores/                  Player, UI, and library state
│   └── styles/                  Theme tokens and responsive styling
├── src-tauri/
│   ├── src/
│   │   ├── audio/               Engine, decoder, DSP, queue, source, CPAL backend
│   │   ├── commands/            Tauri command handlers
│   │   ├── credentials/         OS keyring and Android Keystore abstraction
│   │   ├── database/            SQLite schema, migrations, queries, history
│   │   ├── providers/           Jamendo, Spotify, YouTube Music, provider traits
│   │   ├── recommend/           Local and online recommendation sources
│   │   ├── scanner/             Desktop music-library scanning
│   │   └── platform/            Platform-specific integrations
│   ├── plugins/veyra-android/   Kotlin playback service and JNI bridge
│   └── gen/android/             Generated Android project
├── scripts/                     Sidecar and Android build helpers
├── docs/                        Platform and release guides
└── .github/workflows/           CI, preview, Android, and release workflows
~~~

### Useful implementation entry points

| Area | Main files |
|---|---|
| Application setup and Tauri commands | src-tauri/src/lib.rs |
| Shared process state | src-tauri/src/state.rs |
| Audio engine and coordination | src-tauri/src/audio/engine.rs |
| Audio sources and HTTP range reads | src-tauri/src/audio/source.rs |
| Decoding and resampling | src-tauri/src/audio/decoder.rs |
| DSP and ReplayGain | src-tauri/src/audio/dsp.rs |
| CPAL output callback | src-tauri/src/audio/backend.rs |
| Provider interfaces and capabilities | src-tauri/src/providers/types.rs |
| Provider registry | src-tauri/src/providers/registry.rs |
| Typed frontend IPC | src/services/ipc.ts |
| Android media bridge | src-tauri/src/platform/android_media.rs |
| Android foreground media service | src-tauri/plugins/veyra-android/android/ |

## Release process

The **Build and publish release** workflow runs for tags matching **v*** or can be started manually.

A tagged release:

1. Checks that the three application version fields match the tag.
2. Runs frontend, Rust formatting, lint, and test checks.
3. Builds Linux x86_64 DEB and AppImage packages with the required yt-dlp and Deno sidecars.
4. Builds the Windows x86_64 NSIS installer with the required sidecars.
5. Verifies that all desktop installers exist and generates SHA-256 checksums.
6. Publishes the desktop packages to GitHub Releases.

A manual release-workflow run creates artifacts but does not publish a GitHub Release. Android debug APKs are produced separately by the Android workflow and are not currently included in the desktop release workflow.

See [docs/releasing.md](docs/releasing.md) for the release checklist and versioning requirements.

## Release 0.1.2

- Restored the obsidian, charcoal, graphite, and warm-sand visual direction.
- Reworked the desktop Home page around real library, history, and recommendation data.
- Kept one clear **Open Mix Lab** action on Home.
- Continued the responsive mobile interface and Android native integration.
- Added YouTube Music Top 10 caching and kept YouTube Music enabled by default.
- Improved remote-stream timeout handling and audio startup/recovery behaviour.
- Updated cross-platform CI and build workflows.

## Provider and licensing notes

- Veyra is not affiliated with YouTube, Google, Spotify, Jamendo, or Discord.
- Spotify support is limited to metadata, supported playlist import, and remote control. Veyra does not decode, stream, or bypass DRM for Spotify audio.
- Jamendo tracks may have different licences. Review the licence and attribution shown for each track before redistribution or other use.
- YouTube Music support uses unofficial endpoints and yt-dlp. You are responsible for complying with the terms that apply to the services and content you access.
- Provider availability and behaviour can change independently of Veyra.

## Licence

Veyra is licensed under **MIT OR Apache-2.0**. See **LICENSE-MIT** and **LICENSE-APACHE**.

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo.svg" alt="Veyra" height="36">
  </picture><br>
  <sub>Built with Tauri, React, TypeScript, and Rust.</sub>
</p>
