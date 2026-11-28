# Design System — "Liquid Glass, restrained"

The goal is not "everything is frosted". The goal is a dark, quiet canvas where **exactly one element earns the spotlight** — usually the artwork — and the chrome floats above it with a thin layer of light.

Three glass surfaces per view, maximum:
1. Sidebar (always, subtle)
2. Player bar (always, strongest)
3. One contextual surface (right panel *or* expanded player *or* a modal — never two at once)

Everything else is opaque. This is both an aesthetic rule and a performance budget (each `backdrop-filter` is a compositor cost in WebKitGTK).

---

## 1. Foundations

### 1.1 Colour

Base is a desaturated near-black, not `#000` (pure black kills the glass illusion and looks cheap on OLED-less panels).

```css
:root {
  /* canvas */
  --bg-base:        oklch(14% 0.012 265);   /* app background          */
  --bg-raised:      oklch(18% 0.014 265);   /* opaque cards            */
  --bg-sunken:      oklch(11% 0.010 265);   /* wells, inputs           */

  /* glass */
  --glass-1:        oklch(100% 0 0 / 0.045);  /* sidebar                */
  --glass-2:        oklch(100% 0 0 / 0.065);  /* player bar             */
  --glass-3:        oklch(100% 0 0 / 0.085);  /* modal / expanded       */
  --glass-border:   oklch(100% 0 0 / 0.09);
  --glass-highlight:oklch(100% 0 0 / 0.14);   /* 1px top inner light    */

  /* text */
  --text-primary:   oklch(96% 0.004 265);
  --text-secondary: oklch(72% 0.008 265);
  --text-tertiary:  oklch(55% 0.010 265);

  /* accent — overwritten at runtime from artwork */
  --accent:         oklch(72% 0.16 300);
  --accent-soft:    oklch(72% 0.16 300 / 0.16);
  --accent-contrast: oklch(15% 0.02 300);
}
```

Light theme mirrors the scale (`--bg-base: oklch(97% …)`), glass becomes `oklch(0% 0 0 / 0.03)`, borders darken. Only tokens change — no component has a hard-coded colour.

**Contrast guard:** after palette extraction, `--accent` is clamped so that `accent` on `bg-base` reaches ≥ 4.5:1 (text use) and `accent-contrast` on `accent` reaches ≥ 4.5:1 (button label). If the raw artwork colour fails, the generator lowers lightness in OKLCH until it passes, preserving hue. Never ship an unreadable accent.

### 1.2 Type

| Role | Font | Size / line | Weight | Tracking |
|---|---|---|---|---|
| Display (hero, now playing) | Instrument Serif | 56–72 / 1.05 | 400 | -0.02em |
| H1 page title | Inter Variable | 30 / 1.15 | 600 | -0.02em |
| H2 section | Inter | 20 / 1.3 | 600 | -0.01em |
| Body | Inter | 14 / 1.5 | 400 | 0 |
| Label / meta | Inter | 12 / 1.4 | 500 | 0.01em |
| Numeric (durations) | Inter `tabular-nums` | 12 / 1 | 500 | 0 |

Two families only. Both OFL, bundled as `woff2` (no network fetch, no FOUT). Serif is used *only* for display moments — using it for body text is the fastest way to look like a template.

### 1.3 Spacing, radius, elevation

```css
--space-1: 4px;  --space-2: 8px;  --space-3: 12px; --space-4: 16px;
--space-5: 24px; --space-6: 32px; --space-7: 48px; --space-8: 64px;

--radius-sm: 8px;  --radius-md: 12px; --radius-lg: 18px;
--radius-xl: 24px; --radius-2xl: 32px; --radius-full: 999px;

--shadow-1: 0 1px 2px oklch(0% 0 0 / .28);
--shadow-2: 0 8px 24px -8px oklch(0% 0 0 / .55);
--shadow-3: 0 24px 64px -16px oklch(0% 0 0 / .65);
```

Artwork gets `--shadow-3` plus a 1px inset highlight on the top edge — that single detail is what separates "premium" from "flat card".

### 1.4 Motion

```css
--dur-fast: 120ms;  --dur-base: 200ms;  --dur-slow: 320ms;
--ease-out: cubic-bezier(.22,.61,.36,1);
--ease-spring: cubic-bezier(.34,1.56,.64,1);
```

