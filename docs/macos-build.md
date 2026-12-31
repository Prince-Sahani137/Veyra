# macOS Build and Distribution

Veyra's macOS native build targets both Apple Silicon and Intel:

- Apple Silicon: `aarch64-apple-darwin`
- Intel: `x86_64-apple-darwin`
- Minimum macOS version: 14.2 (Sonoma)

The app bundle declares macOS 14.2 as its minimum supported version in
`src-tauri/tauri.conf.json` (`bundle.macOS.minimumSystemVersion`), and CI reads
`LSMinimumSystemVersion` back out of the built `Info.plist` to confirm it.

## What is implemented

| Area | Status |
|---|---|
| Native `.app` bundle, both architectures | Implemented, built in CI |
| DMG installers | Implemented, built in CI |
| ZIP distributions | Implemented, built in CI |
| Bundled yt-dlp (universal) + Deno (per architecture) | Implemented, executed inside the bundle in CI |
| Now Playing / Control Center metadata and state | Implemented, compiled and unit-tested in CI; **not yet verified on hardware** |
| Hardware media keys | Implemented, compiled and unit-tested in CI; **not yet verified on hardware** |
| Discord Rich Presence over the local IPC socket (`TMPDIR/discord-ipc-*`) | Implemented, compiled and unit-tested in CI; **not yet verified on hardware** |
| Menu bar icon, close-to-tray and Dock reopen | Implemented, compiled in CI; **not yet verified on hardware** |
| CoreAudio device switching, Bluetooth, sleep/wake | Existing shared engine; **not yet verified on hardware** |
| Unsigned open-source distribution | Implemented |

"Built in CI" means the artifact is produced and structurally verified.
"Not yet verified on hardware" means exactly that: see the
[physical Mac checklist](macos-testing-checklist.md). No CI run can promote any
of those rows to "verified".

## Distribution filenames

Every macOS release ships four files per architecture, plus the combined
checksum file:

| Architecture | Disk image | Archive | Updater bundle | Updater signature |
|---|---|---|---|---|
| Apple Silicon | `Veyra-macOS-Apple-Silicon.dmg` | `Veyra-macOS-Apple-Silicon.zip` | `Veyra-macOS-Apple-Silicon.app.tar.gz` | `Veyra-macOS-Apple-Silicon.app.tar.gz.sig` |
| Intel | `Veyra-macOS-Intel.dmg` | `Veyra-macOS-Intel.zip` | `Veyra-macOS-Intel.app.tar.gz` | `Veyra-macOS-Intel.app.tar.gz.sig` |

The single `SHA256SUMS.txt` covers all release assets across Linux, Windows
and macOS, along with `latest.json`. It is generated once, in the publish job,
after every platform artifact has been collected.

## Local build

On a Mac with Xcode Command Line Tools, Rust 1.90+ and Node.js 24+:

```bash
npm ci
npm run prepare:sidecars
TARGET="$(rustc -vV | sed -n 's/^host: //p')"
npm run tauri build -- --target "$TARGET" --bundles app,dmg
```

YouTube Music track downloads also need `ffmpeg` (`brew install ffmpeg`);
streaming and search work without it.

`prepare:sidecars` downloads the universal official yt-dlp macOS build and the
Deno runtime matching the host architecture, placing them in
`src-tauri/binaries/` under Tauri's required names:

- `veyra-yt-dlp-<target-triple>` (from `scripts/fetch-ytdlp.mjs`)
- `deno-<target-triple>` (from `scripts/fetch-deno.mjs`, SHA-256 verified)

Both are declared as `bundle.externalBin` entries in `src-tauri/tauri.conf.json`,
so Tauri copies them into `Veyra.app/Contents/MacOS/` next to the main binary.
At runtime Veyra probes `current_exe().parent()/veyra-yt-dlp` first, and adds that
directory to the `PATH` it gives yt-dlp so the bundled `deno` is discovered
without a system-wide Deno install. The source-tree copies are only a
`tauri dev` fallback; the installed app never depends on them.

