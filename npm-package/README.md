# Veyra Music

The official command-line installer and launcher for the Veyra desktop music player.

## Requirements

- Node.js 18 or newer
- Linux x64: Debian, Ubuntu, Kali, or compatible APT-based distribution
- Windows x64: Windows NSIS installer

## Installation

Install the CLI:

```bash
npm install -g veyra-music
```

Install Veyra:

```bash
veyra-music install
```

Launch Veyra:

```bash
veyra-music
```

## Commands

| Command | Description |
|---|---|
| `veyra-music install` | Download and install Veyra |
| `veyra-music update` | Install the latest release |
| `veyra-music` | Launch Veyra |
| `veyra-music version` | Show the latest available release |
| `veyra-music help` | Show command help |

## How it works

The CLI downloads the latest official stable release from GitHub:

https://github.com/Prince-Sahani137/Veyra

Before installation, it verifies the downloaded installer against the release's SHA256SUMS.txt file.

### Linux

Downloads the official Debian package and installs it using APT. Administrator privileges are required.

The Debian package manages the application files and desktop launcher.

### Windows

Downloads and starts the official NSIS setup installer. The installer is configured for current-user installation.

Windows launching must be validated on a Windows machine before production support is claimed.

## Important

The npm package contains the installer and launcher, not the Veyra desktop application itself.

## Links

- GitHub: https://github.com/Prince-Sahani137/Veyra
- Releases: https://github.com/Prince-Sahani137/Veyra/releases
- Bug reports: https://github.com/Prince-Sahani137/Veyra/issues

## License

Dual-licensed under MIT or Apache-2.0. See LICENSE-MIT and LICENSE-APACHE.
