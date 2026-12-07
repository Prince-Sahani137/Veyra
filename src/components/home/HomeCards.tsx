/* Adapted from LastWave Native UI patterns; GPL-3.0. See THIRD_PARTY_NOTICES.md. */
import { Play } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { libraryService } from "@/services/library";
import { usePlayerStore } from "@/stores/playerStore";
import type { AlbumSummary, ArtistSummary } from "@/types/library";
import type { PlayRef } from "@/types/models";
import type { RecommendedTrack } from "@/types/recommend";
import { cn } from "@/utils/cn";
import { isCurrentTrack, type MixItem } from "@/utils/discovery";

interface PlayableArtProps {
  src: string | null | undefined;
  label: string;
  active?: boolean;
  playing?: boolean;
  onPlay: () => void;
  className?: string;
}

/** Square artwork that plays on click and shows a play chip on hover. */
export function PlayableArt({ src, label, active, playing, onPlay, className }: PlayableArtProps) {
  return (
    <div className={cn("art-frame group relative aspect-square overflow-hidden bg-raised", className)}>
      <Artwork src={src} alt="" className="h-full w-full" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
      <button
        type="button"
        onClick={onPlay}
        aria-label={label}
        className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/70"
      >
        <span
          className={cn(
            "absolute bottom-2 right-2 grid h-9 w-9 place-items-center rounded-full bg-accent text-on-accent shadow-menu",
            "translate-y-1 opacity-0 transition-all duration-200",
            "group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100",
            active && "translate-y-0 opacity-100",
          )}
        >
          {active && playing ? (
            <span className="eq" data-paused="false" aria-hidden>
              <span />
              <span />
              <span />
            </span>
          ) : (
            <Play size={14} strokeWidth={1.8} fill="currentColor" className="translate-x-[1px]" aria-hidden />
          )}
        </span>
      </button>
    </div>
  );
}

function useNowPlaying() {
  const current = usePlayerStore((state) => state.snapshot.track);
  const playing = usePlayerStore((state) => state.snapshot.status === "playing");
  return { current, playing };
}

/** 140px track card: used by Continue Listening and the discovery rows. */
export function TrackCard({
  track,
  refs,
  index,
  caption,
  className,
}: {
  track: RecommendedTrack;
  refs: PlayRef[];
  index: number;
  caption?: string;
  className?: string;
}) {
  const playRefs = usePlayerStore((state) => state.playRefs);
  const { current, playing } = useNowPlaying();
  const active = isCurrentTrack(current, track);
  return (
    <article className={cn("w-[min(42vw,200px)] min-w-[132px] shrink-0 snap-start md:w-[170px]", className)}>
      <PlayableArt
        src={track.artworkUrl}
        label={`Play ${track.title}`}
        active={active}
        playing={playing}
        onPlay={() => void playRefs(refs, index)}
        className="w-full rounded-[4px]"
      />
      <p className={cn("mt-2 truncate text-[14px] font-medium leading-5", active ? "text-accent" : "text-ink")}>
        {track.title}
      </p>
      <p className="mt-0.5 truncate text-[12px] text-ink-2">{track.artist}</p>
      {caption && <p className="mt-0.5 truncate text-[11.5px] text-ink-3">{caption}</p>}
    </article>
  );
}

