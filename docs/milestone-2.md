# Milestone 2 — Frontend design system and screens

**Status:** implementation and verification complete on 2026-11-28. Uncommitted, as requested.

**Goal:** replace the foundation's utilitarian dashboard composition with an immersive, artwork-led music player while preserving the Milestone 1 typed IPC bridge, routing, persistent player and tests.

## 1. Visual system

- Warm charcoal canvas, restrained sand/gold accent (`oklch(81% 0.095 76)`), and a complete light-theme variant. Artwork, rather than a purple/blue accent or decorative gradient, supplies colour variety.
- OKLCH tokens cover surfaces, three text levels, borders, hover/active navigation, accent hover, success/warning/danger, geometry and motion. Tailwind 4's `@theme inline` bridge exposes semantic utilities and spacing tokens.
- Inter is the UI face; Instrument Serif is used selectively for compact greetings, page titles and detail headings. Vendored font files mean no runtime font service is needed.
- Three meaningful glass levels are reserved for navigation, player and overlays. Lists and settings use hairlines rather than wrapping every item in a glass card. Reduced-transparency, reduced-motion and `@supports not (backdrop-filter)` fallbacks retain opaque, usable surfaces.
- Artwork, track rows and circular artist portraits create the visual hierarchy. There are no milestone cards, technical Home panels, oversized welcome banners or CSS-gradient substitute covers.

Key files: `src/styles/{tokens,index,base,type}.css`.

## 2. Reusable components

| Area | Components |
|---|---|
| Common | `GlassPanel`, `Button`, `IconButton`, `Tooltip`, `SectionHeader`, `PageHeader`, `EmptyState`, `LoadingState`, `Modal`, `DropdownMenu` (context-menu primitive), `Chip`, `Select`, `Toaster` |
| Artwork | `Artwork`, `ArtworkPlaceholder` |
| Catalogue | `AlbumCard`, `PlaylistCard`, `ArtistCard`, `PlayButton`, `LikeButton` |
| Tracks | `TrackRow`, `TrackList` |
| Search | `SearchInput` |
| Shell | `AppShell`, `Sidebar`, `NavItem`, `TitleBar`, `GlobalSearch`, `ScrollRow` |
| Player | `PlayerBar`, `NowPlaying`, `PlayerControls`, `ProgressBar`, `VolumeControl`, `QueuePanel`, `QueueList` |
| Data states | `DataState`, `LoadingState`, `EmptyState`, online-status hook |
| Playlists | `CreatePlaylistModal`, `AddToPlaylistModal` |

Artwork is loaded as a Vite module, lazily except for priority detail images, with stable dimensions, asynchronous decoding and an error/missing-image fallback. Album and playlist cards use a stretched title link and a separately layered play control rather than invalid nested button/link markup. Icon buttons, links, sliders and menu items have accessible names; menus support arrow keys and Escape. Dialogs contain focus, restore focus on close, and focus their first input where appropriate.

## 3. Shell and routes

The compact sidebar collapses automatically below 1100 px, with icon labels retained for assistive technology. The title bar provides global search (`/` focuses it) and Tauri-only window controls. The player remains mounted in `AppShell` outside the page transition, so route changes do not remount it.

Existing Milestone 1 routes are retained:

`/`, `/discover`, `/search`, `/library`, `/liked`, `/playlists`, `/albums`, `/artists`, `/recent`, `/settings`, `/album/:albumId`, `/artist/:artistId`, `/playlist/:playlistId`, and the not-found route.

`/queue` is new. It and the right-side queue drawer share `QueueList`, with individual removal and clear actions. Clicking the player track expands a full-window `NowPlaying` surface without unmounting the shell; Escape or its chevron restores focus to the opener. The expanded view uses backend-supplied track/artwork/source metadata, a restrained artwork-derived background, disabled transport and queue/info tabs. Idle explicitly says that no engine is connected rather than substituting a mock current track.

## 4. Screens

- **Home:** compact date/greeting, Jump back in, Recently played, Your playlists, New releases and Artists for you. No hero/dashboard section.
- **Discover:** one artwork-led featured release, new releases, curated playlists, artists and genre links.
- **Search:** live, deferred local filtering across songs, albums, artists and playlists; genre links, no-results state, deep-linked queries and saved recent searches on submit.
- **Library / Albums:** live sorting and library-type filtering; Artists has a sortable catalogue.
- **Liked / Recent:** persisted likes with sorting and honest, fixed demo listening history.
- **Playlists:** curated and personal collections, playlist creation, track addition/removal, confirmed deletion, and related collections.
- **Album / Artist / Playlist details:** large artwork, realistic metadata, track lists, related items and working queue actions. Unknown IDs show useful not-found states.
- **Queue / Settings:** persistent queue management; appearance, saved volume/mute preference, backend identity/paths and real desktop IPC probe. Settings uses plain sections rather than nested cards.

## 5. Mock data and local state

