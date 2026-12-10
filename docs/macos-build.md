# macOS build foundation

Veyra's macOS native build targets both Apple Silicon and Intel:

- Apple Silicon: `aarch64-apple-darwin`
- Intel: `x86_64-apple-darwin`

The app bundle declares macOS 14.2 as its minimum supported version. This matches the current CPAL 0.18 CoreAudio minimum documented by the project dependency.

## Local development build

On a Mac with Xcode Command Line Tools, Rust, and Node.js 24 installed:

```bash
npm ci
npm run prepare:sidecars
npm run tauri build -- --bundles app
```

The build preparation downloads the universal official yt-dlp macOS executable and the Deno runtime matching the host architecture. Both are bundled as Tauri external binaries.

The current Phase 1 build is unsigned. It is intended for native compilation and testing. Developer ID signing, hardened-runtime entitlements, notarization, DMG packaging, Control Center/media keys, Discord IPC, and menu-bar integration are not included in this phase.

A macOS GitHub Actions workflow builds and tests native app bundles on Apple Silicon and Intel runners.
