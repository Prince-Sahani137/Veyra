# Veyra release process

## Before a release

1. Merge and test the intended source changes.
2. Confirm the working tree is clean.
3. Keep these versions identical:
   - `package.json` → `version`
   - `src-tauri/tauri.conf.json` → `version`
   - `src-tauri/Cargo.toml` → `version`
   - `app.config.json` → `version`
   - `README.md` → version badge and latest release notes
4. Update the changelog/release notes and the release section in `README.md`.
5. Run the local checks in the [README's Checks section](../README.md#checks).
6. Test the Linux DEB on a clean supported Debian/Ubuntu machine, the Windows
   installer on a Windows machine, and the macOS DMG on a Mac before calling
   the release stable.

## Create a release

Create and push a tag matching the application version:

```bash
git tag v0.2.0
git push origin v0.2.0
```

The `Build and publish release` workflow:

- Runs frontend checks and Rust checks for Linux, Windows, and both macOS targets.
- Builds Linux x86_64 DEB and AppImage packages on Ubuntu 22.04, with pinned,
  checksum-verified yt-dlp and Deno sidecars bundled.
- Builds the Windows x86_64 NSIS installer on a Windows runner with the same
  sidecars.
- Builds unsigned macOS DMG and ZIP packages for Apple Silicon (`macos-15`) and
  Intel (`macos-15-intel`), verifying the bundled sidecars inside each `.app`.
- Signs desktop updater bundles with `TAURI_SIGNING_PRIVATE_KEY`, generates
  `latest.json`, uploads the artifacts, publishes a GitHub Release with
  generated notes, and attaches one combined `SHA256SUMS.txt`.
- Runs the signed APT repository deployment job on tag runs when the
  `APT_SIGNING_KEY` and `APT_SIGNING_PASSPHRASE` secrets are configured.

The workflow rejects mismatched `package.json`, `tauri.conf.json`, and
`Cargo.toml` versions. Do not create a tag until all version fields match it.

## In-app updates

Desktop builds check
`https://github.com/Prince-Sahani137/Veyra/releases/latest/download/latest.json`
on launch and every six hours. When the manifest advertises a newer version,
Veyra shows a persistent update card and updates, installs, and relaunches from
one click. Android and browser previews do not expose the updater.

Signing setup:

- The updater public key lives in `src-tauri/tauri.conf.json` under
  `plugins.updater.pubkey`.
- The matching private key must be stored in the repository's
  `TAURI_SIGNING_PRIVATE_KEY` GitHub Actions secret. A local backup is at
  `~/.tauri/veyra.key` (never commit it). The key has no password; add
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if you replace it with an encrypted key.
- `src-tauri/tauri.updater.conf.json` enables `bundle.createUpdaterArtifacts`
  only for the release workflow, so preview and local builds still work without
  a signing key.
- If the key is lost or rotated, publish a release with the new public key and
  ask users on the old key to install that release manually once.

The release workflow attaches signatures (`*.sig`) and `latest.json` alongside
the installers. With `createUpdaterArtifacts` enabled, Tauri signs the Linux
AppImage, Windows NSIS installer, and macOS `.app.tar.gz` archives; the publish
job maps them to `linux-x86_64`, `windows-x86_64`, `darwin-aarch64`, and
`darwin-x86_64` in `latest.json`. Updating from Linux DEB packages is not
supported by the in-app updater; those installs use the APT repository or a
manual DEB upgrade.

To stage notes ahead of time, draft the GitHub Release without publishing it;
publishing the release (or pushing its tag) is what triggers the build and
publish workflow.

## Custom in-app notifications

Send a broadcast without making a release from **Actions → Send in-app
notification → Run workflow**. The workflow updates `notifications.json` on the
dedicated `notifications` branch, which every desktop, Android, and browser dev
build reads on launch and every 30 minutes:

`https://raw.githubusercontent.com/Prince-Sahani137/Veyra/notifications/notifications.json`

Inputs:

- `title` and `message` (required; line breaks in the message are preserved).
- `level`: `info`, `warning`, or `critical`.
- `id`: optional stable ID. Reuse an ID to replace an existing notification;
  leave it blank to generate a timestamped ID.
- `link`: optional `http://` or `https://` URL shown as an "Open link" button.
- `expires`: optional ISO 8601 timestamp after which the app ignores it.
- `remove`: set to true with an `id` to delete a notification.

The manifest format is a JSON object with a `notifications` array; entries
without an ID, title, message, or with an invalid/expired timestamp are ignored.
Users dismiss notifications individually, and dismissed IDs are stored locally so
a broadcast is not shown again. New broadcasts are also mirrored to the native
system notification center once per broadcast version (desktop and Android).
Malformed or unreachable manifests fail silently and never block the app.
Existing installs only receive custom broadcasts after they install a build
that includes this notifier (0.2.0+; native system notifications require 0.2.1+).

## Release assets

Expected assets include:

- `veyra_*.deb` — Debian/Ubuntu package.
- `Veyra_*.AppImage` — portable Linux package.
- `Veyra_*_x64-setup.exe` (exact name is generated by Tauri) — Windows installer.
- `Veyra-macOS-Apple-Silicon.dmg`, `Veyra-macOS-Apple-Silicon.zip`, and
  `Veyra-macOS-Apple-Silicon.app.tar.gz` — Apple Silicon packages and updater bundle.
- `Veyra-macOS-Intel.dmg`, `Veyra-macOS-Intel.zip`, and
  `Veyra-macOS-Intel.app.tar.gz` — Intel packages and updater bundle.
- `*.sig` — updater signatures for the AppImage, NSIS installer, and both macOS
  updater bundles.
- `latest.json` — Tauri updater manifest served through the latest GitHub release.
- `SHA256SUMS.txt` — checksums for all desktop release files.

Exact Linux and Windows filenames are generated by Tauri and may change with its
bundler version.

## Distribution status and limitations

- The release workflow targets x86_64 Linux, Windows, macOS Apple Silicon
  (`aarch64-apple-darwin`), and macOS Intel (`x86_64-apple-darwin`). The sidecar
  downloader also supports Linux ARM64 and macOS targets for local builds.
- macOS packages require macOS 14.2 or later.
- Linux packages are built on Ubuntu 22.04; validate the generated DEB on each
  distribution release you intend to support.
- The Windows installer is not code-signed.
- The macOS app is unsigned and not notarized; users approve first launch via
  System Settings → Privacy & Security → Open Anyway. See
  [macos-installation.md](macos-installation.md).
- Linux users can install and update through the live signed APT repository at
  <https://prince-sahani137.github.io/Veyra/>; see
  [apt-repository.md](apt-repository.md). Manual DEB installs still work with
  `sudo apt install ./veyra_*.deb`.
- The Android ARM64 debug APK is produced separately by the Android workflow and
  is not part of the desktop release workflow.
