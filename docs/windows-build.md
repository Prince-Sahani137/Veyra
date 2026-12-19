# Windows build guide

Veyra's Windows release is an NSIS installer (`.exe`). The build workflow runs on GitHub-hosted Windows runners, so a Windows development machine is not required to produce release installers. The supported Windows download is the NSIS setup installer; the raw `veyra.exe` is not published by itself because it needs its companion sidecars.

## Local prerequisites

- Node.js 22.22.2 or newer
- Rust stable with the MSVC toolchain
- Visual Studio Build Tools with the Desktop development with C++ workload
- WebView2 Runtime (the installer configuration uses the WebView2 bootstrapper)

From PowerShell at the repository root. The Tauri build hooks automatically download the pinned Windows x86_64 yt-dlp executable and pinned Deno runtime, verify both against their published SHA-256 checksums, and bundle both sidecars with the installer:

```powershell
npm ci
# Needed before running Cargo checks directly; the Tauri build hook also prepares these.
npm run prepare:sidecars
npm run tauri build -- --bundles nsis
```

The installer is normally written to:

```text
src-tauri/target/release/bundle/nsis/*.exe
```

## GitHub release builds

Push a version tag such as `v0.1.0`. The `Build and publish release` workflow builds the NSIS installer and attaches it to the matching GitHub Release. Download the installer from the release's Assets section.

The installer includes the Veyra application, yt-dlp sidecar, and Deno runtime. End users do not need to install Node.js, Deno, or yt-dlp separately. To download YouTube Music tracks, install `ffmpeg` (including `ffprobe`) and make sure it is on `PATH`, for example with `winget install Gyan.FFmpeg`; search and streaming do not require it.

The current installer is not code-signed. Windows SmartScreen may display an unknown-publisher warning until the application has an appropriate signing certificate and reputation.
