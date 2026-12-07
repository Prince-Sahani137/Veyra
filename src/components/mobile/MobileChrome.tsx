/*
 * GPL-3.0 derived UI port: LastWave Native's MainShell/LiquidNavigationBar
 * and MiniPlayer visual rules. See LICENSE-GPL-3.0-LASTWAVE.
 * The React state/actions below remain Veyra implementations.
 */
import { motion } from "framer-motion";
import {
  BarChart3,
  Home,
  ListMusic,
  Pause,
  Play,
  SkipForward,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { NavLink } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";
import { cn } from "@/utils/cn";

const TABS: Array<{
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}> = [
  { to: "/", label: "Home", icon: Home, end: true },
  { to: "/stats", label: "Stats", icon: BarChart3 },
  { to: "/playlists", label: "Playlists", icon: ListMusic },
];

/** LastWave layout: floating mini-player above a centered 3-item dock. */
export function MobileChrome() {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center gap-2 px-4 pb-[max(env(safe-area-inset-bottom,0px),0.75rem)] md:hidden">
      <div className="w-full max-w-[520px]">
        <MiniPlayer />
      </div>
      <MobileNav />
    </div>
  );
}

function MiniPlayer() {
  const track = usePlayerStore((state) => state.snapshot.track);
  const status = usePlayerStore((state) => state.snapshot.status);
  const playing = status === "playing" || status === "buffering";
  const positionMs = usePlayerStore((state) => state.snapshot.positionMs);
  const durationMs = usePlayerStore((state) => state.snapshot.durationMs);
  const pending = usePlayerStore((state) => state.pending);
  const toggle = usePlayerStore((state) => state.toggle);
  const next = usePlayerStore((state) => state.next);
  const setNowPlayingOpen = useUiStore((state) => state.setNowPlayingOpen);
  if (!track) return null;
  const percent = durationMs > 0 ? Math.min(100, Math.max(0, (positionMs / durationMs) * 100)) : 0;

  return (
    <motion.section
      layout
      className="relative overflow-hidden rounded-full bg-[var(--accent-container)] text-[var(--on-accent-container)] shadow-[var(--elev-3)]"
      aria-label="Mini player"
    >
      <div className="flex h-[72px] items-center gap-2 px-2.5">
        <button
          type="button"
          aria-label="Open Now Playing"
          onClick={() => setNowPlayingOpen(true)}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-[16px] text-left outline-none active:opacity-80"
        >
          <Artwork src={track.artworkUrl} alt="" className="h-[54px] w-[54px] shrink-0 rounded-[4px]" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-bold leading-5 tracking-[-0.2px] text-[var(--on-accent-container)]">{track.title}</span>
            <span className="mt-px block truncate text-[13px] font-medium text-[color-mix(in_srgb,var(--on-accent-container)_82%,transparent)]">
              {status === "buffering" ? "Buffering audio…" : track.artist}
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-label={playing ? "Pause" : "Play"}
          disabled={pending}
          onClick={() => void toggle()}
          className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-full bg-[var(--accent)] text-[var(--on-accent)] transition-transform active:scale-95 disabled:opacity-50"
        >
          {playing ? <Pause size={20} fill="currentColor" aria-hidden /> : <Play size={20} fill="currentColor" className="translate-x-px" aria-hidden />}
        </button>
        <button
          type="button"
          aria-label="Next track"
          disabled={pending}
          onClick={() => void next()}
          className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-full bg-[var(--secondary-container)] text-[var(--on-secondary-container)] transition-transform active:scale-95 disabled:opacity-40"
        >
          <SkipForward size={21} strokeWidth={2} aria-hidden />
        </button>
      </div>
      <div className="absolute inset-x-4 bottom-0 h-[3px] overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--on-accent-container)_18%,transparent)]" aria-hidden>
        <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200" style={{ width: `${percent}%` }} />
      </div>
    </motion.section>
  );
}

function MobileNav() {
  return (
    <nav
      aria-label="Primary navigation"
      className="pointer-events-auto flex h-[64px] w-full max-w-[360px] items-center justify-center gap-[6px] rounded-[32px] bg-[color-mix(in_srgb,var(--surface-container-high)_94%,transparent)] px-2 py-[6px] shadow-[var(--elev-3)] backdrop-blur-2xl"
    >
      {TABS.map(({ to, label, icon: Icon, end }) => (
        <NavLink key={to} to={to} end={end} className="flex h-full min-w-0 flex-1 outline-none">
          {({ isActive }) => (
            <motion.span
              layout
              transition={{ type: "spring", stiffness: 520, damping: 38 }}
              className={cn(
                "relative flex h-12 w-full items-center justify-center gap-2 overflow-hidden rounded-full whitespace-nowrap",
                isActive ? "bg-[var(--accent-container)] px-[18px] text-[var(--on-accent-container)]" : "px-3 text-ink-2",
              )}
              aria-current={isActive ? "page" : undefined}
              data-active={isActive}
            >
              <Icon size={24} strokeWidth={isActive ? 2.1 : 1.8} aria-hidden />
              {isActive && (
                <motion.span
                  initial={{ opacity: 0, width: 0 }}
                  animate={{ opacity: 1, width: "auto" }}
                  exit={{ opacity: 0, width: 0 }}
                  transition={{ duration: 0.16 }}
                  className="overflow-hidden text-[14px] font-semibold leading-none"
                >
                  {label}
                </motion.span>
              )}
            </motion.span>
          )}
        </NavLink>
      ))}
    </nav>
  );
}
