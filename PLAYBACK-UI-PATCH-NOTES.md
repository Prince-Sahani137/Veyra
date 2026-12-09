# Veyra queue, playback recovery, and LastWave-inspired mobile UX patch

This patch addresses the reported Android/mobile issues while preserving Veyra's existing desktop architecture and Spotify import implementation.

## Queue and playlists
- Added a native `queue_save_as_playlist` command that saves the complete queue, including local tracks and provider tracks, in the exact queue order.
- Provider entries are stored as `PlayRef` metadata without their expiring stream URLs; the provider is resolved again when the playlist is played.
- Queue-saved playlists are displayed as playlists with imported queue rows, a Play playlist action, and a combined track count. Playlist-card Play buttons now include provider/imported references instead of trying only the local `trackIds` array.
- Added matching command types/service wiring and demo IPC behaviour.

## Shuffle
- Queue-page and desktop queue-panel shuffle actions now update both the persisted queue order and the authoritative Rust playback engine's shuffle state.
- Shuffle controls reflect the engine's current state, prevent concurrent operations, and report whether shuffle was enabled or disabled.

## Android audio focus recovery
- Added a dedicated native command to rebuild the CPAL/AAudio output stream after Android audio focus/route transitions.
- The Android playback service now requests output recovery after a transient focus loss (for example, Google Voice Search/Assistant), rather than simply resuming a possibly invalidated audio stream.
- Recovery reopens the current decoder at the last consumed position and resumes the current track without changing the queue.
- Added a Rust regression test for focus recovery. This test is included but has not been run in this environment.

## Buffering
- Remote playback waits for a decoded buffer before starting or resuming and re-buffers after an underrun.
- Increased ring-buffer capacity and fixed decoded-frame accounting during gapless transitions.
- Mini-player and full-screen player communicate the buffering state.

## Stats and navigation stability
- Separated library-count stats from listening-history stats with distinct React Query keys. The previous shared key could cache a `LibraryStats` value where the Stats page expected `PlayStats`, causing `.map` on an undefined `songs`/`artists` value.
- Stats rendering now normalizes optional song/artist arrays and missing counters.
- Startup hydration defensively handles malformed/missing arrays from IPC responses.
- The route error boundary resets when the navigation location changes, so a failed page does not keep the next page trapped behind the same error screen.

## LastWave-inspired mobile navigation/UI
- Reworked the mobile bottom navigation so Home, Queue, Stats, and Playlists are direct destinations, not hidden in More. Settings and Search are direct actions in the Home header; More is reserved for secondary destinations.
- Settings and Search have direct actions in the mobile Home header.
- Queue is also reachable from the mini-player and the Now Playing "Up next" view.
- Kept the compact listening overview, current-track row, recent listening list, and artwork-focused mobile player. The supplied LastWave project was used as a visual/interaction reference; no LastWave source files or assets are included.

## Spotify
- Spotify import pages, services, and import command paths were not changed by this patch.

## Validation performed in the patch workspace
- TypeScript/TSX syntax parsing passed for 21 changed frontend/test files.
- Patch ZIP integrity passed.
- The Rust regression tests, full Cargo tests/clippy/fmt, full TypeScript typecheck/Vitest, Android Gradle build, and physical-device playback tests were not run here. The local workspace did not have Cargo/Rust or the project's installed Node dependencies/Android SDK.
- The focus-recovery behaviour and UI fixes therefore still require the next GitHub Actions APK build and testing on the target Android device.
