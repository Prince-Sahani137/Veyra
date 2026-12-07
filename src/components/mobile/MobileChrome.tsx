import { AnimatePresence, motion } from "framer-motion";
import {
  Clock3,
  Compass,
  Disc3,
  Download,
  Heart,
  Home,
  LayoutGrid,
  Library,
  ListEnd,
  ListMusic,
  Pause,
  Play,
  Search,
  BarChart3,
  SkipForward,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { useBackClose } from "@/hooks/useBackClose";
import { usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";
import { cn } from "@/utils/cn";

interface Destination {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

const TABS: Destination[] = [
  { to: "/", label: "Home", icon: Home, end: true },
  { to: "/queue", label: "Queue", icon: ListEnd },
  { to: "/stats", label: "Stats", icon: BarChart3 },
  { to: "/playlists", label: "Playlists", icon: ListMusic },
];

/** Secondary destinations; primary listening, queue, stats and playlists stay one tap away. */
const MORE: Destination[] = [
  { to: "/discover", label: "Discover", icon: Compass },
  { to: "/search", label: "Search", icon: Search },
  { to: "/library", label: "Library", icon: Library },
  { to: "/liked", label: "Liked", icon: Heart },
  { to: "/albums", label: "Albums", icon: Disc3 },
  { to: "/artists", label: "Artists", icon: Users },
  { to: "/recent", label: "Recent", icon: Clock3 },
  { to: "/import", label: "Import", icon: Download },
];

/** Floating chrome: a mini player above a pill-shaped navigation bar. */
export function MobileChrome() {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col gap-2 px-3 pb-[max(env(safe-area-inset-bottom,0px),0.5rem)] md:hidden">
      <MiniPlayer />
      <MobileNav />
    </div>
  );
}

const GLASS =
  "pointer-events-auto border border-line bg-[color-mix(in_srgb,var(--surface)_82%,transparent)] shadow-float backdrop-blur-xl";

function MiniPlayer() {
  const navigate = useNavigate();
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
  const percent = durationMs > 0 ? Math.min(100, (positionMs / durationMs) * 100) : 0;

  return (
    <div className={cn(GLASS, "relative overflow-hidden rounded-[22px]")}>
      <div className="flex h-16 items-center gap-1 pl-2 pr-1.5">
        <button
          type="button"
          aria-label="Open Now Playing"
          onClick={() => setNowPlayingOpen(true)}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-[16px] text-left outline-none active:opacity-80"
        >
          <Artwork src={track.artworkUrl} alt="" className="h-12 w-12 shrink-0 rounded-[14px]" />
          <span className="min-w-0">
            <span className="block truncate text-[14px] font-semibold text-ink">{track.title}</span>
            <span className="block truncate text-[12px] text-ink-2">
              {status === "buffering" ? "Buffering audio…" : track.artist}
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-label={playing ? "Pause" : "Play"}
          disabled={pending}
          onClick={() => void toggle()}
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition-transform active:scale-95 disabled:opacity-50"
        >
          {playing ? (
            <Pause size={20} fill="currentColor" aria-hidden />
          ) : (
            <Play size={20} fill="currentColor" className="translate-x-[1px]" aria-hidden />
          )}
        </button>
        <button
          type="button"
          aria-label="Open queue"
          onClick={() => navigate("/queue")}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-2 transition-transform active:scale-95"
        >
          <ListEnd size={19} strokeWidth={1.8} aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Next track"
          disabled={pending}
          onClick={() => void next()}
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-ink-2 transition-transform active:scale-95 disabled:opacity-50"
        >
          <SkipForward size={20} fill="currentColor" aria-hidden />
        </button>
      </div>
      <div className="absolute inset-x-4 bottom-0 h-[2px] rounded-full bg-ink/10" aria-hidden>
        <div className="h-full rounded-full bg-ink/70" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

function MobileNav() {
  const { pathname } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const closeMore = useCallback(() => setMoreOpen(false), []);
  const moreActive = MORE.some(({ to }) => pathname === to || pathname.startsWith(`${to}/`));

  return (
    <>
      <nav
        aria-label="Mobile navigation"
        className={cn(GLASS, "flex h-16 items-stretch gap-1 rounded-[28px] p-1.5")}
      >
        {TABS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) => tabClass(isActive)}
          >
            {({ isActive }) => <TabFace icon={Icon} label={label} active={isActive} />}
          </NavLink>
        ))}
        <button
          type="button"
          aria-label="More"
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
          className={tabClass(moreActive || moreOpen)}
        >
          <TabFace icon={LayoutGrid} label="More" active={moreActive || moreOpen} />
        </button>
      </nav>
      <MoreSheet open={moreOpen} onClose={closeMore} />
    </>
  );
}

function tabClass(active: boolean): string {
  return cn(
    "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-[22px] text-[10.5px] font-medium outline-none transition-colors active:scale-[0.97]",
    active ? "bg-nav-active text-ink" : "text-ink-3",
  );
}

function TabFace({ icon: Icon, label, active }: { icon: LucideIcon; label: string; active: boolean }) {
  return (
    <>
      <Icon size={21} strokeWidth={active ? 2 : 1.6} aria-hidden />
      <span className="truncate">{label}</span>
    </>
  );
}

function MoreSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  useBackClose(open, onClose);

  // The sheet owns one history entry; replacing it with the destination leaves
  // the back stack exactly as a normal navigation would.
  const go = (to: string) => {
    onClose();
    navigate(to, { replace: true });
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="pointer-events-auto fixed inset-0 z-50">
          <motion.div
            className="absolute inset-0 bg-black/60"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            aria-hidden
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="More"
            className="absolute inset-x-0 bottom-0 rounded-t-[28px] border border-line bg-surface px-4 pb-[max(env(safe-area-inset-bottom,0px),1rem)] pt-3"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 420, damping: 40 }}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-ink/20" aria-hidden />
            <div className="grid grid-cols-3 gap-2">
              {MORE.map(({ to, label, icon: Icon }) => (
                <button
                  key={to}
                  type="button"
                  onClick={() => go(to)}
                  className="flex min-h-[84px] flex-col items-center justify-center gap-2 rounded-[20px] bg-raised text-[12.5px] font-medium text-ink transition-transform active:scale-95"
                >
                  <Icon size={22} strokeWidth={1.6} aria-hidden />
                  {label}
                </button>
              ))}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
