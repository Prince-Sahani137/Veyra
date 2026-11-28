# Roadmap

Sequencing rule: **nothing unofficial, nothing networked, and no visual polish on top of unproven plumbing.** Each milestone ends with a build that runs, tests that pass, and no dead controls.

Estimates assume one senior developer working focused days; they include tests but not design exploration.

---

## M1 — Foundation (5–7 d)

| Task | Notes |
|---|---|
| `npm create tauri-app@latest` (React + TS + Vite), Rust workspace layout | pin versions from `architecture.md` §3 |
| Tailwind 4 + token layer (`tokens.css`, `base.css`) | no component styles until tokens exist |
| Window: `decorations: false`, custom title bar, min size 1024×680, remember geometry | geometry persistence lands with settings in M7 |
| `AppShell` grid + `Sidebar` + `PlayerBar` (static) | navigation with typed routes; player bar renders an honest idle state |
| Typed IPC wrapper (`services/ipc.ts`) + error envelope | single place that talks to Rust; toast surface arrives in M2 |
| Rust skeleton: modules, `AppError`, `tracing`, XDG paths | `commands::ping` proves the bridge |
| CI: `cargo check`, `cargo clippy -D warnings`, `tsc --noEmit`, `vitest run` | ESLint deferred: ESLint 10 and typescript-eslint 8 are not yet compatible; `tsc` strict mode plus review covers M1 |

**Exit:** app launches, all routes render placeholders, one real command round-trips, `cargo clippy` clean. **Met** — see [`milestone-1.md`](milestone-1.md).

## M2 — Frontend design (8–10 d)

| Task | Notes |
|---|---|
| Design-system components (`GlassPanel`, `Button`, `TrackRow`, `AlbumCard`, `EmptyState`, `Skeleton`, `Modal`, `ContextMenu`) | each with all states |
| All 8 screens with **typed mock data** behind the same service interfaces the real providers will implement | swapping mocks for real data must not change components |
| `NowPlaying` with shared-element artwork transition + dynamic background | the visual centrepiece |
| Motion pass + reduced-motion/reduced-transparency paths | |
| Component tests (Vitest + Testing Library), a11y checks (axe) | |
| Keyboard map + focus management | |

**Exit:** every screen has loading/empty/error/offline states; zero placeholder buttons; contrast test passes; navigating never re-mounts the player.

## M3 — Local music (5–7 d)

| Task | Notes |
|---|---|
| SQLite init + migrations + WAL + FTS5 | `rusqlite` bundled |
| Folder picker, scan engine (bounded pool, cancellable, progress events) | `walkdir` + `lofty` |
| Tag + artwork extraction, hash, cache write, palette computation | palette in Rust |
| Incremental rescan, deletions, filename fallback metadata | |
| Library UI wired to real data, search via FTS5, sorting, filters | |
| Tests: tag parsing fixtures (3 tiny files committed), scan idempotency, migration up/down | |

**Exit:** scan a real folder, quit, relaunch — library, artwork and playlists intact. 10k-track scan under 60 s on SSD.

## M4 — Audio engine (10–14 d) ← highest risk

| Task | Notes |
|---|---|
| Codec spike first: FLAC, MP3, AAC/M4A, Vorbis, Opus, WAV, ALAC | prove coverage before building on it |
| `AudioBackend` trait + `RodioBackend`; cpal device enumeration | |
| Decoder threads → `rtrb` → cpal callback; gain ramp; `rubato` SRC | no allocation in callback |
| `HttpRangeSource` (range requests, read-ahead, expiry re-resolve) | |
| Queue, shuffle (history-aware), repeat off/all/one, gapless hand-off | |
| Seek (accurate), position from consumed frames, buffering state | |
| Device-change recovery, error taxonomy, retry/backoff | |
| Wire player bar + now playing + queue panel to real state | |
| Tests: queue logic, shuffle determinism (seeded), position math, seek clamping, mock HTTP source | |

**Exit:** 2-hour listening session with no drift, no click at track boundaries, playback survives page navigation and device switching. Measured CPU < 4 %.

## M5 — Discord Rich Presence (3–4 d)

Per `docs/discord.md`: socket discovery, framing, handshake, state machine, presence builder, coalescing, reconnect, clear-on-exit, settings, mock-server tests.

**Exit:** all six manual cases pass (play, pause, seek, track change, Discord restart, app quit) and no presence is left behind after quitting.

## M6 — Providers (8–10 d)

| Task | Notes |
|---|---|
| `MusicProvider` trait + registry + capability-driven UI | |
| Jamendo: search/album/artist/playlist + streaming + attribution | needs a user `client_id` |
| Spotify: PKCE loopback auth, keyring storage, search/metadata, remote control, polling | `stream: false` |
| Unified search UI with provider chips + pagination + cancellation | |
| Fixture-based provider tests (recorded JSON), mocked auth flow | no live network in CI |

**Exit:** one search box returns results from two providers; Jamendo tracks play; Spotify shows "Play on Spotify" and actually controls the device; disconnecting a provider leaves no orphan UI.

## M7 — Advanced (8–10 d)

MPRIS (`mpris-server`), media keys/global shortcuts, tray + close-to-tray, notifications, lyrics (local `.lrc` + provider), artwork LRU eviction, ReplayGain if feasible, folder watching, export/import, single-instance + file-open handling.

**Exit:** `playerctl` controls the app; media keys work on GNOME and KDE; closing the window keeps playback; second launch focuses the existing instance.

## M8 — Release (6–8 d)

Packaging (AppImage/DEB/RPM/Flatpak), CI matrix, clean-VM install tests, performance profiling, docs, README, licences, first-run onboarding, crash-safe DB backup on migration.

**Exit:** install → use → uninstall on five distro/DE rows with no leftovers and no manual steps.

---

## Test strategy

| Layer | Tool | Scope |
|---|---|---|
| Rust unit | `cargo test` | models, queue, shuffle, position math, presence builder, framing, migrations |
| Rust integration | `cargo test` + tempdir | DB CRUD, scan, playlist transactions, mock HTTP stream, mock Discord socket |
| Frontend unit | Vitest + Testing Library | components, stores, formatting, keyboard |
| Frontend e2e | WebDriver (`tauri-driver`) | navigation, playback persistence, search flow — best effort, WebKitGTK e2e is fragile |
| Manual | checklist | real audio devices, Discord, MPRIS per DE, packaging |

Coverage target: 70 % on `audio/`, `providers/`, `database/`; 50 % overall. Coverage is a smoke detector, not a goal.

---

## Total estimate

**~53–70 focused days (11–14 weeks full-time)** to a genuinely releasable v0.1. The two schedule risks are M4 (audio) and M8 (packaging), in that order; both have explicit spikes so surprises surface early rather than at the end.
