# Veyra — Technical Architecture

**Status:** approved; Milestone 1 (foundation) implemented — see [`milestone-1.md`](milestone-1.md).
**Name:** Veyra. Bundle ID `io.github.prince-sahani.veyra`. Both are defined once in `app.config.json` and generated into Rust and TypeScript; changing them in one place is the only supported rename.

---

## 1. Product identity (design intent, not branding)

A dark, near-black canvas. One hero surface per screen. Colour comes from the artwork, not from a brand palette. Glass is used on **three surfaces maximum per view** (sidebar, player bar, expanded player) so the interface stays readable and cheap to render.

Differentiators vs. the reference apps:

| Reference | What we take | What we deliberately do not take |
|---|---|---|
| Apple Music | Immersive full-bleed artwork, typographic hierarchy | Dense, chrome-heavy layout |
| Spotify | Discovery rows, playlist ergonomics | Card-grid sameness, ad-driven density |
| Nothing OS | Restraint, monochrome base, dot-matrix accents | Gimmick typography as body text |
| Liquid Glass | Layered translucency, soft light, depth | Blurring everything |

---

## 2. Verified environment (this machine, 2026-11-28)

| Component | Found | Consequence |
|---|---|---|
| rustc / cargo | 1.98.0 | Fine (needs ≥ 1.77 for Tauri 2) |
| node / npm | 24.22.3 / 11.19.1 | Fine |
| gtk+-3.0 | 3.24.52 | Fine |
| libwebkit2gtk-4.1 | runtime `2.52.6` present, **`.pc` not resolvable** | **`libwebkit2gtk-4.1-dev` must be installed** or `cargo build` fails at `webkit2gtk-sys` |
| GStreamer | plugins present, no `gstreamer-1.0` dev `.pc` | Reinforces the decision not to depend on GStreamer |
| flatpak, dpkg-deb | present | DEB + Flatpak buildable locally |
| rpmbuild, appimagetool, patchelf | missing | Install before packaging milestone |
| Discord IPC socket | absent (Discord not running) | Discord work needs manual test matrix |

Required before Milestone 1 (`docs/linux-build.md` has the per-distro table):

```bash
sudo apt install build-essential curl wget file pkg-config libssl-dev \
  libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev \
  librsvg2-dev libasound2-dev libdbus-1-dev libsecret-1-dev libxdo-dev
```

---

## 3. Stack decisions

Versions are the current stable releases as of 2026-11-28, checked against crates.io/npm.

### Frontend

| Dependency | Version | Why |
|---|---|---|
| `@tauri-apps/api` / `cli` | 2.12.x | Matches `tauri` 2.12.7 crate |
| `react` | 19.3 | Concurrent rendering, `use()` for promises |
| `typescript` | 7.0 | Native compiler, much faster `tsc`. **Fallback to 5.9 if an editor/plugin lags** — this is the only version I consider volatile |
| `vite` | 8.4 | Dev server + build |
| `tailwindcss` | 4.3 | CSS-first `@theme` tokens, no config file, JIT |
| `framer-motion` | 14.x | Layout/gesture animation. Alternative `motion` package is the same engine under a new name; pick one, not both |
| `zustand` | 5.1 | Player/UI state without re-render storms |
| `@tanstack/react-query` | 5.108 | Provider data cache, dedupe, pagination |
| `lucide-react` | 1.82 | Consistent icon set, tree-shaken |

### Backend

