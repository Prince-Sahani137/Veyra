# Veyra playback and Android UI patch

## Audio changes
- Remote sources now wait for a 1.25-second decoded buffer before first playback and after an underrun. The target is capped at 75% of the ring capacity so high-rate devices can still satisfy it.
- The audio ring was enlarged to 192,000 frames to absorb short decoder/network stalls.
- A missing frame in the middle of a CPAL callback is now treated as an underrun. Remote playback re-buffers rather than resuming on the first arriving sample; local playback is not forced through the network buffer gate.
- Decoder frame accounting is reset when the decoder worker activates a gapless standby track, not by the callback after the first frame is received. This prevents stale counters or a counter reset from making a gapless remote track wait indefinitely.
- Added regression tests for initial remote buffering, re-buffering after an underrun, remote gapless counter handoff, and high sample-rate buffer sizing.

## Mobile UI changes
- Home now has a compact listening overview (plays, tracks, artists, albums), a current-track row, recently played and picked-for-you lists, and a direct Spotify import link.
- The desktop title bar is hidden on phone layouts so it does not duplicate mobile navigation or consume the top of the screen. Safe-area top spacing is applied to the page content.
- Now Playing artwork and controls are sized more conservatively for short phone screens.
- The mini-player and full-screen player display “Buffering audio…” while the engine is re-buffering.
- Spotify import services and import-page logic were not modified.

## Reference handling
The LastWave project was used only as a design reference. No LastWave source code, assets, or components are included in this patch.

## Validation performed in the patch workspace
- TypeScript/TSX parser checks passed for the four changed TSX files.
- Basic delimiter and whitespace sanity checks passed for the two Rust files.
- Full `tsc --noEmit`, `cargo test`, `cargo fmt`, Android Gradle build, and physical-device testing were not performed here. The workspace does not contain the project dependencies or Rust toolchain, so the patch still needs CI and phone verification.
