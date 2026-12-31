# Installing Veyra on macOS

Veyra is an open-source, unsigned macOS application. This guide explains how to download, verify, install, and run Veyra on macOS 14.2 or later.

## Verification status

The packaging described here is built and structurally verified by CI on real
Apple Silicon and Intel macOS runners: bundle layout, minimum system version,
bundled yt-dlp and Deno, DMG/ZIP contents and checksums.

Anything that needs a person in front of a Mac — Gatekeeper approval, DMG drag
install, Control Center, media keys, Bluetooth, sleep/wake — is **not yet
verified on hardware**. Those items are tracked in
[macos-testing-checklist.md](macos-testing-checklist.md).

## Choose Your Architecture

| Mac Model | Download |
|-----------|----------|
| Apple Silicon (M1, M2, M3, M4) | `Veyra-macOS-Apple-Silicon.dmg` or `.zip` |
| Intel (2020 and earlier) | `Veyra-macOS-Intel.dmg` or `.zip` |

To check your Mac's architecture: **Apple Menu () → About This Mac → Chip** or **Processor**.

---

## Option 1: Install from DMG (Recommended)

1. **Download** the appropriate `.dmg` file from the [GitHub Releases](https://github.com/Prince-Sahani137/Veyra/releases) page.
2. **Verify the checksum** (see [Verify Checksums](#verify-checksums) below).
3. **Open the DMG** — double-click the downloaded file.
4. **Drag Veyra** into the **Applications** folder shortcut in the DMG window.
5. **Eject the DMG** — right-click the mounted volume in Finder and select **Eject**.
6. **Launch Veyra** from **Applications** or **Spotlight** (⌘Space, type "Veyra").

### First Launch — Gatekeeper

Because Veyra is unsigned (no paid Apple Developer account), macOS Gatekeeper will block the first launch:

> **"Veyra" cannot be opened because the developer cannot be verified.**

**To allow it:**

1. Open **System Settings** (or **System Preferences** on older macOS).
2. Go to **Privacy & Security** (or **Security & Privacy** → **General**).
3. Scroll down to the **Security** section — you'll see:
   > **"Veyra" was blocked from use because it is not from an identified developer.**
4. Click **Open Anyway**.
5. Enter your Mac password / Touch ID.
6. In the dialog that appears, click **Open**.

Veyra will now launch normally. This only needs to be done once per version.

---

## Option 2: Install from ZIP

1. **Download** the appropriate `.zip` file from the [GitHub Releases](https://github.com/Prince-Sahani137/Veyra/releases) page.
2. **Verify the checksum** (see below).
3. **Extract** — double-click the ZIP file in Finder.
4. **Move `Veyra.app`** to your **Applications** folder (drag from the extracted folder).
5. **Launch** from **Applications** or **Spotlight**.
6. **Follow the Gatekeeper steps** above if prompted.

---

## Verify Checksums

Every release includes a `SHA256SUMS.txt` file that lists every desktop release
asset (Linux, Windows and macOS). Compare your download against its matching line:

```bash
shasum -a 256 Veyra-macOS-Apple-Silicon.dmg
# Compare the output with the value in SHA256SUMS.txt
```

If you downloaded every release asset into the same folder, verify them all at once:

```bash
shasum -a 256 -c SHA256SUMS.txt
```

**Note:** Use `shasum -a 256` on macOS (the native equivalent of `sha256sum`).

**If the checksums don't match, do not run the application.**

---

## Requirements

- **macOS 14.2 (Sonoma)** or later
- **Apple Silicon** or **Intel** Mac
- No Apple Developer account required
- No admin privileges required (only for first-launch approval)
- Optional: `ffmpeg` (`brew install ffmpeg`) for YouTube Music track downloads; streaming and search work without it

---

## Updating Veyra

1. Download the new version's DMG or ZIP.
2. Verify the checksum.
3. Install over the existing version (DMG: drag to Applications → **Replace**; ZIP: move to Applications → **Replace**).
4. Launch — if Gatekeeper blocks the new build, approve it again under System Settings → Privacy & Security.

---

## Uninstalling Veyra

1. Quit Veyra (⌘Q or right-click Dock icon → **Quit**).
2. Open **Finder** → **Applications**.
3. Drag **Veyra.app** to **Trash**.
4. Empty Trash.

**Optional: Remove data files**

```bash
# Library, downloaded music and cache (safe to delete)
rm -rf ~/Library/Application\ Support/io.github.prince-sahani.veyra
rm -rf ~/Library/Caches/io.github.prince-sahani.veyra
rm -f ~/Library/Preferences/io.github.prince-sahani.veyra.plist
```

---

## Common Problems

| Problem | Solution |
|---------|----------|
| "App is damaged and can't be opened" | Re-download; verify checksum. The file may be incomplete. |
| "Open Anyway" button not visible | Wait ~30 seconds after the blocking alert, then check **Privacy & Security** again. |
| Veyra won't launch after macOS update | Re-run the **Open Anyway** steps. macOS updates can reset Gatekeeper approvals. |
| Media keys don't work | Ensure Veyra is the active music player. Close other music apps (Music, Spotify, etc.). |
| No audio output | Open Veyra **Settings → Audio** and select your output device. |
| YouTube Music fails with "Sign in to confirm" | This is a YouTube bot check on datacenter IPs. Use a personal IP or add cookies (see in-app help). |
| YouTube Music downloads fail asking for ffmpeg | Install ffmpeg with `brew install ffmpeg` and retry. Streaming and search do not need it. |

---

## Privacy & Security Notes

- Veyra stores its library database and settings in `~/Library/Application Support/io.github.prince-sahani.veyra/`
- No telemetry, analytics, or network requests except for:
  - Playing music from your chosen sources (YouTube, local files, etc.)
  - Fetching artwork/metadata for the currently playing track
  - Checking GitHub Releases for signed in-app updates and custom announcements on launch and periodically (or when you press **Check for updates**)
- In-app updates are verified against Veyra's updater public key before installation; you can also update manually from GitHub Releases.
- No data leaves your Mac without your action.

---

## Building from Source

If you prefer to build Veyra yourself:

```bash
git clone https://github.com/Prince-Sahani137/Veyra.git
cd Veyra
npm ci
npm run prepare:sidecars
TARGET="$(rustc -vV | sed -n 's/^host: //p')"
npm run tauri build -- --target "$TARGET" --bundles app,dmg
```

The built `.app` will be in `src-tauri/target/<arch>/release/bundle/macos/`.

---

## Support

- **GitHub Issues**: [Report bugs or request features](https://github.com/Prince-Sahani137/Veyra/issues)
- **Discussions**: [Ask questions](https://github.com/Prince-Sahani137/Veyra/discussions)

---

*Veyra is licensed under MIT OR Apache-2.0. See [LICENSE-MIT](../LICENSE-MIT) and [LICENSE-APACHE](../LICENSE-APACHE).*