| Crate | Version | Why |
|---|---|---|
| `tauri` | 2.12.7 | Shell, IPC, bundler, tray |
| `tokio` | 1.54 | Async runtime (Tauri already uses it) |
| `serde` / `serde_json` | 1.0.229 | IPC + provider payloads |
| `reqwest` | 0.13 | HTTP/2, rustls, streaming bodies, range requests |
| `rusqlite` | 0.43 (`bundled`) | Embedded SQLite — no system libsqlite3 dependency, so AppImage/Flatpak stay simple |
| `rusqlite_migration` | 1.x | Embedded SQL migrations, no async, tiny |
| `rodio` | 0.23 | Decode + output graph, built on cpal + symphonia |
| `symphonia` | 0.6 | Demux/decode (FLAC, MP3, AAC/MP4, Vorbis, WAV, ALAC) |
| `cpal` | 0.18 | Output device enumeration, stream rebuild on device change |
| `rubato` | 0.16 | Sample-rate conversion to the device rate |
| `rtrb` | 0.3 | Lock-free SPSC ring buffer between decoder and audio callback |
| `lofty` | 0.25 | Local tag + embedded artwork extraction |
| `walkdir` | 2.x | Library scan |
| `notify` | 8.x | Optional folder watching (Milestone 7) |
| `keyring` | 4.2 | Secret Service (GNOME Keyring / KWallet) for OAuth tokens |
| `mpris-server` | 0.11 | MPRIS over zbus. **Verify it accepts zbus 6.5 before pinning; otherwise pin zbus 5.x** |
| `discord-rich-presence` | 1.1 | Reference only — it does have `ipc_unix.rs`. We write our own ~250-line tokio client (see `discord.md`) |
| `tracing` + `tracing-subscriber` | 0.1 | Structured logs to file + stderr |
| `thiserror` | 2.0 | Typed error enums |

Not chosen, with reasons: `sqlx` (async but needs compile-time DB or runtime query strings; overkill for a single-user local DB), `tauri-plugin-sql` (exposes SQL to the frontend — violates the security model), `lofty` alternatives like `id3`/`metaflac` (fragmented format support), `gstreamer-rs` (see §6).

---

## 4. Runtime topology

```
┌──────────────────────────────────────────────────────────────────────┐
│ WebKitGTK webview (UI thread — never does audio, DB or network)      │
│  React 19 · Zustand (player/ui) · TanStack Query (provider data)     │
└───────────────▲──────────────────────────────┬───────────────────────┘
                │ events (push)                │ invoke (commands)
┌───────────────┴──────────────────────────────▼───────────────────────┐
│ Tauri core (main thread: window/tray/menu)                            │
│                                                                       │
│  tokio runtime                                                        │
│   ├── command handlers  (thin: validate → call service → return)      │
│   ├── PlayerService     (owns PlayerState, queue, history)            │
│   ├── AudioEngine       (controller task; decode workers)             │
│   ├── ProviderRegistry  (local · jamendo · spotify)                   │
│   ├── DiscordTask       (unix socket, backoff reconnect)              │
│   ├── MprisTask         (zbus connection, property updates)           │
│   └── Scanner           (bounded blocking pool, 4 workers)            │
│                                                                       │
│  Dedicated threads                                                    │
│   ├── DB writer         (single Mutex<Connection>, WAL)               │
│   └── cpal audio thread (real-time: no alloc, no lock, no log)        │
└──────────────────────────────────────────────────────────────────────┘
        │                    │                     │
   SQLite (WAL)      ~/.cache/pm/artwork      Discord IPC socket
```

**Single source of truth:** `PlayerState` lives in Rust. React is a projection. MPRIS and Discord are *subscribers* to the same state — they cannot diverge from what is actually playing.

### Thread rules
- Audio callback: only ring-buffer reads + gain multiply. No allocations, no `Mutex`, no logging, no `await`.
- Decoding runs on dedicated blocking threads (`std::thread`), not on tokio workers, so a slow FLAC decode cannot starve IPC.
- DB calls go through `spawn_blocking`; one writer connection avoids `SQLITE_BUSY` entirely.
- Every command returns within ~16 ms or is explicitly `async` with progress events.

---

## 5. Frontend ↔ backend contract

### 5.1 Commands (grouped, `invoke`-able)

