<p align="center">
  <img src="assets/banner.svg" alt="Veyra" width="100%">
</p>

<p align="center">
  <a href="https://tauri.app"><img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-000000?logo=tauri&logoColor=white"></a>
  <a href="https://www.rust-lang.org"><img alt="Rust 1.90+" src="https://img.shields.io/badge/Rust-1.90%2B-000000?logo=rust&logoColor=white"></a>
  <a href="https://react.dev"><img alt="React 19" src="https://img.shields.io/badge/React-19-000000?logo=react&logoColor=white"></a>
  <img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-000000?logo=typescript&logoColor=white">
  <img alt="Platforms" src="https://img.shields.io/badge/Linux%20%C2%B7%20Windows-000000">
  <img alt="Status" src="https://img.shields.io/badge/status-pre--release-000000">
</p>

<p align="center">
  <b>A native desktop music player with a real audio engine.</b><br>
  Local library first. Honest about every provider. Playback lives in Rust.
</p>

---

## Contents

- [What is Veyra?](#what-is-veyra)
- [Features](#features)
- [How it works](#how-it-works)
  - [Architecture](#architecture)
  - [The audio pipeline](#the-audio-pipeline)
  - [Library scanning](#library-scanning)
  - [Providers](#providers)
  - [YouTube Music (included by default; personal use)](#youtube-music-included-by-default-personal-use)
  - [Recommendations](#recommendations)
  - [Lyrics](#lyrics)
  - [OS integrations](#os-integrations)
  - [Data model](#data-model)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Building and packaging](#building-and-packaging)
- [Project structure](#project-structure)
- [Frontend and backend contract](#frontend-and-backend-contract)
- [Quality checks](#quality-checks)
- [Platform status](#platform-status)
- [Documentation](#documentation)
- [Design principles](#design-principles)
- [Legal notes](#legal-notes)
- [Licence](#licence)

---

## What is Veyra?

Veyra is a desktop music player built with **Tauri 2, React 19 and Rust**. It plays your own files through a purpose-built audio engine (not a web `<audio>` tag), organises them in a SQLite library, and can optionally pull in music from other sources through a provider layer that states plainly what each source can and cannot do.

The interface is a dark, quiet canvas where the artwork is the colour. All the real work (decoding, playback state, scanning, search, recommendations) happens in Rust. The UI is a projection of that state, so the window, the tray, the media keys and Discord can never disagree about what is playing.

## Features

### Playback
- **Native audio engine**: `cpal` for output, `symphonia` for decoding, `rubato` for resampling, with a lock-free ring buffer between decoder and device.
- **Formats**: MP3, FLAC, WAV, AAC, ALAC, Ogg Vorbis, Opus and PCM.
- **Gapless playback**: the next track is pre-decoded into the same buffer, so the output stream is never torn down between tracks. Shuffle and repeat aware.
- **10-band equalizer** with presets, plus **ReplayGain** (track or album) from file tags.
- **Output device selection** with automatic recovery when a device disappears.
- **Dark and light themes.**
- **Truthful position**: the playhead is computed from frames the device has actually consumed, not from decoder progress.
- Queue with shuffle history, repeat modes, play next, move up and down from the track menu, and a **sleep timer** (including "end of track").

### Library
- **Cancellable, incremental folder scanner** (`walkdir` + `lofty`) that only re-reads files whose size or modified time changed.
- **Full-text search** over your library (SQLite FTS5).
- Embedded artwork extraction with a hashed on-disk cache, falling back to `cover.jpg` / `folder.jpg`.
- **Liked songs, playlists** (create, rename, reorder, save the queue as a playlist), recently played, play history and search history, all stored locally.
- **Playlist import** from Spotify or a file, matched against your library first, then other enabled providers. Unmatched rows are kept so you can search for them manually.

### Discovery
- **Personalised Home** built from your own listening history, with an offline similarity engine that is always on.
- Optional **"Local + online" mode** that also asks ListenBrainz Labs and Last.fm for similar artists. Results are cached.
- **Don't recommend** to remove a track from future suggestions.

### Lyrics
- **Synced lyrics** with a highlighted current line.
- A `Song.lrc` file next to `Song.flac` always wins. Optional online lookup through LRCLIB, off until you turn it on.

### Providers
- **Local files**: your own music, always available.
- **Jamendo**: Creative Commons catalogue with per-track licence and attribution.
- **Spotify**: metadata search and **remote control of your existing Spotify session** (no audio is streamed or decoded by Veyra).
- **YouTube Music**: included and enabled by default, powered by bundled `yt-dlp` and Deno sidecars.

### Desktop integration
- **MPRIS** on Linux and **System Media Transport Controls** on Windows, so media keys and `playerctl` work.
- **Tray** icon and close-to-tray.
- **Discord Rich Presence**, opt-in and off by default.
- Provider secrets stored in the OS keyring (Secret Service on Linux, Credential Manager on Windows).

## How it works

### Architecture

The golden rule: **`PlayerState` lives in Rust, and everything else is a subscriber.**

```mermaid
flowchart TB
  subgraph UI["WebView  ·  React 19"]
    direction LR
    Pages["Pages and components"] --> Stores["Zustand stores<br/>player · ui · library"]
    Pages --> Query["TanStack Query<br/>provider data"]
  end

  subgraph Core["Rust core  ·  Tauri 2"]
    direction TB
    Cmd["Command handlers<br/>validate, then delegate"]
    Player["PlayerService<br/>authoritative PlayerState"]
    Engine["Audio engine<br/>dedicated thread"]
    Providers["Provider registry<br/>local · Jamendo · Spotify · YouTube Music"]
    Scan["Scanner<br/>bounded worker pool"]
    Rec["Recommendation engine"]
    Lyr["Lyrics resolver"]
    DB[("SQLite<br/>WAL, one writer")]
    Cmd --> Player
    Cmd --> Providers
    Cmd --> Scan
    Cmd --> Rec
    Cmd --> Lyr
    Player --> Engine
    Scan --> DB
    Rec --> DB
    Player --> DB
  end

  subgraph OS["Operating system"]
    direction LR
    Device["Audio device"]
    Media["MPRIS / SMTC<br/>media keys · tray"]
    Discord["Discord IPC"]
    Keyring["OS keyring"]
  end

  UI -- "invoke (commands)" --> Cmd
  Player -. "events (push)" .-> UI
  Engine --> Device
  Player -.-> Media
  Player -.-> Discord
  Providers --> Keyring
```

Rules that keep it responsive:

- The **audio callback** only reads from a ring buffer and applies gain. No allocation, no locks, no logging.
- **Decoding** runs on dedicated threads, so a slow decode can never stall the UI.
- **Database access** goes through a single writer connection in WAL mode.
- Every command returns quickly or reports progress through events.

### The audio pipeline

```mermaid
flowchart LR
  Src["Source<br/>file or HTTP stream"] --> Dec["symphonia<br/>probe + decode"]
  Dec --> DSP["DSP<br/>10-band EQ · ReplayGain"]
  DSP --> SRC["rubato<br/>resample to device rate"]
  SRC --> Ring[("Lock-free<br/>ring buffer")]
  Ring --> CB["cpal callback<br/>gain ramp · frame counter"]
  CB --> Out["Audio device"]
  CB -. "consumed frames" .-> Pos["Playback position<br/>about 2 Hz to the UI"]
```

- **DSP runs on the decoder thread**, so the real-time callback stays trivial.
- **Seeking** resets the decoder, flushes the ring and refills it.
- **Gapless**: the next item is chosen by the queue navigator (shuffle and repeat aware) and decoded into the same ring with generation-tagged frames, so stale audio from a replaced track is rejected.
- **Device errors** keep the native error text, retry with backoff and fall back to the default device while preserving the saved preference.

### Library scanning

```mermaid
flowchart LR
  F["Music folders"] --> W["walkdir<br/>extension allow-list"]
  W --> C{"Path, size and<br/>mtime changed?"}
  C -- "no" --> Skip["Skip"]
  C -- "yes" --> T["lofty<br/>tags + embedded art"]
  T --> A["Hash artwork<br/>write to cache"]
  A --> S[("SQLite<br/>tracks + FTS5 index")]
  S --> E["Events<br/>library:scan · library:changed"]
```

Supported extensions: `mp3 flac wav ogg oga opus m4a aac aiff alac`. Missing tags fall back to the filename and are marked as such, so the UI never pretends the data came from the file.

### Providers

A provider is only allowed to **stream audio** if it has a documented right to. Everything else is labelled honestly in the UI.

| Provider | Search | Plays audio in Veyra | Notes |
|---|:---:|:---:|---|
| **Local files** | Yes (FTS5) | Yes | Your own files, no account |
| **Jamendo** | Yes | Yes | Creative Commons, licence and attribution shown per track. You supply your own client ID |
| **Spotify** | Yes | No | Metadata and remote control of an existing session. PKCE login, bring your own client ID, Premium needed for control |
| **YouTube Music** | Yes | Yes | Included and enabled by default; bundled `yt-dlp`; personal use only |

### YouTube Music (included by default; personal use)

YouTube Music is compiled into every normal build, enabled by default for new installs, and uses the bundled `yt-dlp` executable and Deno JavaScript runtime. You can turn it off in **Settings → Providers**. Existing installations receive the default through a database migration; an explicit previous opt-out is preserved.

```mermaid
sequenceDiagram
  autonumber
  participant UI as React UI
  participant R as Rust provider
  participant IT as YouTube Music<br/>search API
  participant Y as yt-dlp
  participant E as Audio engine

  UI->>R: provider_search("artist or song")
  R->>IT: songs, artists and albums
  IT-->>R: full metadata and artwork
  Note over R,IT: if the direct request fails,<br/>songs fall back to yt-dlp flat search
  R-->>UI: results

  UI->>R: play this track
  R->>Y: resolve stream URL
  alt YouTube asks "confirm you are not a bot"
    R->>Y: retry with another client<br/>android_vr, tv, mweb, web_safari
    Note over R,Y: the client that worked is remembered
  end
  Y-->>R: https stream URL
  R->>E: validate URL, then decode and play
  E-->>UI: player:state events
```

- **Search** talks to YouTube Music directly for songs, artists and albums, so results arrive with artist, album, duration and artwork already filled in.
- **Playback and downloads** go through `yt-dlp`. If YouTube answers with its bot check, Veyra retries with other client identities and remembers the one that worked.
- **Still blocked?** In **Settings → Providers → YouTube Music** choose a `cookies.txt` exported from a browser where you are signed in. It stays on your machine and is only passed to `yt-dlp`.
- Veyra bundles standalone `yt-dlp` and Deno executables for supported targets. If YouTube changes its endpoints, a newer Veyra release may be needed; you can also provide a separately updated binary through `VEYRA_YTDLP`.
- Artist pages list an artist's songs and play them as a queue. "Made for you" rows on Home can include YouTube Music radios when the provider is enabled.

### Recommendations

The engine is deliberately transparent: it ranks your own library, only asks online sources when you choose **Local + online**, and caches everything so Home paints instantly.

```mermaid
flowchart LR
  H["Your history<br/>plays · likes"] --> L["Local co-occurrence<br/>offline, always on"]
  H --> O{"Mode:<br/>Local + online?"}
  O -- "yes" --> LB["ListenBrainz Labs"]
  O -- "yes" --> LF["Last.fm<br/>(your API key)"]
  L --> M["Merge similar artists"]
  LB --> M
  LF --> M
  M --> R["Resolve playable tracks<br/>local, then Jamendo,<br/>then YouTube Music if enabled"]
  R --> X["Filter: Don't recommend"]
  X --> K[("Cache")]
  K --> Home["Home shelves"]
```

### Lyrics

```mermaid
flowchart LR
  T["Now playing"] --> A{"Local .lrc<br/>beside the file?"}
  A -- "yes" --> Show["Synced or plain lyrics"]
  A -- "no" --> B{"Online lyrics<br/>turned on?"}
  B -- "no" --> None["Offer to enable LRCLIB"]
  B -- "yes" --> C["LRCLIB lookup<br/>title and artist only"]
  C --> D[("Cache by track")]
  D --> Show
```

### OS integrations

Every integration sends its commands into the same controller as the UI, and reads the same state.

```mermaid
flowchart LR
  State(("PlayerState")) --> UI["Window"]
  State --> MP["MPRIS · SMTC"]
  State --> TR["Tray menu"]
  State --> DC["Discord Rich Presence"]
  MP -- "media keys, playerctl" --> Ctrl["Player controller"]
  TR --> Ctrl
  UI --> Ctrl
  Ctrl --> State
```

Discord Rich Presence is opt-in. Only `https` artwork URLs are ever sent, and local artwork is never read or transmitted.

### Data model

Everything lives in one SQLite database (WAL mode). Caches are kept separate from user data.

```mermaid
erDiagram
  folders ||--o{ tracks : contains
  tracks ||--o{ playlist_tracks : "in"
  playlists ||--o{ playlist_tracks : "holds"
  tracks ||--o{ liked_tracks : "liked as"
  tracks ||--o{ play_history : "played as"
  tracks ||--o{ queue_entries : "queued as"
  playlists ||--o{ imported_items : "imported into"
```

Other tables: `settings`, `providers`, `queue_state`, `search_history`, `artwork_cache`, `recommendation_cache`, `similar_cache`, `resolve_cache` and the `tracks_fts` full-text index. See the Rust database implementation under `src-tauri/src/database/`.

## Getting started

### Requirements

| | |
|---|---|
| Node.js | 22.22.2 or newer |
| Rust | 1.90 or newer |
| Linux build packages | see below |
| `yt-dlp` and Deno | downloaded, checksum-verified (Deno), and bundled automatically for supported desktop build targets |

**Debian / Ubuntu**

```bash
sudo apt update
sudo apt install -y build-essential curl wget file pkg-config cmake unzip \
  libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev \
  librsvg2-dev libasound2-dev
```

See [docs/linux-build.md](docs/linux-build.md) for packaging and installation details. The automated Linux release currently targets Ubuntu 22.04 x86_64.

### Run it

```bash
git clone https://github.com/prince-sahani/veyra.git
cd veyra
npm ci

npm run tauri dev  # desktop app; fetches yt-dlp and Deno automatically
npm run dev        # browser preview only (no native audio or library)
```

The browser preview is a development surface. Folder scanning, playback and persistence need the Tauri app.

### Add your music

Open **Settings → Library**, add one or more folders and let the scanner run. Rescans only touch files that changed.

## Configuration

| What | Where |
|---|---|
| App name, bundle identifier, version, Discord application ID | `app.config.json` (compiled in by `build.rs`, so rebuild after editing) |
| Jamendo client ID | Settings → Providers |
| Spotify client ID | Settings → Providers (never shipped with the app) |
| Last.fm API key | Settings → Recommendations |
| YouTube Music on/off and `cookies.txt` | Settings → Providers |
| Online lyrics (LRCLIB) | Turn on from the Lyrics panel |
| Discord Rich Presence | Settings → Integrations |
| Equalizer presets and ReplayGain | Settings → Equalizer |
| Output device, gapless, autoplay | Settings → Playback |
| Theme | Settings → Appearance |

**Discord Rich Presence setup**

1. Create an application at <https://discord.com/developers/applications> and name it `Veyra`.
2. Copy the numeric **Application ID** from General Information (not the client secret).
3. Put it in `app.config.json` as `discord.applicationId`, then rebuild.
4. Start Discord, then enable **Settings → Integrations → Discord Rich Presence**.

**Where data lives**

| Platform | Location |
|---|---|
| Linux | `~/.config`, `~/.cache`, `~/.local/share` under the app's identifier |
| Flatpak | `~/.var/app/io.github.prince_sahani.veyra/` |
| Windows | `%APPDATA%\io.github\prince-sahani\veyra\` and `%LOCALAPPDATA%` |

## Building and packaging

```bash
npm run tauri build -- --bundles deb,appimage  # Linux packages
npm run tauri build -- --bundles nsis           # Windows installer (on Windows)
```

| Target | Output |
|---|---|
| Linux | `.deb` and AppImage |
| Windows | NSIS installer (`.exe`) with yt-dlp and Deno sidecars |

On Debian/Ubuntu, download the `.deb` asset from [GitHub Releases](https://github.com/prince-sahani/veyra/releases) and install it with:

```bash
sudo apt install ./veyra_*.deb
```

This is a downloaded local package, not yet a configured APT repository. The command `sudo apt install veyra` without a local file will only work after a signed Veyra APT repository is hosted and added to the system.

**Automated releases:** push a matching version tag such as `v0.1.0`. GitHub Actions builds Linux DEB/AppImage packages and a Windows NSIS installer, then publishes them as GitHub Release assets. See [docs/releasing.md](docs/releasing.md).

**Windows locally** (Visual Studio Build Tools, Rust MSVC, Node 22, CMake):

```powershell
.\scripts\build-windows.ps1
```

## Project structure

```text
veyra/
├─ app.config.json            Name, identifier, version, Discord app ID
├─ src/                       React frontend
│  ├─ pages/                  Home, Discover, Search, Library, Liked, Playlists,
│  │                          Albums, Artists, Recent, Queue, Import, Settings,
│  │                          album / artist / online-artist / playlist pages
│  ├─ components/             Player, track rows, cards, settings, search
│  ├─ stores/                 Zustand: player, library, ui, favourites, toasts
│  ├─ hooks/                  Data hooks (library, search, shelves, discovery)
│  ├─ services/               Typed IPC boundary to the Rust commands
│  └─ types/                  DTOs mirrored from Rust
├─ src-tauri/
│  └─ src/
│     ├─ audio/               engine · decoder · dsp · queue · source · backend
│     ├─ commands/            Thin Tauri command handlers
│     ├─ database/            Migrations, queries, catalogue, social, activity
│     ├─ providers/           local · Jamendo · Spotify · YouTube Music
│     ├─ recommend/           Similarity sources and playable-track resolver
│     ├─ scanner/             Incremental, cancellable folder scanner
│     ├─ media/               MPRIS / SMTC, tray, OS media controls
│     ├─ discord/             Rich Presence over local IPC
│     ├─ import/              Playlist import and matching
│     ├─ credentials/         OS keyring access
│     └─ lyrics.rs            Local .lrc and optional LRCLIB
├─ docs/                      Linux, Windows and release guides
├─ scripts/                   Build scripts
└─ .github/workflows/         Cross-platform CI and release automation
```

## Frontend and backend contract

The UI talks to Rust through about 90 typed commands (`invoke`), and Rust pushes state back through events. Both sides share one error envelope, so every failure reaches the user as a human sentence.

| Area | Examples |
|---|---|
| Player | `player_play_track`, `player_play_queue`, `player_seek`, `player_set_shuffle`, `player_set_device` |
| Library | `library_tracks`, `library_add_folder`, `library_scan_start`, `liked_toggle`, `playlist_create` |
| Queue and history | `queue_add`, `queue_play_next`, `history_list`, `search_history_list` |
| Providers | `provider_search`, `provider_download_track`, `provider_ytdlp_options`, `provider_discover` |
| Recommendations | `recommend_shelves`, `recommend_refresh`, `recommend_set_mode` |
| Lyrics and import | `lyrics_get`, `lyrics_set_online`, `import_run_file`, `import_run_spotify` |

Events: `player:state`, `player:position`, `player:error`, `player:queue-ended`, `library:scan`, `library:changed`, `recommend:updated`, `import:progress`, `import:done`, `provider:spotify-auth`.

The typed frontend contract is in `src/types/` and the Rust command implementations are in `src-tauri/src/commands/`.

## Quality checks

```bash
# Frontend
npm ci
npm run lint            # ESLint 9 + typescript-eslint, zero warnings
npm run typecheck       # strict TypeScript
npm test                # Vitest
npm run build           # typecheck + production bundle

# Prepare yt-dlp and Deno external binaries before direct Cargo commands.
# Tauri CLI dev/build commands also run this automatically through their build hooks.
npm run prepare:sidecars

# Backend
cd src-tauri
cargo fmt --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked                    # includes YouTube Music tests (enabled by default)
```

## Platform status

This table describes what has actually been checked, not what should theoretically work.

| Target | Status |
|---|---|
| **Linux x86_64** | Primary target. Local playback, transport, queue, EQ and integrations are implemented and covered by automated tests. |
| **Windows x86_64** | Builds through GitHub Actions (NSIS setup installer). **Not yet manually validated** on a real machine. |
| **Android** | Not supported. Experimental build only. |

Still to verify on real hardware before a stable release: audible output quality, gapless transitions across an album boundary, physical device unplug and replug, clean-install/uninstall behavior, and long soak runs for memory growth. Automated CI does not replace these manual checks.

## Documentation

- [Linux build and package guide](docs/linux-build.md)
- [Windows build guide](docs/windows-build.md)
- [Release process](docs/releasing.md)

The architecture, database, IPC and provider implementation can be explored directly under `src/` and `src-tauri/src/`.

## Design principles

1. **Playback lives in Rust.** The UI is a projection of `PlayerState`.
2. **A provider can only stream audio if it is licensed to.** Everything else is labelled honestly.
3. **Glass is used on three surfaces per view**, never on scrolling content.
4. **No button ships that does nothing.**
5. **Every feature has an error path**, and every error has a human sentence.

## Legal notes

- Veyra plays **your own files** and music from sources that permit it.
- **Jamendo** tracks carry their own Creative Commons licence. Veyra shows the licence and attribution for each track.
- **Spotify** support is metadata and remote control only. Veyra does not stream, decode or bypass DRM for Spotify audio.
- **YouTube Music** is included and enabled by default in normal builds. Veyra downloads and bundles the standalone `yt-dlp` executable plus the Deno JavaScript runtime for supported targets. It relies on unofficial endpoints that may conflict with YouTube's terms of service; you are responsible for how you use it. Veyra is not affiliated with Google, YouTube, Spotify, Jamendo or Discord.

## Licence

`src-tauri/Cargo.toml` declares `MIT OR Apache-2.0`. The repository includes both `LICENSE-MIT` and `LICENSE-APACHE`; contributions and redistribution are covered by the dual licence. Review third-party dependency licences separately before redistribution.

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo.svg" alt="Veyra" height="36">
  </picture><br>
  <sub>Built with Tauri, React and Rust.</sub>
</p>

## Changes in this revision

- **Spotify playlist import** now uses the public embed page (`open.spotify.com/embed/playlist/<id>` → `__NEXT_DATA__`), the same keyless method LastWave uses. It accepts web links (with locale), embed links, `spotify:playlist:` URIs, bare IDs and `spotify.link` short links. The embed page lists at most the first 100 tracks. Matching to YouTube Music now runs 5 searches at a time and is no longer capped at 40 tracks.
- **Playback start** is faster: yt-dlp now starts on the `android_vr` client (no JavaScript challenge) instead of its slow default, hovering a result warms its stream URL, and up to 3 prefetches run in parallel.
- **Search** requests songs, albums and artists separately so songs appear first, no longer falls back to a slow yt-dlp spawn on an empty answer, and debounces at 300 ms. Phrases of 4+ words also search `"<phrase> lyrics"` so you can find a song by a line of its lyrics (relies on YouTube Music's own matching).
- **Home/Discover**: seeds now include liked songs and favourite artists, up to 8 seeds, 30 songs per shelf, up to 10 YouTube carousels, and each song appears only once across shelves.

## Play counting, Recently played, Stats, online likes

- **Fair counting** (`src-tauri/src/audio/listen.rs`): the engine measures real listening time from how far playback advanced. A song counts once you heard half of it (cap 4 min, floor 15 s). Skipping, seeking to the end or scrubbing adds nothing; a listen counts once. After 8 s of real listening the song appears in Recently played (not yet counted); the same history row is updated when it counts.
- **Online songs are recorded too** (migration 7 adds `session`, `source_id`, `play_ref`, `artwork_url`, `duration_ms` to `play_history`). Before, only library tracks had a row, so streamed music never showed in Recently played.
- **Stats page** (`/stats`, command `stats_get`) is built from counted plays only: total plays, time listened, different songs, most played songs and top artists. Old history rows are not counted retroactively (they were logged on song start, so skips were included).
- **Liking an online song is instant**: it stores the song's metadata (`onlineLikesStore`) instead of downloading it first. Liked Songs shows library likes and online likes together; Download remains a separate action.
- **Imported Spotify playlists** show cover art on every row and on the playlist card/header (taken from the matched online song).