/** Compact list row (Fresh Finds, "More for you"). */
export function TrackRow({
  track,
  refs,
  index,
  artClassName = "h-10 w-10 rounded-[4px]",
  className,
}: {
  track: RecommendedTrack;
  refs: PlayRef[];
  index: number;
  artClassName?: string;
  className?: string;
}) {
  const playRefs = usePlayerStore((state) => state.playRefs);
  const { current, playing } = useNowPlaying();
  const active = isCurrentTrack(current, track);
  return (
    <button
      type="button"
      onClick={() => void playRefs(refs, index)}
      aria-label={`Play ${track.title} by ${track.artist}`}
      className={cn(
        "group flex w-full items-center gap-3 rounded-[10px] px-1.5 py-1.5 text-left transition-colors",
        "hover:bg-hover focus-visible:bg-hover",
        className,
      )}
    >
      <span className={cn("art-frame relative shrink-0 overflow-hidden bg-raised", artClassName)}>
        <Artwork src={track.artworkUrl} alt="" className="h-full w-full" />
        {active && playing && (
          <span className="absolute inset-0 grid place-items-center bg-black/45 text-white" aria-hidden>
            <span className="eq" data-paused="false">
              <span />
              <span />
              <span />
            </span>
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate text-[14px] font-medium", active ? "text-accent" : "text-ink")}>
          {track.title}
        </span>
        <span className="mt-0.5 block truncate text-[12px] text-ink-2">{track.artist}</span>
      </span>
    </button>
  );
}

/** 152px album card for "Albums For You". */
export function AlbumTile({ album }: { album: AlbumSummary }) {
  const playContext = usePlayerStore((state) => state.playContext);
  const play = async () => {
    const detail = await libraryService.album(album.id);
    const ids = detail.tracks.map((track) => track.id);
    if (ids.length > 0) await playContext(ids, 0);
  };
  return (
    <article className="w-[min(42vw,200px)] min-w-[132px] shrink-0 snap-start md:w-[170px]">
      <PlayableArt
        src={album.artworkUrl}
        label={`Play ${album.title}`}
        onPlay={() => void play()}
        className="w-full rounded-[4px]"
      />
      <p className="mt-2 truncate text-[14px] font-medium leading-5 text-ink">
        <Link to={`/album/${encodeURIComponent(album.id)}`} className="hover:underline">
          {album.title}
        </Link>
      </p>
      <p className="mt-0.5 truncate text-[12px] text-ink-2">{album.artist}</p>
    </article>
  );
}

/** Round artist tile; links to a library artist or an online artist page. */
export function ArtistTile({
  to,
  name,
  imageUrl,
}: {
  to: string;
  name: string;
  imageUrl: string | null;
}) {
  return (
    <Link to={to} className="group block w-[112px] shrink-0 snap-start text-center">
      <div className="art-frame relative h-[112px] w-[112px] overflow-hidden rounded-full bg-raised">
        <Artwork src={imageUrl} alt="" className="h-full w-full rounded-full" />
        <div className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset ring-line" />
        <div className="pointer-events-none absolute inset-0 rounded-full opacity-0 ring-2 ring-inset ring-accent/60 transition-opacity duration-300 group-hover:opacity-100" />
      </div>
      <p className="mt-3 truncate text-[14px] font-medium text-ink">{name}</p>
      <p className="mt-0.5 text-[12px] text-ink-2">Artist</p>
    </Link>
  );
}

export function LibraryArtistTile({ artist }: { artist: ArtistSummary }) {
  return (
    <ArtistTile
      to={`/artist/${encodeURIComponent(artist.id)}`}
      name={artist.name}
      imageUrl={artist.imageUrl}
    />
  );
}

/** 220px mix card with its number and title over the artwork. */
export function MixTile({ mix, index }: { mix: MixItem; index: number }) {
  const playRefs = usePlayerStore((state) => state.playRefs);
  const { current, playing } = useNowPlaying();
  const active =
    current !== null &&
    mix.refs.some((ref) =>
      ref.kind === "local" ? ref.trackId === current.id : ref.track.id === current.id,
    );
  return (
    <button
      type="button"
      onClick={() => void playRefs(mix.refs, 0)}
      aria-label={`Play ${mix.title}`}
      className={cn(
        "group relative aspect-square w-[min(64vw,260px)] shrink-0 snap-start overflow-hidden rounded-[4px] bg-raised text-left outline-none",
        "focus-visible:ring-2 focus-visible:ring-accent/70",
        active && "ring-1 ring-accent/70",
      )}
    >
      <span className="absolute inset-0">
        <Artwork src={mix.artworkUrl} alt="" className="h-full w-full transition-transform duration-500 group-hover:scale-[1.03]" />
      </span>
      <span className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
      <span className="absolute inset-x-4 bottom-4">
        <span className="block text-[10.5px] font-semibold uppercase tracking-[0.12em] text-white/70">
          Mix {String(index + 1).padStart(2, "0")}
        </span>
        <span className="mt-1 block truncate text-[20px] font-extrabold tracking-[-0.025em] text-white">
          {mix.title}
        </span>
      </span>
      <span
        className={cn(
          "absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-accent text-on-accent shadow-menu",
          "-translate-y-1 opacity-0 transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100",
          active && "translate-y-0 opacity-100",
        )}
        aria-hidden
      >
        {active && playing ? (
          <span className="eq" data-paused="false">
            <span />
            <span />
            <span />
          </span>
        ) : (
          <Play size={14} strokeWidth={1.8} fill="currentColor" className="translate-x-[1px]" />
        )}
      </span>
    </button>
  );
}

export function InfoNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-[12px] border border-line bg-surface px-4 py-3 text-[12.5px] leading-relaxed text-ink-2">
      {children}
    </p>
  );
}