```
player.play_track(trackId, contextId?)
player.play_context(contextId, startIndex)
player.pause / resume / toggle / stop
player.next / previous
player.seek(positionMs)
player.set_volume(0.0..=1.0)
player.set_shuffle(bool) / set_repeat("off"|"all"|"one")
player.get_state() -> PlayerSnapshot

queue.add_next(track) / queue.add(track) / queue.remove(index)
queue.move(from, to) / queue.clear() / queue.get() -> QueueSnapshot

library.add_folder(path) / remove_folder(path)
library.scan_start(folder?) / scan_cancel()
library.list_tracks({ query?, sort, page, pageSize })
library.stats()

playlist.create(name) / rename(id, name) / delete(id)
playlist.add_track(playlistId, trackId) / remove_track(...)
playlist.reorder(playlistId, from, to) / playlist.list() / playlist.get(id)

likes.toggle(trackId) / likes.list({ page })

provider.list() -> [{ id, name, capabilities, authenticated }]
provider.search({ provider, query, kind, page })
provider.album(provider, id) / provider.artist(provider, id)
provider.playlist(provider, id)
provider.auth_start(provider) / auth_cancel(provider) / logout(provider)

settings.get_all() / settings.set(key, value)
discord.status() / discord.set_enabled(bool)
system.open_external(url)        // https/http only, validated
system.reveal_in_folder(path)    // canonicalised, must be inside a known root
```

### 5.2 Events (Rust → React)

| Event | Payload | Rate |
|---|---|---|
| `player:state` | full `PlayerSnapshot` (track, status, volume, shuffle, repeat, queue revision) | on change only |
| `player:position` | `{ positionMs, durationMs }` | 2 Hz while playing, 0 while paused |
| `player:error` | `{ code, message, retryable }` | on failure |
| `library:scan` | `{ folder, scanned, total, errors }` | 4 Hz |
| `discord:status` | `{ state: "connected"\|"disconnected"\|"error", detail? }` | on change |
| `provider:auth` | `{ provider, state }` | on change |

Position is **interpolated in the UI** between ticks (`position + (now - tickAt) * rate`), so the progress bar is smooth at 60 fps without 60 IPC messages per second.

### 5.3 Error envelope

```rust
struct CommandError { code: ErrorCode, message: String, detail: Option<String>, retryable: bool }
```

Codes are a closed enum (`AUDIO_DEVICE_LOST`, `AUDIO_DECODE`, `STREAM_EXPIRED`, `PROVIDER_AUTH`, `PROVIDER_RATE_LIMIT`, `DB`, `NOT_FOUND`, `INVALID_INPUT`, `IO`, `UNSUPPORTED`). The UI maps codes to human sentences; it never displays a raw Rust `Debug` string.

### 5.4 Artwork transport

Album art is **not** sent as base64 over IPC. A custom scheme is registered:

```
pmart://<sha256>?w=300
```

On Linux this resolves to `http://pmart.localhost/<hash>?w=300`. The handler serves a resized WebP/JPEG from `~/.cache/pm/artwork/`, generating and caching it on first request. CSP must whitelist it:

```
default-src 'self';
img-src 'self' pmart: http://pmart.localhost data: blob:;
style-src 'self' 'unsafe-inline';
script-src 'self';
connect-src 'self' ipc: http://ipc.localhost;
```

No `unsafe-eval`, no remote script origins.

---

## 6. Audio engine

### 6.1 Trade-off analysis

| Criterion | GStreamer (`playbin3`) | **Rodio + cpal + symphonia** | libmpv | Raw PulseAudio/PipeWire |
|---|---|---|---|---|
| Format coverage | Excellent (+plugins) | Good: FLAC/MP3/AAC/ALAC/Vorbis/WAV; Opus to verify | Excellent | None (no decoder) |
| Gapless | Built-in (`about-to-finish`) | Manual, but natural: keep one output stream, swap decoders | Built-in | N/A |
| Network streams + seek | Excellent (buffering, range) | Manual: custom `Read+Seek` over HTTP range | Excellent | N/A |
| Runtime weight | ~80–150 MB of plugins | 0 (static Rust) | ~40 MB + ffmpeg | 0 |
| Distro consistency | Plugin/version skew across Ubuntu/Fedora/Arch | Identical everywhere | Varies | Varies |
| Packaging (AppImage/Flatpak) | Painful (bundle plugins or rely on host) | Trivial | Painful | Trivial |
| Control over position/seek accuracy | Opaque | Full (frame counters) | Good | Full |
| Dev effort | Medium, GObject plumbing | Medium-high, but explicit | Low-medium | Very high |

