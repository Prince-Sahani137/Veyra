import { Album, ArrowDown, ArrowUp, Ban, Heart, Info, ListEnd, ListPlus, MoreHorizontal, Pause, Play, User } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Artwork } from "@/components/artwork/Artwork";
import { LikeButton } from "@/components/cards/LikeButton";
import { DropdownMenu, type MenuItem } from "@/components/common/DropdownMenu";
import { IconButton } from "@/components/common/IconButton";
import { AddToPlaylistModal } from "@/components/playlist/AddToPlaylistModal";
import { CreatePlaylistModal } from "@/components/playlist/CreatePlaylistModal";
import { trackGrid } from "@/components/track/trackGrid";
import { TrackPropertiesModal } from "@/components/track/TrackPropertiesModal";
import { albumId, artistId } from "@/services/localMusic";
import { useDontRecommendStore } from "@/stores/dontRecommendStore";
import { useLibraryStore } from "@/stores/libraryStore";
import { usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import type { LibraryTrack } from "@/types/library";
import { cn } from "@/utils/cn";
import { formatDuration } from "@/utils/format";

interface TrackRowProps { track: LibraryTrack; index: number; contextIds?: string[]; contextIndex?: number; showArtwork?: boolean; showAlbum?: boolean; onRemove?: () => void; removeLabel?: string; onMoveUp?: () => void; onMoveDown?: () => void; className?: string; }
export function TrackRow({ track, index, contextIds, contextIndex = 0, showArtwork = false, showAlbum = true, onRemove, removeLabel = "Remove", onMoveUp, onMoveDown, className }: TrackRowProps) {
  const navigate = useNavigate();
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const addToQueue = useLibraryStore((state) => state.addToQueue);
  const playNext = useLibraryStore((state) => state.playNext);
  const liked = useLibraryStore((state) => state.likedTrackIds.includes(track.id));
  const toggleLike = useLibraryStore((state) => state.toggleLike);
  const dontRecommend = useDontRecommendStore((state) => state.add);
  const pushToast = useToastStore((state) => state.push);
  const playContext = usePlayerStore((state) => state.playContext);
  const togglePlayback = usePlayerStore((state) => state.toggle);
  const currentId = usePlayerStore((state) => state.snapshot.track?.id ?? null);
  const playing = usePlayerStore((state) => state.snapshot.status === "playing");
  const isCurrent = currentId === track.id;
  const play = () => void playContext(contextIds ?? [track.id], contextIndex);
  const press = () => (isCurrent ? void togglePlayback() : play());
  const targetAlbum = albumId(track.albumArtist, track.album);
  const targetArtist = artistId(track.artist);
  const items: MenuItem[] = [
    { id: "play", label: "Play", icon: <Play />, hint: "Enter", onSelect: play },
    { id: "next", label: "Play next", icon: <ListPlus />, onSelect: () => { void playNext(track.id).then(() => pushToast("Playing next")); } },
    { id: "queue", label: "Add to queue", icon: <ListPlus />, onSelect: () => { void addToQueue(track.id).then(() => pushToast("Added to queue")); } },
    { id: "like", label: liked ? "Unlike" : "Like", icon: <Heart />, separatorBefore: true, onSelect: () => void toggleLike(track.id) },
    { id: "playlist", label: "Add to playlist", icon: <ListPlus />, chevron: true, onSelect: () => setPlaylistOpen(true) },
    { id: "album", label: "Go to album", icon: <Album />, separatorBefore: true, onSelect: () => navigate(`/album/${encodeURIComponent(targetAlbum)}`) },
    { id: "artist", label: "Go to artist", icon: <User />, onSelect: () => navigate(`/artist/${encodeURIComponent(targetArtist)}`) },
    { id: "properties", label: "Properties", icon: <Info />, separatorBefore: true, onSelect: () => setPropertiesOpen(true) },
    { id: "dont-recommend", label: "Don't recommend", icon: <Ban />, onSelect: () => { dontRecommend(track.id); pushToast("We won't recommend this song"); } },
    ...(onMoveUp ? [{ id: "up", label: "Move up", icon: <ArrowUp />, separatorBefore: true, onSelect: onMoveUp }] : []),
    ...(onMoveDown ? [{ id: "down", label: "Move down", icon: <ArrowDown />, onSelect: onMoveDown }] : []),
    ...(onRemove ? [{ id: "remove", label: removeLabel, icon: <ListEnd />, danger: true, separatorBefore: !onMoveUp && !onMoveDown, onSelect: onRemove }] : []),
  ];
  const label = isCurrent ? (playing ? `Pause track ${track.title}` : `Resume track ${track.title}`) : `Play track ${track.title}`;
  const stateIcon = isCurrent && playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" className="translate-x-[1px]" />;
  return <>
    <div aria-current={isCurrent ? "true" : undefined} className={cn("group grid h-[56px] items-center gap-3 rounded-[8px] px-2 transition-colors", trackGrid(showAlbum), "hover:bg-hover focus-within:bg-hover", isCurrent && "bg-nav-active", className)}>
      {showArtwork ? (
        <span className={cn("text-center text-[11.5px] tabular-nums", isCurrent ? "text-accent" : "text-ink-3")}>{String(index).padStart(2, "0")}</span>
      ) : (
        <button type="button" onClick={press} aria-label={label} className={cn("relative grid h-8 w-8 shrink-0 place-items-center rounded-full transition-colors", isCurrent ? "text-accent" : "text-ink-3 hover:text-ink")}>
          {isCurrent ? (
            <>
              <span className="eq group-hover:opacity-0" data-paused={!playing} aria-hidden><span /><span /><span /></span>
              <span className="absolute opacity-0 transition-opacity group-hover:opacity-100" aria-hidden>{stateIcon}</span>
            </>
          ) : (
            <>
              <span className="text-[11.5px] tabular-nums transition-opacity group-hover:opacity-0">{index}</span>
              <Play size={13} fill="currentColor" className="absolute opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
            </>
          )}
        </button>
      )}
      <div className="flex min-w-0 items-center gap-3">
        {showArtwork && (
          <button type="button" onClick={press} aria-label={label} className="relative h-10 w-10 shrink-0 overflow-hidden rounded-[8px]">
            <Artwork src={track.artworkUrl} alt="" className="h-full w-full" />
            <span className={cn("absolute inset-0 grid place-items-center bg-black/55 text-white transition-opacity", isCurrent ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100")} aria-hidden>
              {isCurrent && playing ? <span className="eq group-hover:hidden" data-paused={false}><span /><span /><span /></span> : null}
              <span className={cn(isCurrent && playing && "hidden group-hover:block")}>{stateIcon}</span>
            </span>
          </button>
        )}
        <div className="min-w-0 flex-1">
          <button type="button" onClick={play} aria-label={`Play ${track.title}`} className={cn("block max-w-full truncate text-left text-[13px] font-semibold hover:underline", isCurrent ? "text-accent" : "text-ink")}>{track.title}</button>
          <Link to={`/artist/${encodeURIComponent(targetArtist)}`} className="block truncate text-[11.5px] text-ink-3 transition-colors hover:text-ink-2">{track.artist}</Link>
        </div>
      </div>
      <Link to={`/artist/${encodeURIComponent(targetArtist)}`} className="hidden truncate text-[12px] text-ink-3 transition-colors hover:text-ink-2 sm:block">{track.artist}</Link>
      {showAlbum && <Link to={`/album/${encodeURIComponent(targetAlbum)}`} className="hidden truncate text-[12px] text-ink-3 transition-colors hover:text-ink-2 lg:block">{track.album}</Link>}
      <span className="hidden text-right text-[11.5px] tabular-nums text-ink-3 sm:block">{formatDuration(track.durationMs)}</span>
      <LikeButton trackId={track.id} className={cn("opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100", liked && "opacity-100")} />
      <DropdownMenu items={items} trigger={(props) => <IconButton {...props} label="More options" icon={<MoreHorizontal size={16} />} size="sm" tooltip={false} className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100" />} />
    </div>
    <AddToPlaylistModal open={playlistOpen} trackId={track.id} trackTitle={track.title} onClose={() => setPlaylistOpen(false)} onCreate={() => setCreateOpen(true)} />
    <CreatePlaylistModal open={createOpen} onClose={() => setCreateOpen(false)} />
    {propertiesOpen && (
      <TrackPropertiesModal open title={track.title} onClose={() => setPropertiesOpen(false)} track={track} properties={[
        { label: "Title", value: track.title }, { label: "Artist", value: track.artist }, { label: "Album", value: track.album },
        { label: "Year", value: track.year ? String(track.year) : null }, { label: "Genre", value: track.genre },
        { label: "Duration", value: formatDuration(track.durationMs) }, { label: "Plays", value: String(track.playCount) }, { label: "File", value: track.path },
      ]} />
    )}
  </>;
}
