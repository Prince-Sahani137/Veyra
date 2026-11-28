# Linux Build, Packaging and Distribution

## 1. Build dependencies

### Debian / Ubuntu (also Kali, Pop!_OS, Mint)

```bash
sudo apt update
sudo apt install -y build-essential curl wget file pkg-config \
  libssl-dev libgtk-3-dev libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev librsvg2-dev \
  libasound2-dev libdbus-1-dev libsecret-1-dev libxdo-dev \
  patchelf rpm
```

Runtime (what the `.deb` declares): `libwebkit2gtk-4.1-0`, `libgtk-3-0`, `libayatana-appindicator3-1`, `libasound2`.

### Fedora

```bash
sudo dnf install -y @development-tools gcc-c++ openssl-devel gtk3-devel \
  webkit2gtk4.1-devel libappindicator-gtk3-devel librsvg2-devel \
  alsa-lib-devel dbus-devel libsecret-devel libxdo-devel patchelf rpm-build
```

### Arch

```bash
sudo pacman -S --needed base-devel openssl gtk3 webkit2gtk-4.1 \
  libappindicator-gtk3 librsvg alsa-lib dbus libsecret xdotool patchelf rpm
```

> Tauri 2 needs the **development** packages, not just the runtime. On this machine `libwebkit2gtk-4.1-0` (runtime) was installed while `libwebkit2gtk-4.1-dev` was not, so `pkg-config webkit2gtk-4.1` failed and nothing compiled. `libwebkit2gtk-4.1-dev` pulls in `libsoup-3.0-dev`, which Tauri also requires.

## 2. Local build

```bash
npm install
npm run tauri dev                 # development
npm run tauri build --bundles deb,appimage
```

Artefacts land in `src-tauri/target/release/bundle/{deb,appimage}/`.

Milestone 1 ships `deb` and `appimage` only. RPM is deferred to Milestone 8 because `rpmbuild` is not installed; the `rpm` target and its dependency list stay documented here so enabling it later is a one-line change in `tauri.conf.json`.

> `npm run tauri` works because `@tauri-apps/cli` is a local dev dependency. `npx tauri` is equivalent.

## 3. Bundle configuration

`tauri.conf.json` essentials:

```jsonc
{
  "productName": "Veyra",
  "identifier": "io.github.prince-sahani.veyra",   // must be final before Flatpak
  "version": "0.1.0",
  "bundle": {
    "category": "AudioVideo",
    "shortDescription": "A premium music player for Linux",
    "icon": ["icons/32x32.png", "icons/128x128.png", "icons/icon.png"],
    "linux": {
      "deb": { "depends": ["libwebkit2gtk-4.1-0", "libgtk-3-0"] },
      "rpm": { "depends": ["webkit2gtk4.1", "gtk3"] }
    },
    "fileAssociations": [
      { "ext": ["mp3","flac","wav","ogg","opus","m4a","aac"],
        "mimeType": "audio/*", "role": "Viewer" }
    ]
  }
}
```

Desktop entry must include `StartupWMClass` matching the window class, or GNOME/KDE will show a generic icon in the dock.

## 4. AppImage

- Build inside an **Ubuntu 22.04** container: the AppImage inherits the build host's glibc floor, and building on 24.04/rolling makes it unusable on older distros.
- Tauri bundles GTK/WebKit through linuxdeploy's GTK plugin; verify on a clean VM that the app starts without `libwebkit2gtk` installed on the host.
- Known failure mode: WebKit's subprocess helper (`WebKitWebProcess`) not found after bundling → fix by setting `WEBKIT_EXEC_PATH` in the launcher or using the `webkit2gtk` linuxdeploy plugin properly.
- AppImage cannot use the system tray on some desktops without `libayatana-appindicator` on the host; document it.

## 5. Flatpak

Flatpak is the format most likely to break silently, because the sandbox hides exactly what we need: the Discord socket, the Secret Service, MPRIS, and the user's music.

```yaml
app-id: io.github.prince-sahani.veyra
runtime: org.gnome.Platform
runtime-version: "48"
sdk: org.gnome.Sdk
command: veyra

finish-args:
  - --share=network
  - --socket=wayland
  - --socket=fallback-x11
  - --socket=pulseaudio
  - --device=dri
  - --filesystem=xdg-music:ro
  - --filesystem=~/.local/share/pm:create        # library DB + artwork cache
  - --filesystem=xdg-run/discord-ipc-0           # Discord Rich Presence
  - --talk-name=org.freedesktop.secrets          # keyring
  - --own-name=org.mpris.MediaPlayer2.veyra
  - --talk-name=org.freedesktop.Notifications
```

Notes:
- Folder selection outside `xdg-music` must go through the **FileChooser portal** (`tauri-plugin-dialog` does this correctly under Flatpak); a raw path will not be readable.
- Discord IPC only works if the socket is exposed at `xdg-run/discord-ipc-0`; if the user runs Discord as a Flatpak, the path is different and the feature must degrade gracefully with an explanation.
- Autostart inside Flatpak requires the Background portal.

## 6. Release workflow (GitHub Actions)

```
release.yml
├── job build-linux (matrix: ubuntu-22.04 container)
│   ├── npm ci
│   ├── npm run tauri build --bundles deb,appimage
│   └── upload artifacts
├── job build-rpm (fedora:latest container)
│   └── npm run tauri build --bundles rpm
├── job build-flatpak (flatpak-builder action)
└── job release (on tag v*)
    ├── generate SHA256SUMS
    ├── attach .deb/.rpm/.AppImage/.flatpak
    └── draft release notes from CHANGELOG
```

CI caches `~/.cargo`, `target/`, and the npm cache. Rust builds of Tauri take 6–10 minutes cold; the cache matters.

## 7. Test matrix (manual, per release)

| Distro / DE | Install | Launch | Playback | MPRIS | Tray | Discord | Tray icon |
|---|---|---|---|---|---|---|---|
| Ubuntu 24.04 · GNOME 46 | deb | | | | | | |
| Debian 13 · GNOME | deb | | | | | | |
| Fedora 42 · KDE Plasma 6 | rpm | | | | | | |
| Arch · Hyprland | AppImage | | | | | | |
| Ubuntu 22.04 · GNOME (Flatpak) | flatpak | | | | | | |

"No package is claimed to work until it has been installed and launched on that row."

## 8. Uninstall cleanliness

- deb/rpm: files only under `/usr/bin`, `/usr/lib`, `/usr/share/{applications,icons,metainfo}`.
- User data lives in `~/.local/share/pm` (DB, artwork) and `~/.config/pm` (settings) and is **not** removed by the package manager; Settings → About offers "Remove all local data".
- AppImage: single file + user data dirs.
- Flatpak: `flatpak uninstall --delete-data`.