**Decision: Rodio 0.23 + symphonia 0.6 + cpal 0.18, with our own pipeline.** Reasons: the product targets local files and a small set of HTTP-stream providers (MP3/AAC/FLAC/OGG); a single self-contained binary is a hard requirement for clean AppImage/Flatpak distribution; and sample-accurate position, gapless hand-off and stream-expiry recovery are easier to reason about when we own the buffer.

**Risk accepted:** GStreamer wins on exotic codecs and adaptive streaming. Mitigation: (a) a Milestone 4 spike proves AAC/Opus/ALAC before the engine is frozen; (b) the engine sits behind an `AudioBackend` trait, so a `gstreamer` backend can be added behind a cargo feature without touching UI or state code; (c) unsupported files are surfaced as `UNSUPPORTED` with the codec name, never silently skipped.

### 6.2 Pipeline

```
Source ──► MediaSourceStream ──► symphonia probe/decoder ──► SampleBuffer
                                                                 │
                                                    rubato SRC (→ device rate)
                                                                 │
                                              rtrb ring buffer (~2 s)
                                                                 │
                                          cpal callback: gain × samples → device
```

- **Source**: `File` for local, `HttpRangeSource` for remote (reqwest + `Range: bytes=`, 256 KB read-ahead, on-disk cache for the current track only).
- **Position** is computed from frames actually consumed by the device plus the seek offset — not from decoder progress — so the UI and Discord timestamps are truthful.
- **Seek**: `SeekMode::Accurate`, flush the ring buffer, refill, resume; position event emitted immediately.
- **Gapless**: the output stream is never torn down between tracks. The controller pre-opens and pre-decodes the next track ~5 s before the current one ends and hands it to the same buffer. `repeat=one` and `shuffle` are queue-level decisions made before hand-off.
- **Volume**: perceptual curve applied in the mixer (`gain = v^2`), ramped over 15 ms to avoid clicks.
- **Sample rate**: device rate is authoritative; `rubato` converts. No per-track stream restart.
- **Device change**: watch default device; on failure rebuild the stream, restore position, emit `AUDIO_DEVICE_LOST` once (informational, not fatal).
- **Network failure**: 3 retries with exponential backoff (250 ms → 1 s → 3 s), then `STREAM_EXPIRED`. On HTTP 403/410 the engine calls `provider.resolve_playback()` once to refresh the URL — URLs are never persisted.
- **Buffer underrun**: emit `rebuffering` in the snapshot; UI shows a subtle spinner on the artwork, not a modal.

### 6.3 Linux audio

cpal → ALSA. On every modern target distro ALSA is bridged to PipeWire (`pipewire-alsa`) or PulseAudio (`pulseaudio`), so one code path covers both. We document `pipewire-pulse` / `pulseaudio` as a runtime expectation, enumerate devices through cpal's host, and never talk to PulseAudio directly (avoids a hard dependency and lets Flatpak's `--socket=pulseaudio` work).

---

## 7. Music provider architecture

```rust
#[async_trait]
pub trait MusicProvider: Send + Sync {
    fn id(&self) -> &'static str;
    fn capabilities(&self) -> Capabilities;
    async fn search(&self, q: &SearchQuery) -> Result<SearchPage, ProviderError>;
    async fn artist(&self, id: &str) -> Result<Option<Artist>, ProviderError>;
    async fn album(&self, id: &str) -> Result<Option<Album>, ProviderError>;
    async fn playlist(&self, id: &str) -> Result<Option<Playlist>, ProviderError>;
    async fn resolve_playback(&self, track: &Track) -> Result<PlaybackSource, ProviderError>;
}

pub struct Capabilities {
    pub search: bool,
    pub stream: bool,          // can we actually play audio?
    pub library_sync: bool,
    pub remote_control: bool,  // Spotify Connect style
    pub requires_auth: bool,
}
```