Typed models live in `src/types/music.ts`; the catalogue is centralized under `src/data/mock/`:

- 8 fictional artists, 12 fictional albums and 96 derived tracks.
- 6 curated playlists, one seeded personal playlist, 8 seeded likes, recent-listening entries and genre categories.
- Resolvers for artist/album/track lookup, artist albums/popular tracks, related artists, duration and catalogue search.
- 27 unique, deterministic WebP demo artworks (12 albums, 8 artist portraits, 6 playlist covers, 1 liked-songs cover), generated by `scripts/generate-artwork.py` using Pillow. Total source artwork is approximately 568 KB. These are original abstract demo images, not real releases or cover art; there is no external image-server dependency.

`uiStore` persists theme, collapsed navigation, volume and mute; queue/Now Playing visibility is session-only. Backend snapshot volume/mute takes precedence whenever a real track exists; idle output controls are explicitly saved preferences, and the saved mock queue is not labelled as a live engine queue. `libraryStore` persists likes, personal playlists, queue and recent searches. `toastStore` supplies short action confirmations. This UI state is deliberately separate from the backend-owned `playerStore` snapshot. LocalStorage is used only for the frontend demo until the Milestone 3 database takes over.

## 6. Interactions and playback honesty

Working frontend-only interactions include likes, personal playlist creation/deletion and membership, queue building/removal/clearing, live search, sorting/filtering, theme switching, volume/mute preference, context menus, modals, toasts, global search and navigation. `Ctrl/Cmd+K` focuses search; `Q` toggles queue; `M` and `↑/↓` change saved output preferences; `L` reports track-like availability; transport shortcuts explain their Milestone 4 status without changing playback. Search supports arrow selection, Enter to open and Shift+Enter to queue tracks. Library tabs, theme choices and Now Playing tabs implement roving keyboard focus. Dialogs and the queue drawer restore focus on close.

A shared `DataState` boundary handles loading, retryable error, offline and provider-disconnected states across routed pages. Local mock content is ready synchronously, so loading/error are explicit boundary states for future providers rather than artificial network delays; existing empty states cover empty likes, playlists, queue and searches.

There is **no fake playback**. Transport controls remain unavailable and explain “Playback arrives in Milestone 4”; no control changes the idle backend-owned snapshot or invents current-track metadata. The progress bar is non-interactive until an engine supplies position/duration. Volume is explicitly a saved preference, not an applied audio claim. The typed `call()` bridge remains the only IPC path; the M1 `ipc.ts`, `playerStore.ts` and `usePlayerState.ts` are unchanged.

## 7. Verification

Run against the final implementation:

```text
npm run typecheck                                      clean
npm test                                              9 files, 30 tests passed
npm run build                                         clean
cargo test --manifest-path src-tauri/Cargo.toml       11 passed
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
                                                       clean
```

The production Vite build emits 573.79 kB of JavaScript (176.77 kB gzip) and 52.75 kB of CSS (10.50 kB gzip), plus local fonts and artwork. Tests cover the original IPC/format/sidebar contracts, likes/playlists/queue/search history/volume state, track-row queue/like/playlist interactions, modal keyboard/focus handling, live/deep-linked search, backend-driven Now Playing, and loading/error/offline/disconnected states. Controlled Chromium scenarios also exercised search input and expanding Now Playing.

Chromium 156 was used for visual checks at **1920×1080, 1440×900, 1280×800 and 1024×680**. Home, Discover, Album, Library and Settings were captured at all four sizes; every route, including details and 404, was also rendered. These checks found no horizontal document overflow, broken loaded artwork or browser runtime exceptions. The sidebar collapses at the smallest required size and the persistent player stays fixed above scrollable content. Screenshots are local ignored artifacts under `.playwright-mcp/`.

## 8. Limitations and deferred work

- Audio output, transport, seeking, gapless playback, engine-owned queue hand-over and real listening history remain Milestone 4.
- Library scanning, metadata/database persistence and artwork caching remain Milestone 3. The demo's localStorage state is not a durable database replacement.
- Provider search/sign-in, Discord integration, MPRIS/media keys, system tray and output-device selection remain later milestones.
- Visual screenshots exercise Chromium, not a completed WebKitGTK desktop UI run. Rust tests and Clippy use the installed real WebKitGTK/libsoup development packages; no pkg-config stubs were used for this milestone. `npm run tauri build` and a native desktop visual/IPC pass remain release-gate checks.
- The UI is frontend-only and platform-neutral; native window/IPC access stays behind the Tauri boundary. Windows/Android layouts and native behavior have not been verified.
- There is no continuous animation, remote artwork request or third-party image dependency. Framer Motion transitions are short; reduced-motion CSS collapses transition durations. A token-level contrast/axe CI suite and provider-backed abortable network search remain follow-up verification/integration work.
- ESLint remains deferred as documented in Milestone 1; strict TypeScript and the tests above are the static/regression gates used here.

No commit was created. Milestone 1 remains commit `7fa7168`.
