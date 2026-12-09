import { useQueryClient } from "@tanstack/react-query";
import {
  Album,
  Check,
  Download,
  ExternalLink,
  Heart,
  ListPlus,
  Loader2,
  MoreHorizontal,
  SlidersHorizontal,
  User,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";

import { DropdownMenu, type MenuItem } from "@/components/common/DropdownMenu";
import { IconButton } from "@/components/common/IconButton";
import { AddToPlaylistModal } from "@/components/playlist/AddToPlaylistModal";
import { CreatePlaylistModal } from "@/components/playlist/CreatePlaylistModal";
import { onProviderDownload } from "@/services/events";
import { albumId, artistId } from "@/services/localMusic";
import { providers } from "@/services/providers";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { useIsOnlineLiked, useOnlineLikesStore } from "@/stores/onlineLikesStore";
import { useToastStore } from "@/stores/toastStore";
import type { TrackSummary } from "@/types/models";
import type { ProviderId, ProviderTrack } from "@/types/providers";

/** The pieces of the track actions, so the bar can place each where it belongs. */
export interface PlayerActionParts {
  /** Like button, next to the track title on the left. */
  heart: ReactNode;
  /** "…" menu, beside the heart. */
  more: ReactNode;
  /** Add-to-playlist and download buttons, on the right. */
  extras: ReactNode;
}

/**
 * Library and YouTube Music actions for the floating player bar. Local tracks
 * are already saved, so Download renders as a completed state; remote tracks
 * are downloaded once and then reused by the playlist and queue actions.
 *
 * Liked Songs are library tracks, so liking a YouTube Music track saves it to
 * the library first and then likes the saved copy.
 */
export function PlayerActions({
  track,
  extraItems = [],
  children,
}: {
  track: TrackSummary;
  extraItems?: MenuItem[];
  children: (parts: PlayerActionParts) => ReactNode;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToQueue = useLibraryStore((state) => state.addToQueue);
  const toggleLike = useLibraryStore((state) => state.toggleLike);
  const pushToast = useToastStore((state) => state.push);
  const [saving, setSaving] = useState(false);
  const [percent, setPercent] = useState(0);
  const [saved, setSaved] = useState<{ id: string; title: string } | null>(null);
  const [playlistTrack, setPlaylistTrack] = useState<{ id: string; title: string } | null>(null);
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const savedRef = useRef<{ id: string; title: string } | null>(null);
  const downloadRef = useRef<Promise<{ id: string; title: string }> | null>(null);

  const isLocal = track.isLocal;
  const canSave = !isLocal && track.provider === "ytmusic";
  const remoteId = track.id.startsWith(`${track.provider}:`)
    ? track.id.slice(track.provider.length + 1)
    : track.id;
  const likedId = isLocal ? track.id : (saved?.id ?? null);
  const localLiked = useLibraryStore(
    (state) => likedId !== null && state.likedTrackIds.includes(likedId),
  );
  const onlineLiked = useIsOnlineLiked(track.provider, remoteId);
  const toggleOnlineLike = useOnlineLikesStore((state) => state.toggle);
  const liked = isLocal ? localLiked : onlineLiked || localLiked;

  useEffect(() => {
    if (!canSave) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void onProviderDownload((progress) => {
      if (progress.id !== remoteId) return;
      if (progress.state === "downloading") {
        setSaving(true);
        setPercent(progress.percent);
      } else if (progress.state === "ready") {
        setPercent(100);
      } else {
        setSaving(false);
        setPercent(0);
      }
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [canSave, remoteId]);

  if (!isLocal && !canSave) return <>{children({ heart: null, more: null, extras: null })}</>;

  const remoteTrack = (): ProviderTrack => ({
    provider: track.provider as ProviderId,
    id: remoteId,
    title: track.title,
    artist: track.artist,
    album: track.album,
    durationMs: track.durationMs,
    artworkUrl: track.artworkUrl,
    streamUrl: null,
    externalUrl:
      track.provider === "ytmusic"
        ? `https://www.youtube.com/watch?v=${remoteId}`
        : null,
    license: null,
  });

  /** Local rows are returned directly; remote rows are saved once and cached. */
  const ensureLocal = (): Promise<{ id: string; title: string }> => {
    if (isLocal) return Promise.resolve({ id: track.id, title: track.title });
    if (savedRef.current) return Promise.resolve(savedRef.current);
    if (downloadRef.current) return downloadRef.current;
    setSaving(true);
    setPercent(0);
    const promise = providers
      .downloadTrack(remoteTrack())
      .then((libraryTrack) => {
        const local = { id: libraryTrack.id, title: libraryTrack.title };
        savedRef.current = local;
        setSaved(local);
        setSaving(false);
        setPercent(100);
        void queryClient.invalidateQueries({ queryKey: libraryKeys.all });
        return local;
      })
      .catch((error: unknown) => {
        setSaving(false);
        setPercent(0);
        pushToast(error instanceof Error ? error.message : "Download failed.");
        throw error;
      })
      .finally(() => {
        downloadRef.current = null;
      });
    downloadRef.current = promise;
    return promise;
  };

  const download = async () => {
    if (isLocal) {
      pushToast(`“${track.title}” is already in your library.`);
      return;
    }
    try {
      const local = await ensureLocal();
      pushToast(`Downloaded “${local.title}” to your library.`);
    } catch {
      // ensureLocal already surfaced the error.
    }
  };

  const openPlaylist = async () => {
    try {
      const local = await ensureLocal();
      setPlaylistTrack(local);
      setPlaylistOpen(true);
    } catch {
      // ensureLocal already surfaced the error.
    }
  };

  const queue = async () => {
    try {
      const local = await ensureLocal();
      await addToQueue(local.id);
      pushToast("Added to queue");
    } catch {
      // The download or queue store already surfaced the error.
    }
  };

  const toggleHeart = async () => {
    if (isLocal) {
      await toggleLike(track.id);
      return;
    }
    // Online songs are liked as metadata, instantly. A saved copy, if there is
    // one, is un-liked too so the heart never needs a second click.
    if (savedRef.current && useLibraryStore.getState().likedTrackIds.includes(savedRef.current.id)) {
      void toggleLike(savedRef.current.id);
    }
    const nowLiked = toggleOnlineLike(remoteTrack());
    if (nowLiked) pushToast(`Saved “${track.title}” to Liked Songs.`);
  };

  const downloaded = isLocal || Boolean(saved);
  const downloadLabel = saving
    ? `Downloading ${track.title} (${percent}%)`
    : downloaded
      ? `${track.title} is saved in your library`
      : `Download ${track.title}`;

  const baseItems: MenuItem[] = isLocal
    ? [
        { id: "queue", label: "Add to queue", icon: <ListPlus />, onSelect: () => void queue() },
        { id: "like", label: liked ? "Remove from Liked Songs" : "Add to Liked Songs", icon: <Heart />, onSelect: () => void toggleLike(track.id) },
        { id: "playlist", label: "Add to playlist", icon: <ListPlus />, onSelect: () => void openPlaylist() },
        { id: "album", label: "Go to album", icon: <Album />, onSelect: () => navigate(`/album/${encodeURIComponent(albumId(track.artist, track.album ?? ""))}`) },
        { id: "artist", label: "Go to artist", icon: <User />, onSelect: () => navigate(`/artist/${encodeURIComponent(artistId(track.artist))}`) },
        { id: "sound", label: "Equalizer & sound", icon: <SlidersHorizontal />, onSelect: () => navigate("/settings") },
      ]
    : [
        { id: "queue", label: "Add to queue", icon: <ListPlus />, onSelect: () => void queue() },
        { id: "like", label: liked ? "Remove from Liked Songs" : "Add to Liked Songs", icon: <Heart />, onSelect: () => void toggleHeart() },
        { id: "playlist", label: "Add to playlist", icon: <ListPlus />, onSelect: () => void openPlaylist() },
        {
          id: "download",
          label: downloaded ? "Downloaded" : "Download",
          icon: downloaded ? <Check /> : <Download />,
          disabled: saving || downloaded,
          onSelect: () => void download(),
        },
        {
          id: "open",
          label: "Open in YouTube Music",
          icon: <ExternalLink />,
          href: `https://www.youtube.com/watch?v=${remoteId}`,
        },
        { id: "sound", label: "Equalizer & sound", icon: <SlidersHorizontal />, onSelect: () => navigate("/settings") },
      ];
  const items: MenuItem[] = [...baseItems, ...extraItems];

  const heart = (
    <IconButton
      label={liked ? "Remove from Liked Songs" : "Add to Liked Songs"}
      icon={
        <Heart size={16} strokeWidth={1.7} fill={liked ? "currentColor" : "none"} aria-hidden />
      }
      size="sm"
      tone={liked ? "accent" : "default"}
      active={liked}
      onClick={() => void toggleHeart()}
      className="h-8 w-8"
    />
  );

  const more = (
    <DropdownMenu
      align="start"
      items={items}
      trigger={(props) => (
        <IconButton
          {...props}
          label="More options"
          icon={<MoreHorizontal size={16} />}
          size="sm"
          tooltip={false}
          className="h-8 w-8"
        />
      )}
    />
  );

  const extras = (
    <div className="flex items-center gap-0.5">
      <IconButton
        label={saving ? `Saving ${track.title} (${percent}%)` : "Add to playlist"}
        icon={
          saving ? (
            <Loader2 size={15} className="animate-spin" aria-hidden />
          ) : (
            <ListPlus size={15} />
          )
        }
        size="sm"
        disabled={saving}
        onClick={() => void openPlaylist()}
      />
      <IconButton
        label={downloadLabel}
        icon={
          saving ? (
            <Loader2 size={15} className="animate-spin" aria-hidden />
          ) : downloaded ? (
            <Check size={15} aria-hidden />
          ) : (
            <Download size={15} aria-hidden />
          )
        }
        size="sm"
        disabled={saving || downloaded}
        onClick={() => void download()}
        className={downloaded ? "text-accent" : undefined}
      />
    </div>
  );

  return (
    <>
      {children({ heart, more, extras })}
      {playlistTrack && (
        <AddToPlaylistModal
          open={playlistOpen}
          trackId={playlistTrack.id}
          trackTitle={playlistTrack.title}
          onClose={() => setPlaylistOpen(false)}
          onCreate={() => setCreateOpen(true)}
        />
      )}
      <CreatePlaylistModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </>
  );
}
