import { ListMusic, Plus } from "lucide-react";

import { Button } from "@/components/common/Button";
import { Modal } from "@/components/common/Modal";
import { useLibraryStore } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";

interface AddToPlaylistModalProps {
  open: boolean;
  trackId: string;
  trackTitle: string;
  onClose: () => void;
  onCreate: () => void;
}

/** Real local-library action; never suggests that audio playback has started. */
export function AddToPlaylistModal({
  open,
  trackId,
  trackTitle,
  onClose,
  onCreate,
}: AddToPlaylistModalProps) {
  const playlists = useLibraryStore((state) => state.userPlaylists);
  const addTrack = useLibraryStore((state) => state.addTrackToPlaylist);
  const pushToast = useToastStore((state) => state.push);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add to playlist"
      description={`Choose a playlist for “${trackTitle}”.`}
    >
      {playlists.length === 0 ? (
        <div className="py-3 text-center">
          <ListMusic className="mx-auto text-ink-3" size={24} strokeWidth={1.5} aria-hidden />
          <p className="mt-3 text-[12.5px] text-ink-3">Create a playlist to get started.</p>
        </div>
      ) : (
        <ul className="max-h-[280px] space-y-1 overflow-y-auto" aria-label="Your playlists">
          {playlists.map((playlist) => {
            const included = playlist.trackIds.includes(trackId);
            return (
              <li key={playlist.id}>
                <button
                  type="button"
                  disabled={included}
                  onClick={() => {
                    void addTrack(playlist.id, trackId)
                      .then(() => {
                        pushToast(`Added to “${playlist.name}”`);
                        onClose();
                      })
                      .catch(() => undefined);
                  }}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-hover disabled:cursor-default disabled:opacity-60"
                >
                  <ListMusic size={16} strokeWidth={1.7} className="shrink-0 text-ink-3" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] text-ink">{playlist.name}</span>
                    <span className="mt-0.5 block text-[11px] text-ink-3">
                      {included ? "Already added" : `${playlist.trackIds.length} songs`}
                    </span>
                  </span>
                  {!included && <Plus size={14} className="shrink-0 text-ink-3" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Button
        variant="ghost"
        size="sm"
        className="mt-3 w-full"
        icon={<Plus size={14} aria-hidden />}
        onClick={() => {
          onClose();
          onCreate();
        }}
      >
        New playlist
      </Button>
    </Modal>
  );
}
