# Veyra Music

The official command-line installer and launcher for the Veyra desktop music player.

Veyra is an open-source music player built with Rust, Tauri 2, and React. The CLI fetches the latest stable desktop release from the official GitHub repository, verifies its SHA-256 checksum, and runs the native installer.

## Requirements

- Node.js 18 or newer
- Linux x64: Debian, Ubuntu, Kali, or another compatible APT-based distribution
- Windows x64: Windows with support for the official NSIS installer

The CLI currently supports Linux and Windows desktop installations. Android uses a separate APK and is not installed by this CLI.

## Install the CLI

```bash
npm install --global veyra-music
```

Also available from GitHub Packages as `@prince-sahani137/veyra-music`:

```bash
npm install --global @prince-sahani137/veyra-music --registry=https://npm.pkg.github.com
```

## Install or update Veyra

```bash
veyra-music install
# or
veyra-music update
```

Both commands download the latest stable release. You can run them again whenever a new desktop release is published.

Starting with Veyra 0.2.0, the desktop app also supports signed in-app updates. The CLI remains useful for fresh installs, recovery, and scripted installs.

## Launch Veyra

```bash
veyra-music
```

On Linux, the command launches the installed `veyra` application. On Windows, it uses the Veyra Start Menu shortcut created by the installer.

## Commands

| Command | Description |
|---|---|
| `veyra-music install` | Download and install the latest stable desktop release |
| `veyra-music update` | Install the latest stable desktop release |
| `veyra-music` | Launch Veyra |
| `veyra-music version` | Show the latest GitHub release tag |
| `veyra-music help` | Show command help |

## Supported downloads

The CLI selects the installer for the current platform from the latest GitHub release:

- **Linux x64:** official `.deb` package, installed through APT
- **Windows x64:** official NSIS `_x64-setup.exe` installer

It does not install the Linux AppImage or Android APK.

## Security

Downloads are fetched over HTTPS from the official Veyra GitHub Releases page. Before launching the installer, the CLI verifies the downloaded file against the release's `SHA256SUMS.txt`. Installation stops if the checksum is missing or does not match.

On Linux, APT may request administrator privileges through `sudo`. On Windows, the official current-user NSIS installer is launched.

## Links

- **GitHub:** https://github.com/Prince-Sahani137/Veyra
- **Latest releases:** https://github.com/Prince-Sahani137/Veyra/releases
- **Issues:** https://github.com/Prince-Sahani137/Veyra/issues
- **npm:** https://www.npmjs.com/package/veyra-music

## License

Dual-licensed under MIT or Apache-2.0. See `LICENSE-MIT` and `LICENSE-APACHE`.