### Output paths

```
src-tauri/target/<target>/release/bundle/macos/Veyra.app
src-tauri/target/<target>/release/bundle/dmg/Veyra-macOS-<Architecture>.dmg
src-tauri/target/<target>/release/bundle/Veyra-macOS-<Architecture>.zip
```

`<target>` is `aarch64-apple-darwin` or `x86_64-apple-darwin`;
`<Architecture>` is `Apple-Silicon` or `Intel`.

Tauri emits its own `Veyra_<version>_<arch>.dmg`; CI copies it to the
architecture-specific distribution name above and ships only the renamed file.
The ZIP is created from the `.app` parent directory so the archive contains a
single top-level `Veyra.app`.

## CI/CD

### Native build workflow (`.github/workflows/macos-build.yml`)

Runs on pushes to `main`, on PRs to `main`, and on manual dispatch. Both
architectures build in parallel:

1. Verify the runner's Rust host triple matches the requested target
2. Install npm dependencies and prepare both sidecars
3. Verify the downloaded sidecars answer `--version`
4. Frontend checks (lint, typecheck, test, build)
5. Rust checks (fmt, clippy, test) for the target triple
6. Build `.app` and DMG with `tauri build --bundles app,dmg`
7. Verify the bundle and `LSMinimumSystemVersion`
8. Run `veyra-yt-dlp --version` and `deno --version` **from inside the built app**
9. Rename the DMG to its distribution name
10. Create the ZIP and assert it contains the app, both sidecars, and `Info.plist`
11. Generate per-architecture checksums (`SHA256SUMS-Apple-Silicon.txt`, `SHA256SUMS-Intel.txt`)
12. Upload artifacts

Step 8 is the important one: a successful download says nothing about whether the
installed app can execute its sidecars. The check proves the binaries are present
inside `Contents/MacOS/`, carry the executable bit, and run on the architecture
being built.

### Release workflow (`.github/workflows/release.yml`)

Runs on `v*` tags and on manual dispatch. macOS adds to the existing pipeline:

| Job | Runner | Produces |
|---|---|---|
| `macos-arm64` | `macos-15` | Apple Silicon DMG + ZIP |
| `macos-x64` | `macos-15-intel` | Intel DMG + ZIP |
| `publish` | `ubuntu-latest` | Verifies all 7 assets, writes `SHA256SUMS.txt` |
| `apt-repository` | `ubuntu-22.04` | Signed APT repository (**tags only**) |

Artifact names:

- Linux: `veyra-linux-x86_64` (DEB + AppImage)
- Windows: `veyra-windows-x86_64` (NSIS EXE)
- macOS Apple Silicon: `veyra-macos-apple-silicon` (DMG + ZIP)
- macOS Intel: `veyra-macos-intel` (DMG + ZIP)

A manual dispatch builds and uploads artifacts only; it does not create a GitHub
Release and does not deploy the APT repository. The APT job is gated on
`github.ref_type == 'tag'` for that reason.

The `github-pages` environment is restricted to selected refs. It currently
allows the `main` branch; a `v*` **tag** rule must also be configured, otherwise
a tagged release will publish its GitHub Release but the APT job will be rejected
at the environment gate.

## Unsigned distribution

Veyra is distributed as an **unsigned, open-source application**:

- No paid Apple Developer account
- No Developer ID certificate
- No hardened runtime entitlements
- No Apple notarization

Users approve the first launch via **System Settings → Privacy & Security →
Open Anyway**. See the [installation guide](macos-installation.md).

## Requirements

- macOS 14.2+ (Sonoma)
- Rust 1.90+
- Node.js 24+
- Xcode Command Line Tools (`xcode-select --install`)

## Related documents

- [macOS installation guide](macos-installation.md)
- [Physical Mac test checklist](macos-testing-checklist.md)
