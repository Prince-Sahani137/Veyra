# macOS Build and Distribution

Veyra's macOS native build targets both Apple Silicon and Intel:

- Apple Silicon: `aarch64-apple-darwin`
- Intel: `x86_64-apple-darwin`
- Minimum macOS version: 14.2 (Sonoma)

The app bundle declares macOS 14.2 as its minimum supported version. This matches the current CPAL 0.18 CoreAudio minimum documented by the project dependency.

## Implemented Features

The current macOS implementation includes:

- **Native app bundle** (`.app`) for both architectures
- **DMG installers** — `Veyra-macOS-Apple-Silicon.dmg` and `Veyra-macOS-Intel.dmg`
- **ZIP distributions** — `Veyra-macOS-Apple-Silicon.zip` and `Veyra-macOS-Intel.zip`
- **SHA-256 checksums** — Combined `SHA256SUMS.txt` for all platform artifacts
- **Bundled sidecars** — Universal yt-dlp macOS executable and architecture-specific Deno runtime
- **Now Playing & Control Center** — Native macOS media controls integration via Souvlaki
- **Media key support** — Hardware media keys (Play/Pause, Next, Previous, Stop, Seek)
- **Unsigned open-source distribution** — No Developer ID, no notarization required
- **GitHub Actions CI** — Builds and tests on Apple Silicon (`macos-15`) and Intel (`macos-15-intel`) runners
- **GitHub Release automation** — Publishes all seven distribution artifacts (Linux DEB/AppImage, Windows EXE, macOS DMG/ZIP ×2)

## Local Development Build

On a Mac with Xcode Command Line Tools, Rust 1.90+, and Node.js 24+ installed:

```bash
npm ci
npm run prepare:sidecars
npm run tauri build -- --bundles app,dmg
```

The build preparation downloads the universal official yt-dlp macOS executable and the Deno runtime matching the host architecture. Both are bundled as Tauri external binaries.

### Development Build (Debug)

```bash
npm run tauri dev
```

This runs the frontend against the native Rust backend with hot reload.

### Release Build (Production)

```bash
npm run prepare:sidecars
npm run tauri build -- --bundles app,dmg
```

Produces:
- `src-tauri/target/<arch>/release/bundle/macos/Veyra.app`
- `src-tauri/target/<arch>/release/bundle/dmg/Veyra-macOS-<Architecture>.dmg`
- `src-tauri/target/<arch>/release/bundle/Veyra-macOS-<Architecture>.zip`

Where `<arch>` is `aarch64-apple-darwin` or `x86_64-apple-darwin`, and `<Architecture>` is `Apple-Silicon` or `Intel`.

## CI/CD Pipeline

### Native Build Workflow (`.github/workflows/macos-build.yml`)

Runs on push to `feat/macos-phase-1` and PRs to `main`. Builds both architectures in parallel:

1. Verifies runner architecture matches target
2. Runs frontend checks (lint, typecheck, test, build)
3. Runs Rust checks (fmt, clippy, test)
4. Builds `.app` and DMG via `tauri build`
4. Renames DMG to architecture-specific distribution name
5. Creates ZIP in the bundle directory
6. Verifies ZIP contents
7. Generates per-architecture checksums
8. Uploads artifacts

### Release Workflow (`.github/workflows/release.yml`)

Runs on version tags (`v*`). Adds macOS jobs to existing Linux/Windows pipeline:

- **macos-arm64** — Apple Silicon DMG + ZIP on `macos-15`
- **macos-x64** — Intel DMG + ZIP on `macos-15-intel`
- **publish** — Collects all 7 artifacts, generates combined `SHA256SUMS.txt`, publishes GitHub Release
- **apt-repository** — Unchanged, publishes signed APT repo for Linux DEB

Artifact names:
- Linux: `veyra-linux-x86_64` (DEB + AppImage)
- Windows: `veyra-windows-x86_64` (NSIS EXE)
- macOS Apple Silicon: `veyra-macos-apple-silicon` (DMG + ZIP)
- macOS Intel: `veyra-macos-intel` (DMG + ZIP)

## Unsigned Distribution

Veyra is distributed as an **unsigned, open-source application**:

- No paid Apple Developer account required
- No Developer ID certificate
- No hardened runtime entitlements
- No Apple notarization
- Users approve via **System Settings → Privacy & Security → Open Anyway**

This is intentional. See [macOS Installation Guide](macos-installation.md) for user-facing instructions.

## CoreAudio & Media Controls

- **CoreAudio** — Veyra's existing Rust audio engine (CPAL + Symphonia) handles output device discovery, Bluetooth, sleep/wake recovery
- **Now Playing / Control Center** — Souvlaki integration publishes metadata, artwork, playback state
- **Media Keys** — Hardware keys routed through Veyra's existing `PlayerController` trait (same as Linux MPRIS / Windows SMTC)

## Requirements

- macOS 14.2+ (Sonoma)
- Rust 1.90+
- Node.js 24+
- Xcode Command Line Tools (`xcode-select --install`)

## Testing on Physical Mac

The following require physical Mac hardware and cannot be fully validated in CI:

- Audio output quality and device switching
- Bluetooth headphone connect/disconnect behavior
- Sleep/wake audio recovery
- Media key responsiveness
- Control Center / Now Playing UI interaction
- Gatekeeper "Open Anyway" flow
- DMG mount and drag-install experience

CI validates compilation, linking, bundle structure, and basic verification. Physical testing is required for audio and UX validation.