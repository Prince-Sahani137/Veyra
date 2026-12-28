import { Plus } from "lucide-react";
import { useState } from "react";
import { PlaylistCard } from "@/components/cards/PlaylistCard";
import { Button } from "@/components/common/Button";
import { LoadingState } from "@/components/common/LoadingState";
import { PageHeader } from "@/components/common/PageHeader";
import { SectionHeader } from "@/components/common/SectionHeader";
import { MobilePlaylistsScreen } from "@/components/mobile/MobilePlaylists";
import { CreatePlaylistModal } from "@/components/playlist/CreatePlaylistModal";
import { usePlaylistArtworkTracks } from "@/hooks/useLibraryData";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useLibraryStore } from "@/stores/libraryStore";
import { playlistArtwork, songCount } from "@/utils/music";

export function PlaylistsPage() {
  const mobile = useMediaQuery("(max-width: 767px)");
  return mobile ? <MobilePlaylistsScreen /> : <DesktopPlaylistsPage />;
}

function DesktopPlaylistsPage() {
  const playlists = useLibraryStore((state) => state.userPlaylists);
  const ready = useLibraryStore((state) => state.socialReady);
  const error = useLibraryStore((state) => state.socialError);
  const artworkTracks = usePlaylistArtworkTracks(playlists);
  const [creating, setCreating] = useState(false);
  return (
    <div>
      <PageHeader
        eyebrow={`${playlists.length} playlists`}
        title="Playlists"
        description="Your saved collections, including mixed local and streaming queues."
        actions={<Button variant="primary" icon={<Plus size={14} />} onClick={() => setCreating(true)}>New playlist</Button>}
      />
      <section>
        <SectionHeader title="Your playlists" subtitle="Created by you, stored on this device." />
        {!ready ? (
          <LoadingState rows={2} />
        ) : error ? (
          <p role="alert" className="text-[12px] text-danger">{error}</p>
        ) : playlists.length === 0 ? (
          <p className="rounded-xl border border-line/70 px-4 py-8 text-center text-[12.5px] text-ink-3">Nothing here yet. Use “New playlist” to start one.</p>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {playlists.map((playlist) => (
              <PlaylistCard
                key={playlist.id}
                playlistId={playlist.id}
                to={`/playlist/${playlist.id}`}
                name={playlist.name}
                subtitle={songCount(playlist.trackIds.length + playlist.importedCount)}
                artworkUrl={playlistArtwork(playlist.trackIds, artworkTracks)}
                trackIds={playlist.trackIds}
              />
            ))}
          </div>
        )}
      </section>
      <CreatePlaylistModal open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}