| Interaction | Motion |
|---|---|
| Hover on card | `scale(1.02)` + shadow-2 → shadow-3, 200 ms |
| Press | `scale(0.98)`, 120 ms |
| Page change | 180 ms cross-fade + 8 px rise; no slide-in from off-screen |
| Track change (now playing) | artwork cross-fade 320 ms + accent hue transition 600 ms |
| Expanded player open | shared-element artwork transition (`layoutId`), 320 ms |
| Progress bar | width only, no layout thrash |
| Reduced motion | all of the above collapse to opacity-only, 120 ms |

Rules: never animate `backdrop-filter` or `filter` (janky), never animate more than two properties per element, no infinite decorative loops.

---

## 2. Component inventory

### Layout
- `AppShell` — CSS grid: `sidebar | main | right-panel`, bottom bar spans full width. Both side panels independently collapsible with animated width (`grid-template-columns` transition, 200 ms), persisted per user.
- `TitleBar` — 32 px drag region, window controls on the right, no OS chrome (`decorations: false` in Tauri).
- `Sidebar` — 248 px expanded / 72 px collapsed (icons + tooltips). Logo, primary nav, library shortcuts, playlists, "Add folder" affordance.
- `RightPanel` — 340 px, tabs: Queue / Lyrics / Info.

### Player
- `PlayerBar` — 88 px. Artwork 56 px, title/artist stacked, like, transport, progress (thin, 3 px, expands to 5 px on hover with a draggable handle), volume, queue toggle, expand chevron.
- `NowPlaying` — full-screen takeover. Artwork 42 vh (clamped 280–520 px), dynamic background = blurred, scaled, saturated artwork at 22 % opacity + a radial vignette. Title in serif, artist in Inter. Transport under the artwork. Right rail: queue/lyrics.
- `ProgressBar` — keyboard accessible (`role="slider"`, arrow keys ±5 s, Home/End), buffered range shown as a dimmer track, drag previews time in a floating label.
- `VolumeControl` — icon morphs mute → low → high; scroll wheel adjusts by 5 %.
- `QueueList` — drag to reorder, current row highlighted with accent, "playing next" section separated.

### Cards & rows
- `AlbumCard` — square art, title, artist, hover play button (glass circle, bottom-right), context menu on right-click.
- `TrackRow` — 52 px, index/equaliser, title, artist, album (hidden < 1100 px), duration, like. Hover reveals actions; no permanent action clutter.
- `HeroCard` — 2:1 gradient + art, used once per page maximum.
- `EmptyState` — illustration (SVG, monochrome + accent), one sentence, one action. Never a wall of text.

### Common
`GlassPanel`, `Button` (primary/ghost/danger), `IconButton`, `SegmentedControl`, `Skeleton` (shimmer 1.4 s), `Toast` (bottom-centre, above player bar), `ContextMenu`, `Modal` (glass-3, 24 px radius), `Tooltip` (400 ms delay).

---

## 3. Dynamic colour pipeline

1. Artwork cached at 300 px → Rust downsamples to 64×64.
2. k-means (k=5) in OKLab, filter out near-greys and near-white.
3. Pick `accent` = highest-chroma cluster; `accent2` = most distant hue for gradients.
4. Compute `bg` tint = accent at 8 % lightness in OKLCH, used behind the now-playing artwork.
5. Contrast-clamp, store in `artwork_cache`.
6. Frontend sets `--accent` etc. on `:root` with a 600 ms transition.

Fallback when no artwork: keep the previous accent (no jarring reset) or the default violet.

---

## 4. Accessibility

- Minimum contrast 4.5:1 for text, 3:1 for UI boundaries; verified in CI with a token-level contrast test.
- Every icon-only control has `aria-label`; transport buttons announce state (`aria-pressed` for shuffle/repeat/like).
- Focus ring: 2 px `--accent` at 60 % + 2 px offset, visible on keyboard focus only (`:focus-visible`).
- Full keyboard map: `Space` play/pause, `←/→` ±5 s, `Shift+←/→` prev/next, `↑/↓` volume, `M` mute, `S` shuffle, `R` repeat, `Q` queue, `L` like, `Cmd/Ctrl+K` search, `Esc` close overlays.
- `prefers-reduced-motion` and `prefers-reduced-transparency` are both honoured: the latter swaps glass for opaque `--bg-raised`.
- Screen-reader announcements for track changes via a polite live region (not for position ticks).

---

## 5. What we will not do

- No glass on scrolling content, no glass-on-glass stacking.
- No more than two accent hues in one view.
- No gradients used as decoration — only as light behind artwork.
- No card inside a card inside a card.
- No icon without a text label in the primary navigation.
- No pure `#000` or pure `#fff`.
- No blur radius above 24 px.
- No animated backgrounds behind text.
