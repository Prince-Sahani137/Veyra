# Third-party notices

## LastWave Native UI source

This Veyra UI port is adapted from the user-provided LastWave Native project. The adapted layout and component patterns are based on its native Material 3 feed, expressive header, shelf cards, mini-player and liquid floating navigation.

- Project: LastWave Native
- Upstream: https://github.com/Clash-Projects/LastWave-native
- License: GNU General Public License v3.0 (GPL-3.0)
- License text: `LICENSE-GPL-3.0-LASTWAVE`

The React/TypeScript components in this port are adapted implementations of LastWave's Kotlin/Jetpack Compose UI patterns; the Kotlin files are not compiled by Veyra. LastWave's original license and attribution are preserved here.

Veyra's pre-existing source remains subject to the license files supplied with Veyra (`LICENSE-MIT` and `LICENSE-APACHE`). Because this port derives UI implementation from GPL-3.0 software, anyone distributing a combined derivative must comply with GPL-3.0 obligations for the covered derivative portions and the combined work as applicable.

## Google Sans Flex font

The LastWave-derived UI uses the Google Sans Flex variable font, format-converted from the supplied original TTF to WOFF2 with its variable axes preserved, bundled at `src/assets/fonts/GoogleSansFlex.woff2`. It is licensed under SIL Open Font License 1.1; see `OFL-GOOGLE-SANS-FLEX.txt`. Google Sans Flex is a trademark of Google LLC; see `TRADEMARKS-GOOGLE-SANS-FLEX.txt`. The font name is used solely to identify the source typeface and does not indicate affiliation or sponsorship.
