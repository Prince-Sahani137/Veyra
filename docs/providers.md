# Music Providers — Architecture, Legal Posture, Implementation Plan

The rule that shapes everything here: **a provider may only be marked `stream: true` if it has an explicit, documented right to serve audio to a third-party client.** Everything else is metadata-only, and the UI says so.

---

## 1. Capability matrix

| Provider | Search | Metadata | Stream audio | Auth | Legal basis | Ship in v1 |
|---|---|---|---|---|---|---|
| Local files | ✅ (FTS5) | ✅ (tags) | ✅ | none | User's own files | **Yes** |
| Jamendo | ✅ | ✅ | ✅ direct MP3 | `client_id` | Jamendo API v3.0, CC-licensed catalogue, attribution required | **Yes** |
| Spotify | ✅ | ✅ | ❌ | OAuth 2.0 PKCE | Web API ToS; Web Playback SDK needs Widevine → impossible in WebKitGTK | **Yes (metadata + remote control)** |
| Radio Browser | ✅ | ✅ | ✅ (public streams) | none | Community directory of publicly published streams | Optional |
| YouTube Music | ⚠️ | ⚠️ | ❌ not implemented | — | InnerTube is unofficial; ToS forbids extraction; 2025+ requires PoToken/signature solving | **No** (see §4) |

---

## 2. Local provider

- Scan: `walkdir` over user-selected folders, extension allow-list (`mp3 flac wav ogg oga opus m4a aac aiff alac`).
- Metadata: `lofty` → title, artist, album artist, album, track/disc no, year, duration, codec, bitrate, sample rate, channels, embedded picture.
- Artwork: extract embedded picture → hash → write to cache → compute palette. Fallback: `cover.jpg`/`folder.jpg` in the album directory.
- Missing tags: derive from filename pattern (`NN - Artist - Title`) and mark `metadata_source = "filename"` so the UI can show it honestly.
- Incremental: compare `(path, size, mtime)`; unchanged files are skipped. Deletions are detected per-folder and soft-handled (track removed from library, playlists keep a dangling reference that renders as "Unavailable").
- Scan runs on a bounded blocking pool (4 workers), emits `library:scan` progress, is cancellable, and never blocks the UI.

## 3. Jamendo (the only streaming provider in v1)

- Base: `https://api.jamendo.com/v3.0/`, `format=json`, `client_id` required (free registration by the user; entered in Settings, stored in config, **not** compiled in).
- Endpoints used: `/tracks` (with `search`, `album_id`, `artist_id`, `limit`, `offset`, `include=musicinfo`), `/albums`, `/artists`, `/playlists`.
- Playback: `audio` field is a direct MP3 URL on Jamendo's CDN. Short-lived enough that we treat it like any remote URL: resolve on play, never persist.
- **Obligations:** display "Music by Jamendo" attribution with a link, show the licence (CC) per track where provided, link back to the artist page. The API is free for non-commercial use; commercial distribution requires an agreement with Jamendo — documented in `README` and Settings.
- Rate limits: respect `429`, exponential backoff, cache search results for 60 s in TanStack Query.

## 4. YouTube Music — recommendation: do not implement

Findings (crates checked on crates.io, 2026-11): `innertube-rs` 0.12, `ytmusic-api` 0.2.1, `ytmusic-rs` 0.1.1, `rs-ytmusic-api` 0.1.1 — all small, young, single-maintainer projects with low download counts, tracking an undocumented private API.

Technical reality:
1. Metadata is reachable via `youtubei/v1/search` and `browse`, but Google changes response shapes without notice.
2. Audio extraction now generally requires deciphering the `signatureCipher` and, increasingly, a `PoToken` bound to a browser session. This is an arms race that breaks monthly.
3. Doing it means circumventing technical protection measures and the YouTube ToS, and it is exactly the "unauthorised stream extraction" your brief forbids.

**Decided:** option A (no unofficial extraction, no YouTube Music integration) plus option C (an external provider plugin architecture so anyone who wants it can build it outside this repository). The core app never ships or links such a resolver, and the plugin protocol below is designed so that adding one requires no change to Veyra's own code.