`#[async_trait]` (not native AFIT) because the registry stores `Arc<dyn MusicProvider>`; native async-fn-in-trait is not dyn-compatible.

**The `stream` flag is the honesty mechanism.** The UI disables Play on a track whose provider cannot stream, with an explanation — no fake playback, no "coming soon" buttons.

Normalised model (provider-agnostic, what the UI and DB see):

```rust
struct Track {
  id: TrackId,            // ULID, ours
  provider: ProviderId,
  provider_track_id: String,
  title, artist_name, album_title: String,
  duration_ms: u64,
  artwork_hash: Option<String>,
  track_no, disc_no: Option<u16>,
  availability: Availability, // Playable | MetadataOnly | Unavailable(reason)
  capabilities: TrackCapabilities,
}
```

Provider list and legal posture: see `docs/providers.md`.

---

## 8. Database

SQLite, WAL, `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL`.

```sql
CREATE TABLE providers (
  id TEXT PRIMARY KEY, display_name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  config_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE TABLE artists (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  provider_artist_id TEXT NOT NULL,
  name TEXT NOT NULL, image_hash TEXT, bio TEXT,
  UNIQUE (provider_id, provider_artist_id)
);

CREATE TABLE albums (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  provider_album_id TEXT NOT NULL,
  artist_id TEXT REFERENCES artists(id) ON DELETE SET NULL,
  title TEXT NOT NULL, year INTEGER, release_date TEXT,
  track_count INTEGER, artwork_hash TEXT,
  UNIQUE (provider_id, provider_album_id)
);

CREATE TABLE tracks (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  provider_track_id TEXT NOT NULL,
  album_id TEXT REFERENCES albums(id) ON DELETE SET NULL,
  artist_id TEXT REFERENCES artists(id) ON DELETE SET NULL,
  title TEXT NOT NULL, artist_name TEXT NOT NULL, album_title TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  track_no INTEGER, disc_no INTEGER,
  file_path TEXT, file_size INTEGER, mtime INTEGER,   -- local only
  codec TEXT, bitrate INTEGER, sample_rate INTEGER, channels INTEGER,
  artwork_hash TEXT, is_local INTEGER NOT NULL DEFAULT 0,
  added_at INTEGER NOT NULL,
  UNIQUE (provider_id, provider_track_id)
);
CREATE INDEX idx_tracks_album  ON tracks(album_id);
CREATE INDEX idx_tracks_artist ON tracks(artist_id);
CREATE INDEX idx_tracks_added  ON tracks(added_at DESC);

CREATE TABLE playlists (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  description TEXT, artwork_hash TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);

CREATE TABLE playlist_tracks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  added_at INTEGER NOT NULL
);
CREATE INDEX idx_pt_playlist ON playlist_tracks(playlist_id, position);

CREATE TABLE liked_tracks (
  track_id TEXT PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
  liked_at INTEGER NOT NULL
);

CREATE TABLE play_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  track_id TEXT REFERENCES tracks(id) ON DELETE SET NULL,
  played_at INTEGER NOT NULL, ms_played INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_history_time ON play_history(played_at DESC);

CREATE TABLE search_history (
  query TEXT NOT NULL, provider_id TEXT, created_at INTEGER NOT NULL,
  PRIMARY KEY (query, provider_id)
);

CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);

CREATE TABLE local_folders (
  path TEXT PRIMARY KEY, added_at INTEGER NOT NULL, last_scan_at INTEGER
);

CREATE TABLE artwork_cache (
  hash TEXT PRIMARY KEY, path TEXT NOT NULL,
  width INTEGER, height INTEGER,
  accent TEXT, accent2 TEXT, bg TEXT, fg TEXT,   -- palette, computed in Rust
  last_used_at INTEGER NOT NULL
);

CREATE VIRTUAL TABLE tracks_fts USING fts5(
  title, artist_name, album_title, content='tracks', content_rowid='rowid'
);
-- + AFTER INSERT/UPDATE/DELETE triggers to keep FTS in sync
```

