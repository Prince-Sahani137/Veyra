import { Library, ListPlus, Users } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Artwork } from "@/components/artwork/Artwork";
import { AlbumCard } from "@/components/cards/AlbumCard";
import { PlayButton } from "@/components/cards/PlayButton";
import { Button } from "@/components/common/Button";
import { CatalogueState } from "@/components/common/CatalogueState";
import { EmptyState } from "@/components/common/EmptyState";
import { SectionHeader } from "@/components/common/SectionHeader";
import { TrackList } from "@/components/track/TrackList";
import { libraryService } from "@/services/library";
import { IpcError } from "@/services/ipc";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";
import { songCount } from "@/utils/music";

export function ArtistPage() {
  const { artistId = "" } = useParams();
  let decoded = artistId; try { decoded = decodeURIComponent(artistId); } catch { /* unknown id */ }
  const detail = useQuery({ queryKey: [...libraryKeys.artists(), decoded], queryFn: () => libraryService.artist(decoded), enabled: Boolean(decoded), retry: false });
  const addToQueue = useLibraryStore((state) => state.addToQueue);
  const pushToast = useToastStore((state) => state.push);
  if (!detail.data && detail.isError && detail.error instanceof IpcError && detail.error.code === "NOT_FOUND") return <EmptyState icon={Users} title="Artist not found" description="This artist is not in your local catalogue." action={<Link to="/artists" className="rounded-[10px] border border-line px-4 py-2 text-[12px] text-ink">Back to Artists</Link>} />;
  if (!detail.data && (detail.isPending || detail.isError)) return <CatalogueState pending={detail.isPending} error={detail.error} onRetry={() => void detail.refetch()}>{null}</CatalogueState>;
  if (!detail.data) return <EmptyState icon={Users} title="Artist not found" description="This artist is not in your local catalogue." action={<Link to="/artists" className="rounded-[10px] border border-line px-4 py-2 text-[12px] text-ink">Back to Artists</Link>} />;
  const { artist, albums, tracks } = detail.data;
  const popular = tracks.slice(0, 5);
  return <div><header className="relative mb-10 flex flex-wrap items-end gap-7"><Artwork src={artist.imageUrl} alt={`${artist.name} portrait`} priority className="art-frame relative h-[152px] w-[152px] shrink-0 rounded-full sm:h-[184px] sm:w-[184px]" /><div className="relative min-w-0 pb-1"><p className="t-micro text-ink-3">Artist</p><h1 className="t-hero mt-1.5 text-ink">{artist.name}</h1><p className="mt-2 text-[12.5px] text-ink-3">{songCount(artist.trackCount)} in your library · {artist.genres.length ? artist.genres.join(", ") : "Genre unknown"}</p><div className="mt-5 flex flex-wrap items-center gap-3"><PlayButton label={`Play ${artist.name}`} trackIds={tracks.map((track) => track.id)} /><Button variant="secondary" size="sm" disabled={!popular.length} icon={<ListPlus size={14} />} onClick={() => void addToQueue(popular.map((track) => track.id)).then(() => pushToast(`Added ${popular.length} songs to queue`))}>Add popular songs to queue</Button></div></div></header><section className="mb-10"><SectionHeader title="Tracks" />{tracks.length ? <TrackList tracks={popular} /> : <EmptyState icon={Library} title="No tracks" description="This artist has no indexed tracks." />}</section>{albums.length > 0 && <section><SectionHeader title="Albums" /><div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{albums.map((album) => <AlbumCard key={album.id} album={album} />)}</div></section>}</div>;
}
