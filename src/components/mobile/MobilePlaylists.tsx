import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { CreatePlaylistModal } from "@/components/playlist/CreatePlaylistModal";
import { MobileEmpty, MobileScreen, SkeletonList, SymbolIcon } from "@/components/mobile/MobileUI";
import { usePlaylistArtworkTracks } from "@/hooks/useLibraryData";
import { libraryService } from "@/services/library";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { isAndroid } from "@/utils/env";
import { playlistArtwork } from "@/utils/music";

type Sort = "recent" | "name";

/** Playlists screen: pinned shortcuts, a sorted list and the empty-library state. */
export function MobilePlaylistsScreen() {
  const playlists = useLibraryStore((state) => state.userPlaylists);
  const likedIds = useLibraryStore((state) => state.likedTrackIds);
  const ready = useLibraryStore((state) => state.socialReady);
  const error = useLibraryStore((state) => state.socialError);
  const artworkTracks = usePlaylistArtworkTracks(playlists);
  const stats = useQuery({ queryKey: libraryKeys.stats(), queryFn: () => libraryService.stats() });
  const [sort, setSort] = useState<Sort>("recent");
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();

  const ordered = useMemo(() => {
    const list = [...playlists];
    if (sort === "name") return list.sort((a, b) => a.name.localeCompare(b.name));
    return list.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }, [playlists, sort]);

  const recent = ordered[0] ?? null;
  const libraryEmpty = ready && playlists.length === 0 && stats.data?.tracks === 0;

  return (
    <MobileScreen
      title="Playlists"
      bodyClassName={libraryEmpty ? "stitch-screen-body--compact" : undefined}
      actions={
        <>
          <Link to="/settings" aria-label="Settings" className="stitch-icon-btn">
            <SymbolIcon name="tune" className="text-[22px]" />
          </Link>
          <button type="button" onClick={() => setCreating(true)} aria-label="Create playlist" className="stitch-icon-btn">
            <SymbolIcon name="add" className="text-[22px]" />
          </button>
        </>
      }
    >
      {libraryEmpty ? (
        <div className="flex min-h-[52vh] flex-col items-center justify-center gap-5 text-center">
          <span className="grid h-20 w-20 place-items-center rounded-full bg-raised text-accent">
            <SymbolIcon name="library_music" className="text-[32px]" />
          </span>
          <div className="flex max-w-[30ch] flex-col gap-1.5">
            <h2 className="stitch-page-title text-balance">Your library is quiet</h2>
            <p className="stitch-body-md text-pretty">
              {isAndroid()
                ? "Create your first playlist, connect a music provider, or search YouTube Music."
                : "Create your first playlist, connect a music provider, or scan local audio folders on your device."}
            </p>
          </div>
          <div className="flex w-full max-w-xs flex-col gap-2.5 pt-2">
            <button type="button" onClick={() => setCreating(true)} className="stitch-cta-primary">
              <SymbolIcon name="add" className="text-[18px]" />
              Create Playlist
            </button>
            <Link to="/settings" className="stitch-cta-secondary">
              <SymbolIcon name={isAndroid() ? "tune" : "folder_open"} className="text-[18px] text-ink-2" />
              {isAndroid() ? "Open Settings" : "Scan Local Music"}
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 overflow-x-auto stitch-rail" role="tablist" aria-label="Sort playlists">
              <button
                type="button"
                role="tab"
                aria-selected={sort === "recent"}
                onClick={() => setSort("recent")}
                className="stitch-pill"
                data-active={sort === "recent" ? "true" : undefined}
              >
                Recently Updated
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sort === "name"}
                onClick={() => setSort("name")}
                className="stitch-pill"
                data-active={sort === "name" ? "true" : undefined}
              >
                A–Z
              </button>
            </div>
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="stitch-glass-chip shrink-0 text-ink"
            >
              <SymbolIcon name="add" className="text-[16px] text-accent" />
              Create
            </button>
          </div>

          <section aria-label="Pinned and recent" className="flex flex-col gap-2.5">
            <h2 className="stitch-overline">Pinned &amp; Recent</h2>
            <div className="grid grid-cols-2 gap-2.5">
              <Link to="/liked" className="stitch-card flex flex-col gap-2 p-3">
                <span className="flex aspect-square w-full items-center justify-center rounded-[4px] bg-panel-2 text-accent">
                  <SymbolIcon name="favorite" filled className="text-[34px]" />
                </span>
                <span className="flex flex-col">
                  <span className="stitch-title-md truncate">Liked Songs</span>
                  <span className="stitch-body-sm">
                    {likedIds.length} {likedIds.length === 1 ? "track" : "tracks"}
                  </span>
                </span>
              </Link>
              {recent ? (
                <Link to={`/playlist/${recent.id}`} className="stitch-card flex flex-col gap-2 p-3">
                  <Artwork
                    src={playlistArtwork(recent.trackIds, artworkTracks)}
                    alt=""
                    className="aspect-square w-full rounded-[4px]"
                  />
                  <span className="flex flex-col">
                    <span className="stitch-title-md truncate">{recent.name}</span>
                    <span className="stitch-body-sm">
                      {recent.trackIds.length + recent.importedCount} tracks
                    </span>
                  </span>
                </Link>
              ) : (
                <button type="button" onClick={() => setCreating(true)} className="stitch-card flex flex-col gap-2 p-3 text-left">
                  <span className="flex aspect-square w-full items-center justify-center rounded-[4px] bg-panel-2 text-ink-3">
                    <SymbolIcon name="add" className="text-[30px]" />
                  </span>
                  <span className="flex flex-col">
                    <span className="stitch-title-md truncate">New playlist</span>
                    <span className="stitch-body-sm">Start collecting</span>
                  </span>
                </button>
              )}
            </div>
          </section>

          <section aria-labelledby="user-playlists" className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <h2 id="user-playlists" className="stitch-headline-md">
                Your Playlists
              </h2>
              <span className="stitch-body-sm">{playlists.length} total</span>
            </div>

            {!ready ? (
              <SkeletonList rows={3} />
            ) : error ? (
              <p role="alert" className="stitch-caption text-danger">
                {error}
              </p>
            ) : ordered.length === 0 ? (
              <MobileEmpty
                icon="playlist_add"
                title="No playlists yet"
                description="Create one and add songs from anywhere in Veyra."
              >
                <button type="button" onClick={() => setCreating(true)} className="stitch-cta-primary mt-2">
                  <SymbolIcon name="add" className="text-[18px]" />
                  Create Playlist
                </button>
              </MobileEmpty>
            ) : (
              <ul className="stitch-divide flex flex-col gap-1">
                {ordered.map((playlist) => (
                  <li key={playlist.id}>
                    <button
                      type="button"
                      onClick={() => navigate(`/playlist/${playlist.id}`)}
                      className="stitch-list-row"
                    >
                      <Artwork
                        src={playlistArtwork(playlist.trackIds, artworkTracks)}
                        alt=""
                        className="h-12 w-12 shrink-0 rounded-[4px]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="stitch-title-md block truncate">{playlist.name}</span>
                        <span className="stitch-body-sm block truncate">
                          {playlist.trackIds.length + playlist.importedCount} tracks
                          {playlist.description ? ` · ${playlist.description}` : ""}
                        </span>
                      </span>
                      <SymbolIcon name="chevron_right" className="shrink-0 text-[20px] text-ink-2" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      <CreatePlaylistModal open={creating} onClose={() => setCreating(false)} />
    </MobileScreen>
  );
}
