# Linux build and package guide

Veyra's primary Linux distribution formats are Debian packages (`.deb`) and AppImage. The release workflow builds both on Ubuntu 22.04 x86_64.

## Build prerequisites

On Debian or Ubuntu:

```bash
sudo apt update
sudo apt install -y \
  build-essential curl wget file pkg-config cmake unzip \
  libgtk-3-dev libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev librsvg2-dev libasound2-dev
```

Install Node.js 22.22.2 or newer and Rust 1.90 or newer. The Tauri build hooks automatically download the pinned standalone yt-dlp binary and pinned Deno runtime; both are verified against their published SHA-256 checksums. Both executables are bundled into the DEB/AppImage; users do not need Node.js, Deno, or yt-dlp installed. YouTube Music track downloads additionally need `ffmpeg` (with `ffprobe`) on `PATH` at runtime, for example `sudo apt install ffmpeg`; search and streaming work without it. Then, from the repository root:

```bash
npm ci
# Needed before running Cargo checks directly; the Tauri build hook also prepares these.
npm run prepare:sidecars
npm run tauri build -- --bundles deb,appimage
```

The generated files are normally placed in:

```text
src-tauri/target/release/bundle/deb/*.deb
src-tauri/target/release/bundle/appimage/*.AppImage
```

## Install a local DEB

```bash
sudo apt install ./src-tauri/target/release/bundle/deb/veyra_*.deb
```

To inspect the package metadata:

```bash
dpkg-deb -f ./src-tauri/target/release/bundle/deb/veyra_*.deb Package Version Architecture Depends
```

To uninstall:

```bash
sudo apt remove veyra
```

Use the package name reported by `dpkg-deb -f` if it differs from `veyra`.

## AppImage

Make the downloaded file executable and launch it:

```bash
chmod +x Veyra_*.AppImage
./Veyra_*.AppImage
```

AppImage still relies on compatible host system libraries. The DEB package is the preferred option on Debian and Ubuntu.

## Release automation

Pushing a version tag such as `v0.1.0` starts `.github/workflows/release.yml`. It runs checks, builds Linux packages and a Windows installer, then attaches the outputs and SHA-256 checksums to a GitHub Release.

The workflow currently targets x86_64. Tagged releases also publish the signed APT repository at <https://prince-sahani137.github.io/Veyra/>; see [apt-repository.md](apt-repository.md) for user install commands. Downloaded DEBs can still be installed directly with `sudo apt install ./veyra_*.deb`.