If you want YT Music metadata-only (search + album pages, no playback), that is technically feasible but still ToS-grey and breakage-prone. Not shipped.

## 5. Spotify

- Auth: OAuth 2.0 **Authorization Code + PKCE**, public client, loopback redirect (`http://127.0.0.1:<ephemeral>/callback`). No client secret anywhere. Refresh token → keyring.
- Scopes: `user-read-private`, `playlist-read-private`, `user-library-read`, `user-read-playback-state`, `user-modify-playback-state`.
- Data: `/search`, `/albums/{id}`, `/artists/{id}`, `/me/playlists`, `/me/tracks`.
- Playback: **cannot** be routed through our engine. The Web Playback SDK requires EME/Widevine, which WebKitGTK does not provide. So the Spotify provider exposes `stream: false` and `remote_control: true`: pressing Play sends `PUT /me/player/play` to the user's active Spotify Connect device (requires Premium). Our player bar then mirrors the remote state via polling `/me/player` (3 s while visible, paused when hidden) and MPRIS reflects it.
- Honest UX: the track row shows a Spotify badge and the play button is a "Play on Spotify" affordance, not a fake local play.
- Developer policy: no caching of Spotify audio, no circumvention of Premium, attribution per their brand guidelines, no use of their catalogue to train models.

## 6. Adding a provider (the contract)

1. Create `src-tauri/src/providers/<name>/mod.rs` implementing `MusicProvider`.
2. Map the payload into the normalised models; never leak provider structs into `models/`.
3. Declare `Capabilities` truthfully.
4. Register in `ProviderRegistry::new()`.
5. Add a `providers` row (id, display name) via a migration.
6. Add fixture-based tests against recorded JSON — no live network in CI.

The frontend needs **zero** changes: it renders from `Capabilities` and the normalised model.

### 6.1 External plugins (sidecar protocol)

Built-in providers are Rust modules compiled into the app. Third-party providers are **separate executables** that speak a line-delimited JSON-RPC protocol over stdio. The core never loads shared objects, never links a plugin, and never executes one that the user has not explicitly installed and enabled.

**Discovery.** Plugins live in `$XDG_DATA_HOME/veyra/plugins/<id>/` and are described by `plugin.json`:

```jsonc
{
  "schemaVersion": 1,
  "id": "com.example.ytmusic",
  "name": "YouTube Music (unofficial)",
  "version": "0.3.1",
  "exec": ["./ytmusic-provider", "--stdio"],
  "capabilities": { "search": true, "metadata": true, "stream": true, "auth": "none" },
  "permissions": { "network": ["music.youtube.com"] }
}
```

**Protocol.** The host spawns the process on first use, writes one JSON object per line to stdin, reads one JSON object per line from stdout; stderr is captured into the log. Methods: `initialize`, `search`, `track`, `album`, `artist`, `stream_url`, `shutdown`. Payloads are the same normalised models the built-in providers return — the plugin is responsible for mapping its upstream API.

**Trust and safety.**
- Installing a plugin is an explicit action with a warning that it runs third-party code with the user's privileges.
- The manifest's `permissions.network` hosts are shown before enabling; a plugin requesting hosts it did not declare is stopped.
- A plugin that crashes or exceeds its request timeout is marked failed for the session and the UI shows "Provider unavailable", never a hang.
- Plugin-provided `stream_url` values are still fetched by the core downloader, so the existing allow-list, size limit and content-type checks apply.
- No plugin is bundled, and none is enabled by default.

This is the sanctioned path for YouTube Music, SoundCloud or anything else the core will not implement. It is scheduled for Milestone 7 alongside the provider registry; the manifest and RPC shape are fixed now so the built-in providers can be refactored onto the same trait without churn.

## 7. URL and failure lifecycle

```
play(track)
  └─ resolve_playback()  ──► PlaybackSource { url, expires_at?, headers? }
        └─ HttpRangeSource opens, engine starts
              └─ on 403/410/expired: re-resolve once, seek to last position, continue
                    └─ on second failure: emit STREAM_EXPIRED, skip track after user-visible notice
```

Nothing about a resolved URL is written to SQLite, logs, or Discord. Tokens are redacted in `tracing` via a `Secret` newtype with a custom `Debug`.
