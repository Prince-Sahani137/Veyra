import { CircleDot, Play } from "lucide-react";

import { Artwork } from "@/components/artwork/Artwork";
import { TrackRow } from "@/components/home/HomeCards";
import { usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";
import type { RecommendedTrack } from "@/types/recommend";
import { refsOf } from "@/utils/discovery";

interface HeroPanelProps {
  label: string;
  tracks: RecommendedTrack[];
  onRadio: () => void;
  moreLabel?: string;
}

/** Lead recommendation with Play and Radio, and the next few picks beside it. */
export function HeroPanel({ label, tracks, onRadio, moreLabel = "More for you" }: HeroPanelProps) {
  const playRefs = usePlayerStore((state) => state.playRefs);
  const pending = usePlayerStore((state) => state.pending);
  const ambientGlow = useUiStore((state) => state.artworkAmbientGlow);
  const lead = tracks[0];
  if (!lead) return null;
  const refs = refsOf(tracks);
  const more = tracks.slice(1, 4);

  return (
    <section className="hero-glass-panel relative overflow-hidden rounded-[18px] border border-line bg-surface">
      {ambientGlow && lead.artworkUrl && (
        <div
          aria-hidden
          className="hero-ambient-art"
          style={{ backgroundImage: `url("${lead.artworkUrl}")` }}
        />
      )}
      <div className="relative z-10 grid gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-0">
        <div className="flex min-w-0 items-center gap-5 sm:gap-6">
          <span className="art-frame block h-[124px] w-[124px] shrink-0 overflow-hidden rounded-[12px] bg-raised sm:h-[168px] sm:w-[168px]">
            <Artwork src={lead.artworkUrl} alt="" className="h-full w-full" priority />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[10.5px] font-medium uppercase tracking-[0.12em] text-ink-3">
              {label}
            </p>
            <h2 className="mt-2 truncate font-display text-[27px] font-semibold leading-[1.08] tracking-[-0.035em] text-ink sm:text-[32px]">
              {lead.title}
            </h2>
            <p className="mt-1.5 truncate text-[14px] text-ink-2">{lead.artist}</p>
            <div className="mt-5 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => void playRefs(refs, 0)}
                disabled={pending}
                className="inline-flex h-10 items-center gap-2 rounded-full bg-accent px-5 text-[13px] font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Play size={13} strokeWidth={1.8} fill="currentColor" aria-hidden />
                Play
              </button>
              <button
                type="button"
                onClick={onRadio}
                disabled={pending}
                className="inline-flex h-10 items-center gap-2 rounded-full border border-line px-4 text-[13px] font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              >
                <CircleDot size={14} strokeWidth={1.7} aria-hidden />
                Radio
              </button>
            </div>
          </div>
        </div>

        {more.length > 0 && (
          <aside className="min-w-0 border-line lg:border-l lg:pl-7">
            <p className="text-[10.5px] font-medium uppercase tracking-[0.12em] text-ink-3">{moreLabel}</p>
            <div className="mt-3 space-y-1">
              {more.map((track, offset) => (
                <TrackRow
                  key={track.id}
                  track={track}
                  refs={refs}
                  index={offset + 1}
                  artClassName="h-11 w-11 rounded-[8px]"
                />
              ))}
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
