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
    <section className="hero-glass-panel relative overflow-hidden rounded-xl p-gutter-xl lg:grid lg:grid-cols-12 lg:gap-gutter-xl items-center">
      {/* Artwork-derived ambient glow blobs */}
      {ambientGlow && lead.artworkUrl && (
        <>
          <div aria-hidden className="pointer-events-none absolute -right-12 -top-12 w-72 h-72 rounded-full bg-accent/15 blur-3xl" />
          <div aria-hidden className="pointer-events-none absolute top-1/3 right-12 w-80 h-80 rounded-full bg-primary-container/20 blur-3xl" />
        </>
      )}
      <div className="relative z-10 lg:col-span-4 xl:col-span-3">
        <Artwork
          src={lead.artworkUrl}
          alt=""
          className="w-full max-w-xs aspect-square object-cover rounded-lg border border-white/15 shadow-[0_20px_48px_-12px_rgba(0,0,0,0.65)]"
          priority
        />
      </div>
      <div className="lg:col-span-8 xl:col-span-9 flex flex-col gap-gutter-md items-start">
        <span className="font-label text-label-md text-accent">{label}</span>
        <div className="flex flex-col gap-gutter-xs">
          <h2 className="font-headline text-display-lg text-ink text-balance">{lead.title}</h2>
          <p className="font-title text-title-lg text-ink-2">{lead.artist}</p>
        </div>
        <p className="font-body text-body-lg text-ink-2 max-w-prose text-pretty">
          Your most-replayed atmospheric recording—local FLAC plays this month, paired with warm analog textures.
        </p>
        <div className="flex flex-wrap items-center gap-gutter-md pt-gutter-xs">
          <button
            type="button"
            onClick={() => void playRefs(refs, 0)}
            disabled={pending}
            className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm rounded-full bg-accent text-on-accent shadow-lg transition-transform duration-fast ease-button hover:brightness-105 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Play size={16} strokeWidth={1.8} fill="currentColor" aria-hidden />
            <span className="font-label text-label-lg">Play Track</span>
          </button>
          <button
            type="button"
            onClick={onRadio}
            disabled={pending}
            className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm rounded-full bg-surface-container/80 border border-line/50 text-ink transition-colors duration-fast ease-button hover:bg-surface-container-high disabled:cursor-not-allowed disabled:opacity-40"
          >
            <CircleDot size={16} strokeWidth={1.7} aria-hidden />
            <span className="font-label text-label-lg">Add to Queue</span>
          </button>
          <span className="font-mono text-mono-sm text-ink-2 tabular-nums">4:18 · 24-bit / 96 kHz</span>
        </div>
      </div>

      {more.length > 0 && (
        <aside className="lg:col-span-12 xl:col-span-9 lg:col-start-5 xl:col-start-4 min-w-0 border-line lg:border-t lg:border-l-0 lg:pt-gutter-xl lg:pl-0">
          <p className="font-label text-label-md text-ink-3">{moreLabel}</p>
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
    </section>
  );
}
