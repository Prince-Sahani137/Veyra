import { NavLink } from "react-router-dom";
import { Artwork } from "@/components/artwork/Artwork";
import { usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";

interface Destination {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
}

const TABS: Destination[] = [
  { to: "/", label: "Home", icon: "home", end: true },
  { to: "/queue", label: "Queue", icon: "queue_music" },
  { to: "/stats", label: "Stats", icon: "bar_chart" },
  { to: "/playlists", label: "Playlists", icon: "library_music" },
];

/** Stitch's four-destination floating dock and persistent mini-player. */
export function MobileChrome() {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 mx-auto flex w-full max-w-md flex-col gap-2 px-4 pb-[max(env(safe-area-inset-bottom,0px),1rem)] md:hidden">
      <MiniPlayer />
      <MobileNav />
    </div>
  );
}

const GLASS = "pointer-events-auto border border-line-strong/60 shadow-[0_10px_36px_rgba(0,0,0,0.28)] backdrop-blur-2xl backdrop-saturate-150";
const MINI_GLASS = `${GLASS} bg-[color-mix(in_srgb,var(--panel-2)_44%,transparent)]`;
const NAV_GLASS = `${GLASS} bg-[color-mix(in_srgb,var(--raised)_80%,transparent)]`;

function MiniPlayer() {
  const track = usePlayerStore((state) => state.snapshot.track);
  const status = usePlayerStore((state) => state.snapshot.status);
  const playing = status === "playing" || status === "buffering";
  const pending = usePlayerStore((state) => state.pending);
  const toggle = usePlayerStore((state) => state.toggle);
  const next = usePlayerStore((state) => state.next);
  const setNowPlayingOpen = useUiStore((state) => state.setNowPlayingOpen);

  if (!track) return null;

  return (
    <div className={`${MINI_GLASS} relative overflow-hidden rounded-[12px]`}>
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/12 via-white/[0.03] to-transparent" aria-hidden />
      <div className="relative flex h-[64px] items-center gap-2 px-2.5">
        <button
          type="button"
          aria-label="Open full player"
          onClick={() => setNowPlayingOpen(true)}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-[8px] text-left outline-none active:opacity-80"
        >
          <Artwork src={track.artworkUrl} alt={`${track.title} artwork`} className="h-10 w-10 shrink-0 rounded-[4px]" />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-semibold text-ink">{track.title}</span>
            <span className="block truncate text-[11.5px] text-ink-2">
              {status === "buffering" ? "Buffering audio…" : track.artist}
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-label={playing ? "Pause" : "Play"}
          disabled={pending}
          onClick={() => void toggle()}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition-transform active:scale-95 disabled:opacity-50"
        >
          <span
            aria-hidden="true"
            className="material-symbols-outlined text-[22px]"
            style={{ fontVariationSettings: "'FILL' 1, 'wght' 500, 'GRAD' 0, 'opsz' 24" }}
          >
            {playing ? "pause" : "play_arrow"}
          </span>
        </button>
        <button
          type="button"
          aria-label="Next track"
          disabled={pending}
          onClick={() => void next()}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink transition-transform active:scale-95 disabled:opacity-50"
        >
          <span
            aria-hidden="true"
            className="material-symbols-outlined text-[23px]"
            style={{ fontVariationSettings: "'FILL' 1, 'wght' 400, 'GRAD' 0, 'opsz' 24" }}
          >
            skip_next
          </span>
        </button>
      </div>
      <MiniProgress />
    </div>
  );
}

function MiniProgress() {
  const positionMs = usePlayerStore((state) => state.snapshot.positionMs);
  const durationMs = usePlayerStore((state) => state.snapshot.durationMs);
  const percent = durationMs > 0 ? Math.min(100, (positionMs / durationMs) * 100) : 0;
  return (
    <div className="absolute inset-x-0 bottom-0 h-[2px] bg-ink/10" aria-hidden>
      <div className="h-full bg-accent" style={{ width: `${percent}%` }} />
    </div>
  );
}

function MobileNav() {
  return (
    <nav
      aria-label="Primary navigation"
      className={`${NAV_GLASS} grid h-[60px] grid-cols-4 items-center rounded-full p-1.5`}
    >
      {TABS.map(({ to, label, icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            `flex h-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-full py-1.5 text-[11px] font-semibold transition-colors duration-200 ease-out active:scale-[0.97] ${
              isActive ? "bg-accent/15 text-accent" : "text-ink-2"
            }`
          }
        >
          {({ isActive }) => (
            <>
              <span
                aria-hidden="true"
                className="material-symbols-outlined text-[21px]"
                style={{ fontVariationSettings: `'FILL' ${isActive ? 1 : 0}, 'wght' ${isActive ? 500 : 400}, 'GRAD' 0, 'opsz' 24` }}
              >
                {icon}
              </span>
              <span className="max-w-full truncate leading-none">{label}</span>
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}
