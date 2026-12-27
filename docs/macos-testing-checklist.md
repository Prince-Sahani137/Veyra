# Physical Mac Test Checklist

Every item below **requires a real Mac**. None of them have been executed yet.
The status column is intentionally empty so that a passing CI run can never be
mistaken for a passing device test.

Last updated: 2026-12-26 · Build under test: `0.1.3` + `main`

## What CI already covers (do not re-test)

These are proven by `.github/workflows/macos-build.yml` on both architectures:

- Compilation, `cargo fmt`, `cargo clippy -D warnings`, the full Rust and frontend test suites
- `.app` bundle structure and `LSMinimumSystemVersion` = 14.2
- Both sidecars present in `Contents/MacOS/`, executable, and answering `--version`
- ZIP contains `Veyra.app` with both sidecars; DMG produced and renamed
- SHA-256 checksums generated for the shipped files

That is the whole list. Everything else is unverified.

## Status legend

- ⬜ not run
- ✅ pass (record macOS version and Mac model)
- ❌ fail (open an issue with the console output)
- ⚠️ pass with caveat (describe the caveat)

## Results table

| # | Test | Hardware needed | Status |
|---|---|---|---|
| 1 | Install from the Apple Silicon DMG | Apple Silicon Mac | ⬜ |
| 2 | Install from the Intel DMG | Intel Mac | ⬜ |
| 3 | First launch and Gatekeeper approval | either | ⬜ |
| 4 | Application startup and shutdown | either | ⬜ |
| 5 | Local music playback | either | ⬜ |
| 6 | YouTube Music playback | either | ⬜ |
| 7 | yt-dlp and Deno execution from the installed app | either | ⬜ |
| 8 | Output-device switching | either, 2+ outputs | ⬜ |
| 9 | Bluetooth headphone connect/disconnect | either, BT headphones | ⬜ |
| 10 | Sleep and wake recovery | either | ⬜ |
| 11 | Hardware Play/Pause, Next, Previous keys | either | ⬜ |
| 12 | Control Center Now Playing metadata | either | ⬜ |
| 13 | Artwork display | either | ⬜ |
| 14 | Seeking and playback-state synchronization | either | ⬜ |
| 15 | Updating an existing installation | either | ⬜ |
| 16 | Uninstalling the application | either | ⬜ |
| 17 | Discord Rich Presence connects and updates | either, Discord desktop installed | ⬜ |
| 18 | Menu bar icon, close-to-tray and Dock reopen | either | ⬜ |

---

## 1–2. Install from DMG

1. Download the correct DMG for the machine's architecture
   (`Apple Silicon` for M-series, `Intel` for pre-2020).
2. Verify the DMG with `shasum -a 256 Veyra-macOS-<Architecture>.dmg` and compare it with the matching line in `SHA256SUMS.txt` (or download every release asset and run `shasum -a 256 -c SHA256SUMS.txt`).
3. Open the DMG. The window should show `Veyra.app` and an `Applications` shortcut.
4. Drag `Veyra.app` onto `Applications`.
5. Eject the volume.

**Pass:** the app appears in `/Applications`, the DMG window layout is usable, and
the archive's architecture matches the machine (no "wrong architecture" alert).

## 3. First launch and Gatekeeper approval

1. Launch from Applications or Spotlight.
2. Expect the unsigned-developer block.
3. System Settings → Privacy & Security → **Open Anyway** → authenticate → **Open**.
4. Confirm the app launches and later launches need no approval.

**Pass:** the documented path works. Do not disable Gatekeeper globally.

## 4. Startup and shutdown

1. Launch, use the app for a minute, quit with ⌘Q.
2. Confirm the process exits (Activity Monitor) and Now Playing is cleared from Control Center.
3. Relaunch; confirm library and settings persist.

## 5. Local music playback

1. Add a local folder, play a track.
2. Confirm audible output, position advancing, pause/resume, and next/previous.

## 6. YouTube Music playback

1. Search YouTube Music and play a result.
2. Play a second track to confirm prefetched stream resolution.

**Pass:** audio starts without a bot-check error on a normal home connection.
Datacenter/VPN IPs will fail this by design.

## 7. yt-dlp and Deno execution from the installed app

This is the one item CI can only approximate.

1. `"/Applications/Veyra.app/Contents/MacOS/veyra-yt-dlp" --version`
2. `"/Applications/Veyra.app/Contents/MacOS/deno" --version`
3. In the app, run a YouTube Music search and confirm results appear.

