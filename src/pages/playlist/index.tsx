import { ListMusic, ListPlus, Play, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { ArtworkPlaceholder } from "@/components/artwork/ArtworkPlaceholder";
import { PlayButton } from "@/components/cards/PlayButton";
import { Button } from "@/components/common/Button";
import { EmptyState } from "@/components/common/EmptyState";
import { Modal } from "@/components/common/Modal";
import { SectionHeader } from "@/components/common/SectionHeader";
import { TrackList } from "@/components/track/TrackList";
import { PLAYLISTS, getPlaylist, getTracks, tracksDuration } from "@/data/mock";
import { useLibraryStore } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";
import { formatTotalDuration } from "@/utils/format";
import { playlistArtwork, songCount } from "@/utils/music";

export function PlaylistPage() {
  const { playlistId } = useParams();
  const navigate = useNavigate();

  const userPlaylists = useLibraryStore((state) => state.userPlaylists);
  const deletePlaylist = useLibraryStore((state) => state.deletePlaylist);
  const removeTrackFromPlaylist = useLibraryStore((state) => state.removeTrackFromPlaylist);
  const addToQueue = useLibraryStore((state) => state.addToQueue);
  const pushToast = useToastStore((state) => state.push);

  const [confirming, setConfirming] = useState(false);

  const curated = playlistId ? getPlaylist(playlistId) : undefined;
  const personal = userPlaylists.find((playlist) => playlist.id === playlistId);

  const trackIds = curated?.trackIds ?? personal?.trackIds ?? [];
  const tracks = useMemo(() => getTracks(trackIds), [trackIds]);
  const totalMs = tracksDuration(trackIds);

  const related = useMemo(
    () => PLAYLISTS.filter((playlist) => playlist.id !== playlistId).slice(0, 5),
    [playlistId],
  );

  if (!curated && !personal) {
    return (
      <EmptyState
        icon={ListMusic}
        title="Playlist not found"
        description="This playlist is not in the catalogue. It may have been deleted."
        action={
          <Link
            to="/playlists"
            className="inline-flex h-8 items-center rounded-full border border-line bg-white/[0.05] px-3.5 text-[12px] text-ink transition-colors hover:bg-white/[0.08]"
          >
            Back to Playlists
          </Link>
        }
        className="mt-10 max-w-[560px]"
      />
    );
  }

  const name = curated?.name ?? personal?.name ?? "Playlist";
  const description = curated?.description ?? personal?.description ?? "";
  const artworkUrl = curated?.artworkUrl ?? playlistArtwork(trackIds);
  const subtitle = curated ? `Curated by ${curated.owner}` : "Your playlist";

  const queueAll = () => {
    if (tracks.length === 0) return;
    for (const track of tracks) addToQueue(track.id);
    pushToast(`Added ${tracks.length} ${tracks.length === 1 ? "song" : "songs"} to queue`);
  };

  return (
    <div>
      <header className="mb-8 flex flex-wrap items-end gap-6">
        {artworkUrl ? (
          <Artwork
            src={artworkUrl}
            alt={`${name} artwork`}
            priority
            className="h-[168px] w-[168px] shrink-0 rounded-lg shadow-artwork sm:h-[196px] sm:w-[196px]"
          />
        ) : (
          <div className="h-[168px] w-[168px] shrink-0 overflow-hidden rounded-lg border border-line shadow-artwork sm:h-[196px] sm:w-[196px]">
            <ArtworkPlaceholder iconClassName="h-8 w-8" />
          </div>
        )}

        <div className="min-w-0 pb-1">
          <p className="t-micro text-ink-3">Playlist</p>
          <h1 className="t-hero mt-1.5 text-ink">{name}</h1>
          {description && (
            <p className="mt-2 max-w-[560px] text-[13px] leading-relaxed text-ink-2">
              {description}
            </p>
          )}
          <p className="mt-2 text-[12.5px] text-ink-3">
            {subtitle}
            <span className="mx-1.5" aria-hidden>
              ·
            </span>
            {songCount(tracks.length)}
            {tracks.length > 0 && (
              <>
                <span className="mx-1.5" aria-hidden>
                  ·
                </span>
                {formatTotalDuration(totalMs)}
              </>
            )}
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <PlayButton label={`Play ${name}`} />
            <Button
              variant="secondary"
              size="sm"
              icon={<ListPlus size={14} strokeWidth={1.9} />}
              onClick={queueAll}
              disabled={tracks.length === 0}
            >
              Add to queue
            </Button>
            {personal && (
              <Button
                variant="ghost"
                size="sm"
                icon={<Trash2 size={14} strokeWidth={1.9} />}
                onClick={() => setConfirming(true)}
              >
                Delete
              </Button>
            )}
          </div>
        </div>
      </header>

      {tracks.length === 0 ? (
        <EmptyState
          icon={ListMusic}
          title="This playlist is empty"
          description="Open a track's menu from any list and add it to this playlist."
          action={
            <Link
              to="/library"
              className="inline-flex h-8 items-center rounded-full border border-line bg-white/[0.05] px-3.5 text-[12px] text-ink transition-colors hover:bg-white/[0.08]"
            >
              Browse the library
            </Link>
          }
          className="max-w-[560px]"
        />
      ) : (
        <TrackList
          tracks={tracks}
          showAlbum
          onRemove={
            personal
              ? (trackId) => {
                  removeTrackFromPlaylist(personal.id, trackId);
                  pushToast("Removed from playlist");
                }
              : undefined
          }
          removeLabel={personal ? "Remove from playlist" : undefined}
        />
      )}

      {related.length > 0 && (
        <section className="mt-10">
          <SectionHeader title="More playlists" action={{ label: "All", to: "/playlists" }} />
          <ul className="grid gap-1 sm:grid-cols-2">
            {related.map((playlist) => (
              <li key={playlist.id}>
                <Link
                  to={`/playlist/${playlist.id}`}
                  className="group flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-hover"
                >
                  <Artwork
                    src={playlist.artworkUrl}
                    alt=""
                    className="h-10 w-10 shrink-0 rounded-[6px]"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium text-ink">
                      {playlist.name}
                    </span>
                    <span className="block truncate text-[11.5px] text-ink-3">
                      {songCount(playlist.trackIds.length)}
                    </span>
                  </span>
                  <Play
                    size={13}
                    strokeWidth={1.8}
                    className="shrink-0 text-ink-3 opacity-0 transition-opacity group-hover:opacity-100"
                    aria-hidden
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {personal && (
        <Modal
          open={confirming}
          onClose={() => setConfirming(false)}
          title={`Delete “${personal.name}”?`}
          description="The playlist is removed from this machine. The songs stay in your library."
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  deletePlaylist(personal.id);
                  pushToast(`Deleted “${personal.name}”`);
                  navigate("/playlists");
                }}
              >
                Delete playlist
              </Button>
            </>
          }
        >
          <p className="text-[12.5px] leading-relaxed text-ink-3">
            {songCount(tracks.length)} will be unlinked. This cannot be undone.
          </p>
        </Modal>
      )}
    </div>
  );
}
