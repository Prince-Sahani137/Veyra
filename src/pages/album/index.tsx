import { Disc3, ListPlus } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Artwork } from "@/components/artwork/Artwork";
import { AlbumCard } from "@/components/cards/AlbumCard";
import { PlayButton } from "@/components/cards/PlayButton";
import { Button } from "@/components/common/Button";
import { CatalogueState } from "@/components/common/CatalogueState";
import { EmptyState } from "@/components/common/EmptyState";
import { SectionHeader } from "@/components/common/SectionHeader";
import { ScrollRow } from "@/components/layout/ScrollRow";
import { TrackList } from "@/components/track/TrackList";
import { libraryService } from "@/services/library";
import { IpcError } from "@/services/ipc";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";
import { formatTotalDuration } from "@/utils/format";
import { songCount } from "@/utils/music";

export function AlbumPage() {
  const { albumId = "" } = useParams();
  const detail = useQuery({ queryKey: [...libraryKeys.albums(), albumId], queryFn: () => libraryService.album(albumId), enabled: Boolean(albumId), retry: false });
  const related = useQuery({ queryKey: [...libraryKeys.albums(), "related", detail.data?.album.artistId], queryFn: () => libraryService.albums({ limit: 12, sort: "recent" }), enabled: Boolean(detail.data) });
  const addToQueue = useLibraryStore((state) => state.addToQueue);
  const pushToast = useToastStore((state) => state.push);
  if (!detail.data && detail.isError && detail.error instanceof IpcError && detail.error.code === "NOT_FOUND") return <EmptyState icon={Disc3} title="Album not found" description="This record is not in your local catalogue." action={<Link to="/albums" className="rounded-[10px] border border-line px-4 py-2 text-[12px] text-ink">Back to Albums</Link>} />;
  if (!detail.data && (detail.isPending || detail.isError)) return <CatalogueState pending={detail.isPending} error={detail.error} onRetry={() => void detail.refetch()}>{null}</CatalogueState>;
  if (!detail.data) return <EmptyState icon={Disc3} title="Album not found" description="This record is not in your local catalogue." action={<Link to="/albums" className="rounded-[10px] border border-line px-4 py-2 text-[12px] text-ink">Back to Albums</Link>} />;
  const { album, tracks } = detail.data;
  const more = (related.data ?? []).filter((entry) => entry.artistId === album.artistId && entry.id !== album.id).slice(0, 6);
  return <div><header className="relative mb-9 flex flex-wrap items-end gap-7"><Artwork src={album.artworkUrl} alt={`${album.title} cover`} priority className="art-frame relative h-[184px] w-[184px] shrink-0 rounded-[20px] sm:h-[216px] sm:w-[216px]" /><div className="relative min-w-0 pb-1"><p className="t-micro text-ink-3">Album</p><h1 className="t-hero mt-1.5 text-ink">{album.title}</h1><p className="mt-2 text-[13px] text-ink-2"><Link to={`/artist/${encodeURIComponent(album.artistId)}`} className="font-medium text-ink">{album.artist}</Link><span className="mx-1.5 text-ink-3">·</span><span className="text-ink-3">{album.year ?? "Year unknown"} · {songCount(tracks.length)} · {formatTotalDuration(album.durationMs)}</span></p><div className="mt-5 flex flex-wrap items-center gap-3"><PlayButton label={`Play ${album.title}`} trackIds={tracks.map((track) => track.id)} /><Button variant="secondary" size="sm" icon={<ListPlus size={14} />} disabled={tracks.length === 0} onClick={() => void addToQueue(tracks.map((track) => track.id)).then(() => pushToast(`Added ${tracks.length} songs to queue`))}>Add to queue</Button></div></div></header><TrackList tracks={tracks} showAlbum={false} />{more.length > 0 && <section className="mt-10"><SectionHeader title={`More by ${album.artist}`} /><ScrollRow>{more.map((entry) => <div key={entry.id} className="w-[158px] shrink-0"><AlbumCard album={entry} /></div>)}</ScrollRow></section>}</div>;
}
