# Veyra — LastWave UI port and brand refresh

This patch ports LastWave Native's supplied visual system into Veyra's existing React/TypeScript/Tauri architecture. LastWave's Kotlin/Jetpack Compose source cannot be compiled as Veyra's React components, so the corresponding layout and visual rules are reimplemented in the React screens while Veyra's playback services, routes, data models, Spotify import, and native Tauri bridges remain Veyra-owned.

## Port map

| LastWave source | Veyra implementation |
| --- | --- |
| `ui/shell/MainShell.kt` and `LiquidNavigationBar.kt` | `src/components/mobile/MobileChrome.tsx` — floating three-destination dock for Home, Stats, and Playlists |
| `ui/player/MiniPlayer.kt` | `src/components/mobile/MobileChrome.tsx` — floating pill player, artwork, transport actions, and progress line |
| `ui/feed/FeedScreen.kt` | `src/pages/home/index.tsx` — expressive feed header, horizontal shelves, recommendations, recent listening, and discovery sections |
| `ui/feed/cards/ShelfHeaderV2.kt` and `ShelfSquareCard.kt` | `src/components/home/HomeSection.tsx` and `HomeCards.tsx` — eyebrow/title hierarchy, shelf sizing, square artwork, and card typography |
| `ui/stats/ListeningStatsScreen.kt` | `src/pages/stats/index.tsx` — Veyra's available listening metrics presented with LastWave's surface hierarchy |
| `ui/settings/SettingsScreen.kt` | `src/pages/settings/index.tsx` — grouped settings surfaces and accent section labels |
| Queue/player surface patterns | `src/components/player/QueueList.tsx` and `MobileNowPlaying.tsx` |
| `ui/theme/Type.kt` and `Md3SchemeBuilder.kt` | `src/styles/base.css`, `tokens.css`, `type.css`, and `GoogleSansFlex.ttf` |

## Visual rules carried over

- Obsidian dark surfaces (`#0C0C0E`) and LastWave lime primary (`#C9FB00`).
- LastWave's light color scheme is also carried over.
- Google Sans Flex variable typeface, converted from the source TTF to WOFF2 with its weight, width, optical size, roundness, grade, and slant axes preserved.
- 4dp artwork corner radius and LastWave shelf/card proportions.
- Floating three-tab mobile navigation and a floating mini-player above it.
- Queue and Settings have direct entry points; they are not hidden in a More sheet.

## Veyra brand assets

The app remains named Veyra. The silver `VE` monogram on obsidian is applied to the Android launcher assets (adaptive, round, and legacy density variants), Tauri desktop icon set, favicon, and in-app wordmark/brand marks. LastWave's logo is not copied as Veyra's product logo.

## Licensing

The source-derived LastWave UI adaptation is accompanied by `LICENSE-GPL-3.0-LASTWAVE` and `THIRD_PARTY_NOTICES.md`. Google Sans Flex is included as a WOFF2 format-converted variable font under SIL Open Font License 1.1 with its separate notice and trademark statement. Review the applicable license obligations before distributing a combined Veyra derivative.

## Validation boundary

The current container's Node.js version is 22.16.0, below the Veyra package requirement of >=22.22.2. Full `npm run build`, Gradle APK generation, Rust compilation, and physical-device verification have therefore not been claimed. TypeScript/TSX syntax parsing, CSS parsing, Android icon XML parsing, launcher asset presence, JavaScript syntax of the Android patch script, and archive integrity were checked for this patch.