Notes:
- IDs are ULIDs (sortable, no collisions when merging local + remote).
- `playlist_tracks` deliberately has **no** `UNIQUE(playlist_id, position)`: reordering then needs a temporary offset dance. Reorder is done in a single transaction rewriting positions 0..n.
- Provider URLs are never stored. Only `provider_track_id`; playback URLs are resolved on demand.
- Tokens live in the OS keyring (`keyring` crate), never in SQLite. The DB stores only `authenticated: true` + account label.
- Palette is computed **in Rust** at artwork-cache time (k-means on a 64×64 thumbnail) and stored, so the frontend never runs canvas pixel loops (slow in WebKitGTK).

Access pattern: one `Mutex<Connection>` for writes plus one read-only connection for the UI's list queries, all behind `spawn_blocking`. A dedicated DB actor is over-engineering at this scale.

---

## 9. Directory structure

```
project-music/
├── src/
│   ├── app/            App.tsx, router, providers, error boundary
│   ├── components/
│   │   ├── layout/     AppShell, Sidebar, RightPanel, TitleBar
│   │   ├── player/     PlayerBar, NowPlaying, ProgressBar, VolumeControl, QueueList, LyricsView
│   │   ├── sidebar/    NavItem, PlaylistList, LibraryShortcut
│   │   ├── cards/      AlbumCard, ArtistCard, TrackRow, PlaylistCard, HeroCard
│   │   └── common/     GlassPanel, Button, IconButton, Skeleton, EmptyState, Toast, ContextMenu
│   ├── pages/          home, search, library, artist, album, playlist, now-playing, settings
│   ├── hooks/          usePlayer, usePosition, useProviderSearch, useLibrary, useKeyboard
│   ├── stores/         playerStore, uiStore, queueStore, settingsStore
│   ├── services/       ipc.ts (typed invoke wrapper), events.ts, providerApi.ts
│   ├── types/          models.ts (mirrors Rust), events.ts, errors.ts
│   ├── styles/         index.css, tokens.css, base.css
│   └── utils/          format.ts, color.ts, debounce.ts
├── src-tauri/
│   ├── src/
│   │   ├── main.rs / lib.rs
│   │   ├── commands/   player.rs queue.rs library.rs playlist.rs provider.rs settings.rs system.rs
│   │   ├── audio/      engine.rs backend.rs decode.rs http_source.rs resampler.rs device.rs
│   │   ├── providers/  mod.rs local/ jamendo/ spotify/ registry.rs
│   │   ├── discord/    client.rs presence.rs state.rs
│   │   ├── mpris/      server.rs
│   │   ├── database/   mod.rs migrations.rs queries/ (tracks, playlists, likes, history, settings)
│   │   ├── models/     track.rs album.rs artist.rs playlist.rs player.rs provider.rs
│   │   ├── events/     emit.rs (typed emitters, throttling)
│   │   ├── config/     paths.rs (XDG), settings.rs
│   │   └── util/       error.rs logging.rs ulid.rs
│   ├── migrations/     0001_init.sql ...
│   ├── capabilities/   default.json (minimum permissions)
│   ├── icons/
│   └── tauri.conf.json
├── docs/               architecture.md providers.md discord.md linux-build.md design-system.md screens.md roadmap.md
├── tests/              fixtures/ (3 tiny audio files), integration notes
├── package.json · vite.config.ts · tsconfig.json
└── README.md
```

---

## 10. Security model

| Threat | Control |
|---|---|
| Frontend → shell | No shell plugin. `system.open_external` accepts only `http(s)` and rejects `file:`, `javascript:`, custom schemes |
| Frontend → filesystem | No generic FS plugin. Only `library.add_folder` (native dialog), and `reveal_in_folder` restricted to registered roots after canonicalisation |
| XSS → IPC abuse | Strict CSP, no remote scripts, no `unsafe-eval`, `withGlobalTauri: false` |
| Token theft | OAuth tokens in Secret Service via `keyring`; never in JSON, logs, or IPC payloads |
| Path traversal | Artwork protocol resolves `sha256` only — no user-controlled path component |
| Credential leakage | No secrets in the repo; Spotify uses PKCE (public client, no secret); Jamendo `client_id` is user-supplied and stored in config, not compiled in |
| Capability creep | One capability file listing only `core:default`, `dialog:allow-open`, `notification:default`, `opener:allow-open-url`, `global-shortcut:allow-register` |
| Network | rustls, certificate validation on, no custom root CAs |

