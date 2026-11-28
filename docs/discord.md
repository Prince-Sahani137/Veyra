# Discord Rich Presence — Implementation Plan

Scope: **desktop Rich Presence over Discord's local IPC socket**. No Embedded Activities, no Gateway bot, no OAuth2, no web server.

---

## 1. Protocol facts we build against

| Item | Value |
|---|---|
| Transport | Unix domain socket (Linux) |
| Socket path | `$XDG_RUNTIME_DIR/discord-ipc-0` … `-9`, then `$TMPDIR/discord-ipc-N`, then `/tmp/discord-ipc-N` |
| Sandboxed clients | `$XDG_RUNTIME_DIR/snap.discord/discord-ipc-N`, `$XDG_RUNTIME_DIR/app/com.discordapp.Discord/discord-ipc-N` |
| Framing | `u32 opcode` + `u32 payload_len`, both **little-endian**, then UTF-8 JSON |
| Opcodes | `0 HANDSHAKE`, `1 FRAME`, `2 CLOSE`, `3 PING`, `4 PONG` |
| Handshake | `{"v": 1, "client_id": "<application id>"}` |
| Command | `{"cmd":"SET_ACTIVITY","args":{"pid":<u32>,"activity":{…}},"nonce":"<uuid>"}` |
| Clear | same command with `"activity": null` |
| Reply | `{"cmd":"SET_ACTIVITY","evt":null\|"ERROR","data":…,"nonce":…}` |
| Keepalive | Discord sends `PING`; we must echo the same payload back as `PONG` |
| Rate limit | Presence updates are throttled server-side (historically 5 per 20 s) — we coalesce locally |

`client_id` is the **Application ID** from <https://discord.com/developers/applications>. It is public, not a secret. It is configurable in Settings so users can point the app at their own Discord application if they fork it.

## 2. Activity payload

```jsonc
{
  "type": 2,                       // 2 = "Listening to"; verify the desktop client honours it,
                                   // fall back to "Playing" if the field is ignored
  "details": "Blinding Lights",    // ≤ 128 chars
  "state": "The Weeknd · After Hours",
  "timestamps": { "start": 1764331200000, "end": 1764331400000 },  // epoch ms
  "assets": {
    "large_image": "pm_logo",      // uploaded asset key, NOT a URL
    "large_text": "After Hours",
    "small_image": "provider_local",
    "small_text": "Local library"
  },
  "buttons": [ { "label": "Open in Veyra", "url": "https://…" } ]  // optional, ≤ 2
}
```

### Artwork reality check

Discord RPC cannot render an arbitrary album-art URL. Only **uploaded assets** (Developer Portal → Rich Presence → Art Assets) work officially. Therefore:

- We ship a small set of assets: app logo, `playing`, `paused`, `provider_local`, `provider_jamendo`, `provider_spotify`, `provider_radio`.
- `large_image` uses the provider/state asset; `large_text` carries the album name so information is not lost.
- The `mp:external/…` trick that proxies arbitrary images **is undocumented and may break or leak the image URL**. It ships as an experimental, off-by-default toggle labelled as such. Never on by default, never in privacy mode.

### Timestamps must be truthful

| Playback state | Presence |
|---|---|
| Playing | `start = now − positionMs`, `end = start + durationMs` |
| Paused | **no `timestamps`**, `state` prefixed `"Paused · "` — otherwise Discord shows a timer that keeps advancing while audio is stopped |
| Buffering | no timestamps, `state` = `"Buffering…"` |
| Stopped / idle / app closing | `SET_ACTIVITY` with `activity: null` |
| Seek | recompute `start`; send at most once per 5 s |
| Track change | immediate send (subject to the 5/20 s budget; queue the latest and drop intermediate states) |

The timestamp is derived from the audio engine's frame-accurate position, never from a UI timer.

## 3. Client design (`src-tauri/src/discord/`)

We do **not** use `discord-rich-presence` at runtime. It is a blocking-thread design; we need async, cancellation, and a strict reconnect policy. It is a useful reference (it does ship `ipc_unix.rs`). Our client is ~250 lines:

```
client.rs   UnixStream + read/write loops, framing codec, ping/pong
state.rs    ConnectionState machine, backoff, socket discovery
presence.rs pure functions: PlayerSnapshot -> Activity JSON (unit-testable)
```

State machine:

```
Idle ──enable──► Discovering ──socket found──► Connecting ──► Handshake ──► Ready
  ▲                   │ no socket (poll 10 s)       │ fail              │ error/EOF
  └──disable──────────┴─────────────────────────────┴──── Backoff ◄──────┘
                                                        (1s,2s,5s,10s,30s cap)
```

- Reconnect forever while enabled, with jitter, capped at 30 s.
- `Ready` → subscribe to `PlayerState` broadcasts; coalesce updates with a 2 s debounce and a hard 5-per-20 s token bucket.
- On `CLOSE` frame or socket EOF → back to `Backoff`, emit `discord:status`.
- On app exit: send `activity: null`, wait up to 400 ms, then drop the socket. Never block shutdown longer than that.
- On suspend/resume (logind `PrepareForSleep` via zbus) → drop and rediscover.
- All payload logging goes through a redacting formatter (no tokens exist here, but the activity contains user listening data — privacy mode must also apply to logs).

## 4. Settings

| Setting | Default | Effect |
|---|---|---|
| Enable Rich Presence | on (once configured) | master switch |
| Show song title | on | else `details = "Listening to music"` |
| Show artist | on | else omit from `state` |
| Show album | on | else omit from `large_text` |
| Show elapsed time | on | else omit `timestamps` |
| Show buttons | off | adds up to 2 buttons |
| Privacy mode | off | generic strings, no artwork, no timestamps, no album |

Changing any setting re-sends immediately (respecting the rate limit).

## 5. Testing

| Test | Type | Notes |
|---|---|---|
| Frame encode/decode round-trip | unit | golden byte vectors |
| `PlayerSnapshot → Activity` matrix (playing/paused/seeking/stopped/privacy) | unit | golden JSON, no network |
| Socket discovery order | unit | temp dirs + `XDG_RUNTIME_DIR` override |
| Handshake + SET_ACTIVITY against a mock Unix server | integration | tokio listener, asserts exact frames |
| Reconnect after server closes socket | integration | mock server drops connection mid-session |
| Real Discord | **manual** | connect, play, pause, seek, restart Discord, quit app |

Manual checklist lives in `tests/manual/discord.md` because a real client cannot run in CI.

## 6. Known limitations (documented in Settings → Discord)

- Requires the Discord **desktop** client running on the same machine; the web client has no IPC.
- Requires "Activity Status" enabled in Discord's privacy settings.
- Buttons are visible to other users, not to the author.
- Album artwork is limited to uploaded assets unless the experimental mode is enabled.
- Flatpak builds need `--filesystem=xdg-run/discord-ipc-0` (see `linux-build.md`); without it the socket is invisible.
- "Listening to" depends on Discord honouring `type: 2`; verified during Milestone 5, with a documented fallback.
