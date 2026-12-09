#!/usr/bin/env bash
set -euo pipefail

SDK_ZIP="${1:-$HOME/Downloads/DiscordSocialSdk-1.11.24259.zip}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$ROOT/src-tauri/plugins/veyra-android/android/libs/discord_partner_sdk.aar"

if [[ ! -f "$SDK_ZIP" ]]; then
  echo "Discord Social SDK ZIP not found: $SDK_ZIP" >&2
  echo "Usage: bash scripts/install-discord-android-sdk.sh /path/to/DiscordSocialSdk-1.11.24259.zip" >&2
  exit 1
fi

ENTRY="$(unzip -Z1 "$SDK_ZIP" | grep -E '(^|/)discord_social_sdk/lib/release/discord_partner_sdk\.aar$' | head -n 1 || true)"
if [[ -z "$ENTRY" ]]; then
  echo "Could not find the release discord_partner_sdk.aar in $SDK_ZIP" >&2
  exit 1
fi

mkdir -p "$(dirname "$DEST")"
TEMP_FILE="$DEST.tmp"
trap 'rm -f "$TEMP_FILE"' EXIT
unzip -p "$SDK_ZIP" "$ENTRY" > "$TEMP_FILE"
unzip -tq "$TEMP_FILE" >/dev/null
mv "$TEMP_FILE" "$DEST"
trap - EXIT

echo "Installed local Discord Social SDK AAR:"
ls -lh "$DEST"
sha256sum "$DEST"
echo
echo "This AAR is Git-ignored. Do not force-add or commit it."
