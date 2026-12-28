import { ListMusic, ListPlus, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button } from "@/components/common/Button";
import { DropdownMenu } from "@/components/common/DropdownMenu";
import { IconButton } from "@/components/common/IconButton";
import { EmptyState } from "@/components/common/EmptyState";
import { LoadMore } from "@/components/common/LoadMore";
import { LoadingState } from "@/components/common/LoadingState";
import { Modal } from "@/components/common/Modal";
import { CollectionHeader } from "@/components/track/CollectionHeader";
import { useTrackToolbar } from "@/components/track/useTrackToolbar";
import { TrackList } from "@/components/track/TrackList";
import { ImportedItems } from "@/components/playlist/ImportedItemsList";
import { importedArtwork, useImportedRows } from "@/components/playlist/importedItems.helpers";
import type { LibraryTrack } from "@/types/library";
import type { PlayRef } from "@/types/models";
import { usePlaylistTracks } from "@/hooks/useLibraryData";
import { useLibraryStore } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";
import { formatTotalDuration } from "@/utils/format";
import { playlistArtwork, songCount } from "@/utils/music";

export function PlaylistPage() {
  const { playlistId = "" } = useParams();
  const navigate = useNavigate();
  const personal = useLibraryStore((state) => state.userPlaylists.find((playlist) => playlist.id === playlistId));
  const ready = useLibraryStore((state) => state.socialReady);
  const deletePlaylist = useLibraryStore((state) => state.deletePlaylist);
  const removeTrack = useLibraryStore((state) => state.removeTrackFromPlaylist);
  const reorderTrack = useLibraryStore((state) => state.reorderPlaylistTrack);
  const updatePlaylist = useLibraryStore((state) => state.updatePlaylist);
  const addRefsToQueue = useLibraryStore((state) => state.addRefsToQueue);
  const pushToast = useToastStore((state) => state.push);
  const [confirming, setConfirming] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const ids = personal?.trackIds ?? [];
  const catalogue = usePlaylistTracks(playlistId, ids, { enabled: Boolean(personal) && ids.length > 0 });
  const byId = new Map(catalogue.data.map((track) => [track.id, track]));
  const tracks = ids.flatMap((id) => byId.get(id) ?? []);
  const imported = useImportedRows(playlistId);
  // Everything playable: library songs first, then imported rows that matched online
  // (or a library song the playlist does not link yet). Play all, Shuffle and
  // Add to queue work from this list, so an imported-only playlist is not greyed out.
  const refs: PlayRef[] = [
    ...tracks.map((track) => ({ kind: "local" as const, trackId: track.id })),
    ...imported.rows.flatMap((row) => (row.ref && (row.ref.kind === "provider" || !ids.includes(row.ref.trackId)) ? [row.ref] : [])),
  ];
  if (!personal) return ready ? <EmptyState icon={ListMusic} title="Playlist not found" description="This playlist is not in your native library. It may have been deleted." action={<Link to="/playlists" className="rounded-[10px] border border-line px-4 py-2 text-[12px] text-ink">Back to Playlists</Link>} /> : <LoadingState />;
  const localArtwork = (id: string) => byId.get(id)?.artworkUrl ?? null;
  // An imported playlist has few or no library tracks: fall back to its first matched song's cover.
  const artwork = playlistArtwork(ids, catalogue.data) ?? imported.rows.map((row) => importedArtwork(row, localArtwork)).find(Boolean) ?? null;
  const queueSaved = imported.rows.length > 0 && imported.rows.every((row) => row.item.source === "queue");
  const displayedCount = tracks.length + imported.rows.length;
  const allTracksLoaded = !catalogue.hasMore;
  const summary = queueSaved
    ? `${displayedCount} ${displayedCount === 1 ? "track" : "tracks"} saved from your queue`
    : `${songCount(ids.length)}${allTracksLoaded && tracks.length > 0 ? ` · ${formatTotalDuration(tracks.reduce((sum, track) => sum + track.durationMs, 0))}` : ""}${imported.rows.length > 0 ? ` · ${imported.rows.length} imported` : ""}`;
  return (
    <div>
      <CollectionHeader
        kind="Playlist"
        title={personal.name}
        description={personal.description || undefined}
        summary={summary}
        artworkUrl={artwork}
        trackIds={tracks.map((track) => track.id)}
        refs={refs}
        actions={
          <>
            <button
              type="button"
              disabled={!refs.length}
              onClick={() => void addRefsToQueue(refs).then(() => pushToast("Added to queue")).catch(() => undefined)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-[12px] text-ink transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ListPlus size={13} aria-hidden />Add to queue
            </button>
            <DropdownMenu
              items={[
                { id: "rename", label: "Rename", icon: <Pencil />, onSelect: () => { setNameDraft(personal.name); setRenaming(true); } },
                { id: "delete", label: "Delete playlist", icon: <Trash2 />, danger: true, onSelect: () => setConfirming(true) },
              ]}
              trigger={(props) => <IconButton {...props} label="Playlist options" icon={<MoreHorizontal size={16} />} tooltip={false} />}
            />
          </>
        }
      />
      {ids.length > 0 && catalogue.isPending ? (
        <LoadingState />
      ) : ids.length > 0 && catalogue.isError ? (
        <EmptyState
          icon={ListMusic}
          title="Could not load playlist tracks"
          description={catalogue.error instanceof Error ? catalogue.error.message : "Try again."}
          action={<Button onClick={() => void catalogue.refetch()}>Try again</Button>}
        />
      ) : tracks.length ? (
        <PlaylistTracks
          tracks={tracks}
          onMove={(from, to) => void reorderTrack(personal.id, from, to)}
          onRemove={(id) => void removeTrack(personal.id, id).then(() => pushToast("Removed from playlist"))}
          removeLabel="Remove from playlist"
        />
      ) : imported.rows.length > 0 ? null : (
        <EmptyState icon={ListMusic} title="This playlist is empty" description="Open a track's menu from any list and add it to this playlist." />
      )}
      {ids.length > 0 && catalogue.hasMore && (
        <LoadMore hasMore={catalogue.hasMore} loading={catalogue.isFetchingNextPage} onLoadMore={catalogue.loadMore} label="Load more tracks" />
      )}
      <ImportedItems playlistId={personal.id} rows={imported.rows} localArtwork={localArtwork} />
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={`Delete “${personal.name}”?`}
        description="The songs stay in your library."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
            <Button variant="danger" onClick={() => void deletePlaylist(personal.id).then(() => navigate("/playlists"))}>Delete playlist</Button>
          </>
        }
      >
        <p>{songCount(tracks.length)} will be unlinked.</p>
      </Modal>
      <Modal
        open={renaming}
        onClose={() => setRenaming(false)}
        title={`Rename “${personal.name}”`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRenaming(false)}>Cancel</Button>
            <Button
              disabled={!nameDraft.trim()}
              onClick={() => {
                const name = nameDraft.trim();
                if (!name) return;
                void updatePlaylist(personal.id, name, personal.description ?? "").then(() => {
                  setRenaming(false);
                  pushToast("Playlist renamed");
                }).catch(() => undefined);
              }}
            >
              Save
            </Button>
          </>
        }
      >
        <label htmlFor="playlist-name" className="mb-1.5 block text-[12px] text-ink-2">Name</label>
        <input
          id="playlist-name"
          value={nameDraft}
          maxLength={200}
          autoFocus
          onChange={(event) => setNameDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && nameDraft.trim()) {
              void updatePlaylist(personal.id, nameDraft.trim(), personal.description ?? "").then(() => {
                setRenaming(false);
                pushToast("Playlist renamed");
              }).catch(() => undefined);
            }
          }}
          className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-[12.5px] text-ink focus:border-line-strong focus:outline-none"
        />
      </Modal>
    </div>
  );
}

/** Filtering and reordering do not mix: Move up/down only appear in the default order with no filter. */
function PlaylistTracks({ tracks, onMove, onRemove, removeLabel }: { tracks: LibraryTrack[]; onMove: (from: number, to: number) => void; onRemove: (id: string) => void; removeLabel: string }) {
  const { visible, toolbar } = useTrackToolbar(tracks, "Filter in playlist...");
  const untouched = visible.length === tracks.length && visible.every((track, index) => track.id === tracks[index]?.id);
  return <>{toolbar}<TrackList tracks={visible} showArtwork onMove={untouched ? onMove : undefined} onRemove={onRemove} removeLabel={removeLabel} /></>;
}
