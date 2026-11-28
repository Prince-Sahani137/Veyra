# Milestone 1 — Foundation

**Status:** complete. Gate met on 2026-11-28.

**Goal:** a window that opens, a shell that navigates, a design system that is real, and one typed IPC round-trip that proves the Rust/webview boundary. No playback, and no interface that pretends there is any.

---

## 1. What shipped

### Rust core (`src-tauri/`)

| Area | Files | Notes |
|---|---|---|
| Identity | `build.rs`, `config/identity.rs` | `app.config.json` is the single source of truth; `build.rs` generates `app_identity.rs` and fails the build if `tauri.conf.json` drifts |
| Paths | `config/paths.rs` | XDG dirs, created on startup, `AppPathsInfo` DTO for the UI |
| Models | `models/app.rs`, `models/player.rs` | camelCase DTOs; `PlayerSnapshot` is the contract the audio engine will fill in M4 |
| State | `state.rs` | `AppState` + `PlayerHandle` behind `RwLock`; commands read through one accessor so M4 swaps the interior without touching call sites |
| Errors | `util/error.rs` | `AppError` → `{ code, message, retryable, detail }` envelope; `Io` is retryable, everything else is not |
| Commands | `commands/mod.rs` | `app_info`, `app_paths`, `ping`, `player_get_state` |
| Events | `events/mod.rs` | `player:state` / `player:position` emitters, unused until M4 |
| Platform | `platform/{mod,linux,windows,android}.rs` | capability flags per OS; Linux integrations stay isolated here |

### Frontend (`src/`)

| Area | Files | Notes |
|---|---|---|
| Tokens | `styles/tokens.css` | OKLCH canvas/ink/glass/accent, radii, motion; light theme already mapped for M7 |
| Surfaces | `styles/base.css` | three glass levels, aurora, grain, reduced-motion and reduced-transparency paths |
| Shell | `components/layout/*` | frameless title bar with native controls, collapsible sidebar, route transitions |
| Player bar | `components/player/PlayerBar.tsx` | honest idle state: "Nothing playing", every transport control disabled with a reason |
| IPC | `services/ipc.ts` | one `CommandMap`, one `call()`, `IpcError` normalisation |
| State | `stores/*`, `hooks/*` | Zustand for UI and player snapshot; one subscription mounted by the shell |
| Pages | `pages/*` | Home, Discover, Search, Library, Liked, Playlists, Albums, Artists, Recent, Settings, album/artist/playlist detail, 404 |

Every placeholder names the milestone that will fill it. Nothing is a dead button: the Settings page's "Test IPC bridge" calls the real `ping` command and reports latency, and it is disabled with an explanation in the browser preview.

---

## 2. Verification

```
Frontend
  npx tsc --noEmit                    clean
  npx vitest run                      3 files, 16 tests passed
  npm run build                       tsc + vite, 488 kB JS (155 kB gzip)

Rust
  cargo test                          11 passed
  cargo clippy --all-targets -D warnings   clean
```

Manual pass in a 1440×900 and 1024×680 viewport: every route renders, sidebar collapses below 1100 px, keyboard focus reaches every link, no console errors, no horizontal overflow.

### Caveat on the Rust check

The `libwebkit2gtk-4.1-dev` and `libsoup-3.0-dev` packages are absent on the build machine, so `pkg-config` cannot resolve them. Compilation and tests were verified using locally generated `.pc` stubs pointing at the installed runtime libraries (`~/.local/share/veyra-dev/`). That directory is outside the repository, is not part of the build, and is **not** a supported configuration. It proves the crate compiles and the tests link; it does not replace the dev headers. Install the packages from [`linux-build.md`](linux-build.md) before `npm run tauri build`.

---

## 3. Decisions made during the milestone

1. **npm, not pnpm.** pnpm is not installed on the target machine; the earlier `11.19.1` reading was npm's own version. All scripts, docs and CI use npm. `package-lock.json` is committed.
2. **TypeScript 5.9.3, ESLint deferred.** ESLint 10 and typescript-eslint 8 are not compatible yet. Strict `tsc` plus review covers M1; ESLint is revisited when the toolchain settles.
3. **Bundle targets `deb` + `appimage`.** `rpmbuild` is absent; RPM is deferred to M8 and the target list is one line in `tauri.conf.json`.
4. **Sidebar auto-collapse below 1100 px.** At the 1024 px minimum width, labels cost more than they give and the nav produced a raw scrollbar. Below the breakpoint the sidebar collapses and the manual toggle is hidden, so the control never appears to do nothing.
5. **Player bar is mounted once.** It lives in `AppShell`, outside the route transition, so navigation cannot remount it or, later, interrupt playback.
6. **No fake tracks.** `PlayerSnapshot` starts at `status: "idle"`, `track: null`. The transport is disabled with a tooltip naming Milestone 4 rather than rendering invented metadata.
7. **External provider plugins are specified now, built in M7.** The sidecar protocol and manifest shape are fixed in [`providers.md`](providers.md) §6.1 so built-in providers can be refactored onto the same trait without churn.

---

## 4. Deliberately absent

- Audio output, decoding, queue, position updates (M4).
- Database, scanning, tags, artwork cache (M3).
- Search input and provider results (M2 builds the screens against typed mocks; M3/M6 connect real providers).
- Theme switching, accent extraction from artwork, settings persistence (M7).
- Discord IPC (M5).
- System tray, MPRIS, media keys (M7).
- Packaging and signing (M8).

---

## 5. Next milestone entry criteria

M2 (frontend design) starts when:

- `npm test` and `npm run build` are green on a clean clone.
- `cargo test` and `cargo clippy --all-targets -- -D warnings` are green with the real dev packages installed.
- The design tokens are agreed as the visual baseline (they are already applied throughout the shell).
