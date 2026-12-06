import { Link } from "react-router-dom";
import { Artwork } from "@/components/artwork/Artwork";
import { PlayButton } from "@/components/cards/PlayButton";
import type { AlbumSummary } from "@/types/library";
import { usePlayerStore } from "@/stores/playerStore";
import { libraryService } from "@/services/library";
import { cn } from "@/utils/cn";

interface AlbumCardProps { album: AlbumSummary; artistName?: string; className?: string; priority?: boolean; }
export function AlbumCard({ album, artistName = album.artist, className, priority }: AlbumCardProps) {
  const playContext = usePlayerStore((state) => state.playContext);
  const play = async () => {
    const detail = await libraryService.album(album.id);
    const ids = detail.tracks.map((track) => track.id);
    if (ids.length) await playContext(ids, 0);
  };
  return <article className={cn("group relative min-w-0", className)}>
    <div className="art-frame relative aspect-square overflow-hidden rounded-[16px] bg-raised">
      <Artwork src={album.artworkUrl} alt="" priority={priority} className="h-full w-full" />
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,transparent_45%,rgba(8,6,16,0.55)_100%)] opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
      <div className="absolute bottom-2.5 right-2.5 z-10 translate-y-1.5 opacity-0 transition-[opacity,transform] duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100"><PlayButton label={`Play ${album.title}`} size="sm" onClick={() => void play()} /></div>
    </div>
    <p className="mt-3 truncate text-[13px] font-medium tracking-[-0.005em] text-ink"><Link to={`/album/${encodeURIComponent(album.id)}`} aria-label={`View album ${album.title}`} className="relative z-0 rounded-sm after:absolute after:inset-0"><span className="sr-only">View album </span>{album.title}</Link></p>
    <p className="mt-0.5 truncate text-[11.5px] text-ink-3">{artistName} <span aria-hidden>·</span> {album.year ?? "Year unknown"}</p>
  </article>;
}
