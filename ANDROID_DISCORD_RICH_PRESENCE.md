# Android Discord Rich Presence

Veyra uses Discord Social SDK 1.11's Android Rich Presence RPC support. It does
not request OAuth authorization or Discord account credentials: the Discord
Android app must already be installed and signed in.

## Install the local SDK dependency

The SDK's release AAR is proprietary and must not be committed to this public
repository. Put it in the local Android plugin module using the helper script:

```bash
bash scripts/install-discord-android-sdk.sh ~/Downloads/DiscordSocialSdk-1.11.24259.zip
```

The script extracts only `discord_social_sdk/lib/release/discord_partner_sdk.aar`
to:

```
src-tauri/plugins/veyra-android/android/libs/discord_partner_sdk.aar
```

That exact file is Git-ignored. The debug AAR, Apple frameworks and standalone
SDK files are not needed for Veyra's arm64 Android build.

## Build

Install Android SDK CMake 3.22.1 if it is not already present, then build the
APK as usual:

```bash
sdkmanager "cmake;3.22.1"
npm run tauri android build -- --debug --apk --target aarch64 --ci
```

The Gradle module detects the local AAR. When it is present, it enables Prefab,
builds the small JNI bridge with the Android NDK and links
`discord_partner_sdk::discord_partner_sdk`. When it is absent, the normal APK
build remains available and Settings reports Android Discord Rich Presence as
unavailable.

## Runtime behavior

- The user enables **Discord Rich Presence** in Settings → Integrations.
- Track title, artist, playback state and elapsed/remaining timestamps are
  sent from Veyra's authoritative Android playback state.
- Paused tracks remain visible without a running timestamp; idle playback clears
  the presence.
- The native SDK callback pump runs on Android's main looper.
- No voice/call features are used; the merged manifest removes the SDK's
  microphone, Bluetooth and audio-communications permissions.
- A build made by public GitHub Actions without the private AAR does not contain
  Android Rich Presence. Install the AAR locally before building a distributable
  APK that includes this feature.