Local RPC is never exposed: no HTTP server, no websocket listener. Discord IPC is an outbound client connection only.

---

## 11. Performance budget

| Metric | Target |
|---|---|
| Cold start → interactive | < 1.5 s (release, warm FS) |
| Idle RAM (no playback) | < 250 MB total RSS (WebKitGTK baseline is ~120–150 MB) |
| Playback RAM | < 320 MB |
| Idle CPU | < 1 % |
| Playback CPU (FLAC 44.1/16) | < 4 % of one core |
| IPC events | ≤ 2/s steady state |
| Blurred layers per view | ≤ 3 |
| Artwork cache | 250 MB LRU on disk, 300 px + 640 px renditions only |

Rules: no `backdrop-filter` on scrolling list items (only on the three chrome surfaces); `content-visibility: auto` on long track lists; virtualise lists > 100 rows; memoise `TrackRow`; no context/provider re-render cascades (Zustand selectors, not a giant context).

---

## 12. Major risks

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| 1 | WebKitGTK blur/backdrop performance on software rendering (VMs, older GPUs) | Medium | High (kills the "premium" feel) | Cap blur layers, static gradient fallback, test on llvmpipe, `prefers-reduced-transparency` support |
| 2 | Opus/AAC edge cases in symphonia/rodio | Medium | Medium | Milestone 4 codec spike with real fixtures; GStreamer backend behind a feature flag |
| 3 | YouTube Music integration is legally and technically unsafe | High | High | Not shipped by default; see `providers.md` — this needs your explicit decision |
| 4 | Spotify cannot stream audio through our engine | Certain | Medium (expectation) | Explicit "controls your Spotify device" UX; `stream: false` capability |
| 5 | Discord artwork requires uploaded assets | Certain | Low | Ship app assets + optional experimental external-image mode, off by default |
| 6 | Flatpak sandbox blocks Discord IPC and local music | High | Medium | Explicit `--filesystem=xdg-run/discord-ipc-0`, portal-based file access, documented |
| 7 | AppImage glibc/WebKit mismatch across distros | Medium | Medium | Build on Ubuntu 22.04 container, bundle GTK/WebKit via linuxdeploy plugin |
| 8 | Secret Service unavailable (headless/minimal WM) | Medium | Low | Detect, warn, fall back to encrypted-at-rest config with explicit user consent |
| 9 | Scope: 8 milestones is a large solo build | Certain | High | Strict milestone gates; nothing unofficial before core is solid |

---

## 13. Milestones and gates

Detail in `docs/roadmap.md`. Each gate requires: builds clean, `cargo test` + `npm test` green, no placeholder buttons, and a manual smoke pass.

| # | Milestone | Exit criterion |
|---|---|---|
| 1 | Foundation | Window opens, navigation works, mini-player shell, design tokens in place |
| 2 | Frontend design | All screens navigable with typed mock data behind the same interfaces as real providers |
| 3 | Local music | Folder scan → tags/artwork → SQLite → browsable library that survives restart |
| 4 | Audio engine | Real gapless playback, seek, queue, shuffle/repeat, survives navigation |
| 5 | Discord RP | Connect/reconnect/pause/seek/quit all reflected correctly |
| 6 | Providers | Jamendo streaming + Spotify metadata/control behind one unified search |
| 7 | Advanced | MPRIS, media keys, tray, notifications, lyrics, palette, shortcuts |
| 8 | Release | AppImage + DEB + RPM (+ Flatpak), CI, docs, tested install/uninstall |
