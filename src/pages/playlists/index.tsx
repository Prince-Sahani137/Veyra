import { Plus } from "lucide-react";
import { useState } from "react";

import { PlaylistCard } from "@/components/cards/PlaylistCard";
import { Button } from "@/components/common/Button";
import { PageHeader } from "@/components/common/PageHeader";
import { SectionHeader } from "@/components/common/SectionHeader";
import { CreatePlaylistModal } from "@/components/playlist/CreatePlaylistModal";
import { PLAYLISTS } from "@/data/mock";
import { useLibraryStore } from "@/stores/libraryStore";
import { playlistArtwork, songCount } from "@/utils/music";

export function PlaylistsPage() {
  const userPlaylists = useLibraryStore((state) => state.userPlaylists);
  const [creating, setCreating] = useState(false);

  return (
    <div>
      <PageHeader
        eyebrow={`${userPlaylists.length + PLAYLISTS.length} playlists`}
        title="Playlists"
        description="Collections that are yours. Created playlists are stored by the interface until the database arrives."
        actions={
          <Button
            variant="primary"
            icon={<Plus size={14} strokeWidth={2} />}
            onClick={() => setCreating(true)}
          >
            New playlist
          </Button>
        }
      />

      <section className="mb-10">
        <SectionHeader
          title="Your playlists"
          subtitle="Created by you, stored on this machine."
        />
        {userPlaylists.length === 0 ? (
          <p className="rounded-xl border border-line/70 px-4 py-8 text-center text-[12.5px] text-ink-3">
            Nothing here yet. Use “New playlist” to start one.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {userPlaylists.map((playlist) => (
              <PlaylistCard
                key={playlist.id}
                to={`/playlist/${playlist.id}`}
                name={playlist.name}
                subtitle={songCount(playlist.trackIds.length)}
                artworkUrl={playlistArtwork(playlist.trackIds)}
              />
            ))}
          </div>
        )}
      </section>

      <section>
        <SectionHeader title="Curated by Veyra" subtitle="Editorial collections from the demo catalogue." />
        <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {PLAYLISTS.map((playlist) => (
            <PlaylistCard
              key={playlist.id}
              to={`/playlist/${playlist.id}`}
              name={playlist.name}
              subtitle={songCount(playlist.trackIds.length)}
              artworkUrl={playlist.artworkUrl}
            />
          ))}
        </div>
      </section>

      <CreatePlaylistModal open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}