**Pass:** both commands print a version, and search works with no system-wide
yt-dlp or Deno installed. If only the in-app search fails while the CLI works,
the `PATH` handoff from yt-dlp to the bundled `deno` is the suspect.

## 8. Output-device switching

1. Start playback on built-in speakers.
2. Switch to wired headphones (or another output) from the app's Settings → Audio
   **and** from the macOS Control Center.
3. Switch back mid-track.

**Pass:** playback continues or resumes at approximately the same position; no
silence, no crash, no stuck "Buffering".

## 9. Bluetooth headphone connect/disconnect

1. Connect BT headphones, select them, play.
2. Disconnect the headphones while playing, then reconnect.
3. Repeat with the headphones connected before Veyra launches.

## 10. Sleep and wake recovery

1. Play a track, close the lid (or sleep), wait a minute, wake.
2. Also sleep while paused, and sleep with nothing playing.

**Pass:** audio either resumes cleanly or stops without a crash, and the app does
not need a restart.

## 11. Hardware media keys

With Veyra focused and with another app focused: press Play/Pause, Next, Previous,
and (if present) Stop on the keyboard / Touch Bar.

**Pass:** each key drives Veyra through the same `PlayerController` path used by
the UI (state and UI agree). Unrelated keys must not change volume or shuffle.

## 12. Control Center Now Playing metadata

Open Control Center while a track plays. Check title, artist, album, elapsed time
and total duration; pause and resume from Control Center.

**Pass:** metadata matches the app, the Play/Pause control drives Veyra, and the
entry disappears after quitting.

## 13. Artwork display

1. Play a track whose artwork is cached locally.
2. Play a track with only a remote artwork URL.
3. Play a track with no artwork.

**Pass:** artwork appears in Now Playing/Control Center (not a placeholder), and
the no-artwork case does not show a stale image.

## 14. Seeking and playback-state synchronization

1. Seek with the in-app scrubber, from Control Center, and with the keyboard seek
   keys if a media scrubber is available.
2. Verify elapsed time in the UI and in Control Center agree within ~1 s.

**Pass:** seeks clamp at both ends, repeated seeks do not deadlock, and the UI
never disagrees with the engine.

## 15. Updating an existing installation

1. Install an older build, then install the newer DMG/ZIP over it.
2. Confirm library and settings survive and the app launches.

**Pass:** no duplicate app entries, no permission prompts beyond the first
Gatekeeper approval, no data loss.

## 16. Uninstalling

1. Quit, drag `Veyra.app` to Trash, empty it.
2. Optionally remove `~/Library/Application Support/io.github.prince-sahani.veyra`,
   `~/Library/Caches/io.github.prince-sahani.veyra` and
   `~/Library/Preferences/io.github.prince-sahani.veyra.plist`.

**Pass:** the app is gone, no background process remains, and the documented
paths are the ones actually used.

## 17. Discord Rich Presence

1. With Discord for macOS running and signed in, enable Settings → Integrations
   → Discord Rich Presence.
2. Play, pause, and change tracks; inspect the Discord profile activity.
3. Quit Discord while Veyra runs, then start Discord again.

**Pass:** the profile shows the current track without local file paths, updates
on transport changes, shows "Waiting for Discord" while Discord is closed, and
reconnects automatically when Discord returns.

## 18. Menu bar icon and close to tray

1. Confirm the Veyra icon appears in the menu bar; right-click it and use its
   Show, Play / Pause, Next, and Previous menu items without quitting.
2. Enable Settings → Integrations → Close to tray, close the window, then click
   the menu bar icon and the Dock icon.
3. Disable Close to tray and close the window again, and use Quit Veyra from the
   menu bar icon.

**Pass:** the icon and shortcuts work; closing with the preference on hides the
window while playback continues; both the menu bar icon and the Dock icon
restore it; Quit exits cleanly. If the menu bar icon is unavailable, the switch
is disabled with an explanation.

---

## Reporting results

Record for each item: macOS version, Mac model/chip, build tested, and the exact
observation. A failure should include the console output from
`/Applications/Veyra.app/Contents/MacOS/veyra` started from Terminal, if it
launches that way. (The executable is lowercase `veyra` — the Cargo binary name.
`Veyra.app` is the bundle name from `productName`.)
