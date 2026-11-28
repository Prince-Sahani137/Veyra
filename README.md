# Veyra

A premium, native-feeling music player for Linux. Tauri 2 + React + Rust, with a real audio engine, a provider-agnostic music layer, and Discord Rich Presence.

**Status: Milestone 1 complete.** The shell runs, every route renders, and the typed IPC bridge round-trips. Playback is not implemented yet and the player bar says so.

## Quick start

```bash
npm install
npm run tauri dev      # desktop app
npm run dev            # browser preview at http://localhost:1420
```

Rust compilation needs the development packages listed in [`docs/linux-build.md`](docs/linux-build.md). A frontend-only run needs none of them.

```bash
npm test               # Vitest
npm run build          # tsc --noEmit + vite build
cd src-tauri && cargo test && cargo clippy --all-targets -- -D warnings
```

## Documents

| Document | Contents |
|---|---|
| [`docs/architecture.md`](docs/architecture.md) | Stack, process model, IPC contract, audio engine, database schema, security, risks |
| [`docs/design-system.md`](docs/design-system.md) | Tokens, glass rules, typography, motion, accessibility |
| [`docs/screens.md`](docs/screens.md) | Screen-by-screen specification |
| [`docs/providers.md`](docs/providers.md) | Provider capabilities, legal posture, adding a provider |
| [`docs/discord.md`](docs/discord.md) | Discord IPC protocol, state machine, presence mapping |
| [`docs/linux-build.md`](docs/linux-build.md) | Dependencies, packaging, Flatpak, CI, test matrix |
| [`docs/roadmap.md`](docs/roadmap.md) | Milestones, estimates, test strategy |
| [`docs/milestone-1.md`](docs/milestone-1.md) | What shipped in the foundation milestone, and what is deliberately absent |

## Principles

1. Playback lives in Rust. The UI is a projection of `PlayerState`.
2. A provider can only stream audio if it is licensed to. Everything else is labelled honestly.
3. Glass is used on three surfaces per view, never on scrolling content.
4. No button ships that does nothing.
5. Every feature has an error path, and every error has a human sentence.

## Licence

Undecided. MIT/Apache-2.0 dual is the default for a Rust/Tauri project; GPL-3.0 becomes the safer choice if a GStreamer backend is ever linked. Decide before the first public release.
