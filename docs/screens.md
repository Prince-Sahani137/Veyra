# Screen Specifications

All screens are desktop-first, responsive from 1024×680 upward. Below 1024 px the sidebar auto-collapses to icons; below 860 px the right panel becomes an overlay instead of a column. Nothing is hidden behind hover-only affordances on touch-sized windows.

---

## Shell

```
┌────────────┬───────────────────────────────────────┬──────────────┐
│  Sidebar   │  Page (scrolls)                       │ Right panel  │
│  248/72px  │                                       │ 340px (opt)  │
├────────────┴───────────────────────────────────────┴──────────────┤
│  PlayerBar 88px — always visible, always playing from Rust state   │
└───────────────────────────────────────────────────────────────────┘
```

The player bar is never re-mounted on navigation. Playback state comes from the Rust snapshot, so a page change cannot interrupt audio.

---

## A. Home

Purpose: re-entry point, not a dashboard.

1. **Greeting** — "Good evening" (local time), date in tertiary text. No user avatar.
2. **Continue listening** — horizontal row, 3–5 cards with a thin progress line on the artwork.
3. **Recently played** — compact 6-up grid.
4. **Made for you** — if a provider supplies recommendations; otherwise omitted entirely (no empty section headers).
5. **New releases** — album cards with year.
6. **Popular artists** — circular artwork, 6-up.
7. **Your playlists** — 4-up + "New playlist" tile.

Section headers: title left, "See all" right (only if a destination exists). Max 7 sections; horizontal scrollers use scroll-snap and edge fades, not arrow buttons.

Empty state (fresh install): one hero card "Add your music folder" + "Connect Jamendo" secondary. No fake content.

---

## B. Search

- Input pinned at top, 48 px, glass-2, `Cmd/Ctrl+K` focuses it, `Esc` clears.
- Debounce 280 ms; minimum 2 characters; in-flight requests cancelled on new input (AbortController).
- **Suggestions** while typing: recent searches (from `search_history`) + top 5 track/artist names.
- **Results**: segmented control `All · Tracks · Albums · Artists · Playlists` + provider filter chips (only providers with `search: true`).
- "All" shows max 4 per group with "See all" per group; dedicated tabs paginate (infinite scroll, 40/page).
- Result states: skeleton rows (not spinners), empty ("No results for ‘x’"), error with retry, and offline notice.
- Keyboard: `↑/↓` move, `Enter` play/open, `Shift+Enter` queue.

---

## C. Artist

Header: 320 px blurred artwork backdrop (single glass surface), circular portrait 180 px, name in display serif, monthly listeners if provided, `Play` (primary) + `Shuffle` + `Follow` (if provider supports).

Body: Popular tracks (top 5, numbered), Albums (grid), Singles & EPs, Appears on, Related artists. Tabs only when a section exceeds 12 items.

## D. Album

Two-column header (art 260 px), title, artist link, year · track count · duration, `Play`, `Shuffle`, `Add to library`, `⋯`.

Track list: `#`, title, duration, like, `⋯`. Playing row shows animated equaliser instead of the number. Multi-disc albums get disc headers. Footer shows total duration and copyright if provided.

## E. Playlist

Header with generated mosaic artwork (2×2 of first four covers) or user-set image, name (inline-editable), description, track count + total duration, `Play`, `Shuffle`, `⋯` (rename, delete, export).

Drag-to-reorder rows with a 2 px accent insertion line; reorder persists in one transaction. Remove is undoable via toast (5 s).

## F. Now Playing (expanded)

Full-window takeover over the shell (shell stays mounted underneath; closing returns instantly without state loss).

- Background: current artwork, blurred 80 px, scaled 1.2, 22 % opacity, plus radial vignette. One glass layer only.
- Left 55 %: artwork (shared-element transition from the player bar thumbnail), then title (serif 56 px), artist, album, like.
- Centre-bottom: transport row — shuffle, prev, play (64 px), next, repeat — then progress with elapsed/remaining.
- Right 45 %: tabs `Queue · Lyrics · Info`. Queue is the live engine queue with drag reorder; Lyrics shows timestamped lines with the active line highlighted and auto-scrolled (only if a source exists — otherwise the tab is hidden, not empty); Info shows provider, codec, bitrate, sample rate, file path (local) and a copy button.
- Source badge near the title: `Local` / `Jamendo` / `Spotify (remote)`. This is the honesty surface for "where is this audio coming from".
- `Esc` or the chevron collapses back to the player bar.

## G. Mini player

The persistent 88 px bar. Clicking the artwork or title expands Now Playing. Hovering the progress bar reveals a draggable handle. When idle (nothing ever played) it shows "Nothing playing" and a disabled transport — not a fake track.

## H. Library

Tabs: `Songs · Albums · Artists · Playlists · Recent · Folders`.

- Sort control (title, artist, album, added, duration) + direction, persisted.
- Filter chips by provider; local-only toggle.
- Search box scoped to the library (FTS5, instant, no network).
- Multi-select with `Shift`/`Cmd`, then bulk: add to playlist, queue, like, remove from library.
- `Folders` tab lists scanned roots with track counts, last scan time, `Rescan`, `Remove`. Removing a folder asks whether to delete its tracks from the library.

## I. Settings

Sections (left nav inside the page): Appearance, Playback, Audio, Providers, Discord, Library & Cache, Shortcuts, About.

- Appearance: theme, accent mode (dynamic / fixed / per-artwork), animation level, transparency level, sidebar/panel defaults.
- Playback: crossfade (off by default; only if the engine supports it), gapless (on), normalize volume (off until ReplayGain lands — shown disabled with a reason, not hidden).
- Audio: output device, sample rate info (read-only), buffer size.
- Providers: connect/disconnect, account label, capability list, per-provider "what this can and cannot do" text.
- Discord: master toggle, per-field toggles, privacy mode, connection status with reason.
- Library & Cache: folders, artwork cache size + clear, DB size + vacuum, export/import library JSON.
- About: version, build commit, dependency licences, links.

Every toggle writes through `settings.set` immediately (optimistic UI + rollback on error) and is read at startup from one snapshot.

---

## Responsive rules

| Width | Behaviour |
|---|---|
| ≥ 1440 | Sidebar 248, right panel 340, 6-up grids |
| 1200–1439 | Sidebar 248, right panel overlay, 5-up |
| 1024–1199 | Sidebar 72 (icons), 4-up, album column hidden in track rows |
| < 1024 | Sidebar overlay drawer, 3-up, player bar condenses (volume collapses into a popover) |

The player bar never wraps to two lines; it hides secondary controls in a `⋯` menu instead.

---

## Required states per screen

Every page must ship: loading (skeleton matching final layout), empty, error (message + retry), offline, and "provider not connected". A screen without all five is not done.
