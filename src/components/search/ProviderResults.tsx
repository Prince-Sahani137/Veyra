import { useQueryClient } from "@tanstack/react-query";
import {
  Ban,
  Check,
  ChevronRight,
  Download,
  ExternalLink,
  Heart,
  Info,
  ListPlus,
  Loader2,
  MoreHorizontal,
  Play,
  RefreshCw,
  Settings2,
  User,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { DropdownMenu, type MenuItem } from "@/components/common/DropdownMenu";
import { IconButton } from "@/components/common/IconButton";
import { playable } from "@/components/search/playable";
import { AddToPlaylistModal } from "@/components/playlist/AddToPlaylistModal";
import { CreatePlaylistModal } from "@/components/playlist/CreatePlaylistModal";
import type { OnlineProviderResult, OnlineSearch } from "@/hooks/useOnlineSearch";
import { onProviderDownload } from "@/services/events";
import { providers } from "@/services/providers";
import { useDontRecommendStore } from "@/stores/dontRecommendStore";
import { useIsOnlineLiked, useOnlineLikesStore } from "@/stores/onlineLikesStore";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { TrackPropertiesModal } from "@/components/track/TrackPropertiesModal";
import { usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import type { PlayRef } from "@/types/models";
import type { ProviderAlbum, ProviderArtist, ProviderStatus, ProviderTrack } from "@/types/providers";
import { cn } from "@/utils/cn";
import { formatDuration } from "@/utils/format";

export function ProviderTrackRow({
  provider,
  track,
  index,
  contextRefs,
  contextIndex,
  albumColumn = false,
}: {
  provider: ProviderStatus;
  track: ProviderTrack;
  index: number;
  contextRefs: PlayRef[];
  contextIndex: number;
  /** Shows the album in its own column instead of after the artist. */
  albumColumn?: boolean;
}) {
  const queryClient = useQueryClient();
  const apply = usePlayerStore((state) => state.apply);
  const reportError = usePlayerStore((state) => state.reportError);
  const currentId = usePlayerStore((state) => state.snapshot.track?.id ?? null);
  const addToQueue = useLibraryStore((state) => state.addToQueue);
  const playNext = useLibraryStore((state) => state.playNext);
  const dontRecommend = useDontRecommendStore((state) => state.add);
  const navigate = useNavigate();
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const pushToast = useToastStore((state) => state.push);
  const [pending, setPending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [percent, setPercent] = useState(0);
  const [saved, setSaved] = useState<{ id: string; title: string } | null>(null);
  const [playlistTrack, setPlaylistTrack] = useState<{ id: string; title: string } | null>(null);
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const savedRef = useRef<{ id: string; title: string } | null>(null);
  const downloadRef = useRef<Promise<{ id: string; title: string }> | null>(null);
  const backendId = `${track.provider}:${track.id}`;
  const isCurrent = currentId === backendId;
  const canPlay = playable(provider, track);
  const canSave = provider.id === "ytmusic";

  useEffect(() => {
    if (!canSave) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void onProviderDownload((progress) => {
      if (progress.id !== track.id) return;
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
  }, [canSave, track.id]);

  /**
   * Saves the remote track to Veyra's library once and returns its local row.
   * Playlists and the queue only hold local tracks, so those actions call this
   * first; concurrent callers share the same in-flight download.
   */
  const ensureLocal = (): Promise<{ id: string; title: string }> => {
    if (savedRef.current) return Promise.resolve(savedRef.current);
    if (downloadRef.current) return downloadRef.current;
    setSaving(true);
    setPercent(0);
    const promise = providers
      .downloadTrack(track)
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

  const play = async () => {
    if (!canPlay || pending) return;
    setPending(true);
    try {
      apply(await providers.playRefs(contextRefs, contextIndex));
    } catch (error) {
      reportError(error);
    } finally {
      setPending(false);
    }
  };

  const download = async () => {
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

  const playNextAction = async () => {
    try {
      const local = await ensureLocal();
      await playNext(local.id);
      pushToast("Playing next");
    } catch {
      // ensureLocal or the queue store already surfaced the error.
    }
  };

  const likedOnline = useIsOnlineLiked(track.provider, track.id);
  const like = () => {
    // Metadata only: liking never waits for a download.
    const nowLiked = useOnlineLikesStore.getState().toggle(track);
    pushToast(nowLiked ? "Added to Liked Songs" : "Removed from Liked Songs");
  };

  const label = `Play ${track.title} by ${track.artist} from ${provider.name}`;
  const downloadLabel = saving
    ? `Downloading ${track.title} (${percent}%)`
    : saved
      ? `${track.title} downloaded`
      : `Download ${track.title}`;
  const items: MenuItem[] = [
    { id: "play", label: "Play", icon: <Play />, hint: "Enter", onSelect: () => void play() },
    { id: "next", label: "Play next", icon: <ListPlus />, onSelect: () => void playNextAction() },
    { id: "queue", label: "Add to queue", icon: <ListPlus />, onSelect: () => void queue() },
    { id: "like", label: likedOnline ? "Unlike" : "Like", icon: <Heart />, separatorBefore: true, onSelect: like },
    {
      id: "download",
      label: saved ? "Downloaded" : "Download",
      icon: saved ? <Check /> : <Download />,
      hint: saved ? undefined : "Ctrl+D",
      disabled: saving || Boolean(saved),
      onSelect: () => void download(),
    },
    { id: "playlist", label: "Add to playlist", icon: <ListPlus />, chevron: true, onSelect: () => void openPlaylist() },
    ...(track.artist
      ? [{ id: "artist", label: "Go to artist", icon: <User />, separatorBefore: true, onSelect: () => navigate(`/online-artist/${encodeURIComponent(track.artist)}`) }]
      : []),
    { id: "properties", label: "Properties", icon: <Info />, separatorBefore: true, onSelect: () => setPropertiesOpen(true) },
    { id: "dont-recommend", label: "Don't recommend", icon: <Ban />, onSelect: () => { dontRecommend(backendId); pushToast("We won't recommend this song"); } },
    ...(track.externalUrl
      ? [{ id: "open", label: `Open in ${provider.name}`, icon: <ExternalLink />, separatorBefore: true, href: track.externalUrl }]
      : []),
  ];

  return (
    <>
      <div
        role="listitem"
        aria-current={isCurrent ? "true" : undefined}
        onPointerEnter={() => providers.prefetchStream(track.provider, track.id)}
        onFocus={() => providers.prefetchStream(track.provider, track.id)}
        className={cn(
          "group flex min-h-[58px] items-center gap-3 rounded-[12px] px-2.5 py-1.5 transition-colors",
          "hover:bg-hover focus-within:bg-hover",
          isCurrent && "bg-nav-active",
        )}
      >
        <span
          className={cn(
            "w-5 shrink-0 text-right text-[11.5px] tabular-nums",
            isCurrent ? "text-accent" : "text-ink-3",
          )}
        >
          {String(index).padStart(2, "0")}
        </span>
        {canPlay ? (
          <button
            type="button"
            aria-label={label}
            disabled={pending}
            onClick={() => void play()}
            className="relative h-10 w-10 shrink-0 overflow-hidden rounded-[8px] disabled:cursor-not-allowed"
          >
            <Artwork src={track.artworkUrl} alt="" className="h-full w-full" />
            <span
              className={cn(
                "absolute inset-0 grid place-items-center bg-black/55 text-white transition-opacity",
                isCurrent || pending ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
              )}
              aria-hidden
            >
              {pending ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} fill="currentColor" className="translate-x-[1px]" />}
            </span>
          </button>
        ) : (
          <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded-[8px]" aria-hidden>
            <Artwork src={track.artworkUrl} alt="" className="h-full w-full" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void play()}
              disabled={!canPlay || pending}
              title={canPlay ? undefined : "This track has no licensed stream Veyra can play."}
              className="max-w-full truncate text-left text-[13px] text-ink hover:underline disabled:cursor-not-allowed disabled:text-ink-2 disabled:no-underline"
            >
              {track.title}
            </button>
            {pending && <Loader2 size={12} className="shrink-0 animate-spin text-ink-3" aria-hidden />}
          </p>
          <p className="truncate text-[11.5px] text-ink-3">
            {track.artist}
            {!albumColumn && track.album ? ` · ${track.album}` : ""}
          </p>
          {track.license && (
            <p className="truncate text-[10.5px] text-ink-3" title={track.license.attribution}>
              <a
                href={track.license.url}
                target="_blank"
                rel="noreferrer noopener"
                className="underline decoration-white/20 underline-offset-2 hover:text-ink-2"
              >
                {track.license.name}
              </a>
              <span className="text-ink-3/80"> · {track.license.attribution}</span>
            </p>
          )}
        </div>
        {albumColumn && (
          <span className="hidden w-[30%] shrink-0 truncate text-[12px] text-ink-3 md:block">{track.album ?? ""}</span>
        )}
        <span className="hidden w-10 shrink-0 text-right text-[11.5px] tabular-nums text-ink-3 sm:block">
          {track.durationMs > 0 ? formatDuration(track.durationMs) : "—"}
        </span>
        {canSave ? (
          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
            <IconButton
              label={
                saving
                  ? `Saving ${track.title} (${percent}%)`
                  : `Add ${track.title} to a playlist`
              }
              icon={
                saving ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden />
                ) : (
                  <ListPlus size={14} />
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
                  <Loader2 size={14} className="animate-spin" aria-hidden />
                ) : saved ? (
                  <Check size={14} aria-hidden />
                ) : (
                  <Download size={14} aria-hidden />
                )
              }
              size="sm"
              disabled={saving || Boolean(saved)}
              onClick={() => void download()}
              className={saved ? "text-accent" : undefined}
            />
            <DropdownMenu
              align="end"
              items={items}
              trigger={(props) => (
                <IconButton
                  {...props}
                  label={`More options for ${track.title}`}
                  icon={<MoreHorizontal size={16} />}
                  size="sm"
                  tooltip={false}
                />
              )}
            />
          </div>
        ) : provider.capabilities.streamAudio ? (
          <span className="w-7 shrink-0" aria-hidden />
        ) : track.externalUrl ? (
          <a
            href={track.externalUrl}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={`Open ${track.title} in ${provider.name}`}
            title={`Open in ${provider.name}`}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-ink-3 transition-colors hover:bg-hover hover:text-ink"
          >
            <ExternalLink size={14} aria-hidden />
          </a>
        ) : (
          <span className="w-7 shrink-0" aria-hidden />
        )}
      </div>
      {canSave && playlistTrack && (
        <AddToPlaylistModal
          open={playlistOpen}
          trackId={playlistTrack.id}
          trackTitle={playlistTrack.title}
          onClose={() => setPlaylistOpen(false)}
          onCreate={() => setCreateOpen(true)}
        />
      )}
      {canSave && <CreatePlaylistModal open={createOpen} onClose={() => setCreateOpen(false)} />}
      {propertiesOpen && (
        <TrackPropertiesModal
          open
          title={track.title}
          onClose={() => setPropertiesOpen(false)}
          properties={[
            { label: "Title", value: track.title },
            { label: "Artist", value: track.artist },
            { label: "Album", value: track.album },
            { label: "Duration", value: track.durationMs > 0 ? formatDuration(track.durationMs) : null },
            { label: "Source", value: provider.name },
            { label: "Track ID", value: backendId },
            { label: "Link", value: track.externalUrl },
          ]}
        />
      )}
    </>
  );
}

function ProviderError({ entry }: { entry: OnlineProviderResult }) {
  const queryClient = useQueryClient();
  const error = entry.error;
  if (!error) return null;
  const needsSetup = error.code === "UNAUTHORIZED" || error.code === "UNSUPPORTED";
  return (
    <div className="rounded-[12px] border border-line bg-surface px-3 py-2.5 text-[11.5px] text-ink-3">
      <p className="text-ink-2">{error.message}</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {needsSetup && (
          <Link
            to="/settings"
            className="inline-flex items-center gap-1.5 rounded-[8px] border border-line px-2.5 py-1 text-[11px] text-ink-2 hover:bg-hover hover:text-ink"
          >
            <Settings2 size={12} aria-hidden />
            Provider settings
          </Link>
        )}
        <button
          type="button"
          onClick={() =>
            void queryClient.invalidateQueries({
              queryKey: ["provider-search", entry.provider.id],
            })
          }
          className="inline-flex items-center gap-1.5 rounded-[8px] border border-line px-2.5 py-1 text-[11px] text-ink-2 hover:bg-hover hover:text-ink"
        >
          <RefreshCw size={12} aria-hidden />
          Try again
        </button>
      </div>
    </div>
  );
}

const sectionTitle = "mb-3 text-[15px] font-semibold text-ink";

/** Best match: the first artist, as a wide card that opens their page. */
function TopResult({ artist }: { artist: ProviderArtist }) {
  return (
    <section className="mb-8" aria-label="Top result">
      <h3 className={sectionTitle}>Top Result</h3>
      <Link
        to={`/online-artist/${encodeURIComponent(artist.name)}`}
        state={{ imageUrl: artist.imageUrl }}
        aria-label={`Show songs by ${artist.name}`}
        className="group flex items-center gap-4 rounded-[14px] border border-line bg-surface px-4 py-3 transition-colors hover:bg-hover"
      >
        <Artwork src={artist.imageUrl} alt="" className="h-14 w-14 shrink-0 rounded-full" />
        <div className="min-w-0 flex-1">
          <span className="inline-block rounded-full bg-nav-active px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.1em] text-ink-2">Artists</span>
          <p className="mt-1 truncate text-[15px] font-semibold text-ink">{artist.name}</p>
        </div>
        <ChevronRight size={18} className="shrink-0 text-ink-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
      </Link>
    </section>
  );
}

function OnlineAlbums({ albums }: { albums: ProviderAlbum[] }) {
  if (albums.length === 0) return null;
  const search = (text: string) => `/search?q=${encodeURIComponent(text)}`;
  return (
    <section className="mb-8">
      <h3 className={sectionTitle}>Albums</h3>
      <ul className="flex gap-4 overflow-x-auto pb-2" aria-label="Albums">
        {albums.map((album) => (
          <li key={album.id} className="w-[132px] shrink-0">
            <Link to={search(`${album.title} ${album.artist}`)} className="group block" aria-label={`Search songs from ${album.title}`}>
              <Artwork src={album.artworkUrl} alt="" className="h-[132px] w-[132px] rounded-[14px]" />
              <span className="mt-2 block truncate text-[12.5px] font-semibold text-ink group-hover:underline">{album.title}</span>
              <span className="block truncate text-[11.5px] text-ink-3">{album.artist}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function OnlineArtists({ artists }: { artists: ProviderArtist[] }) {
  if (artists.length === 0) return null;
  return (
    <section className="mb-8">
      <h3 className={sectionTitle}>Artists</h3>
      <ul className="flex gap-5 overflow-x-auto pb-2" aria-label="Artists">
        {artists.map((artist) => (
          <li key={artist.id} className="w-[104px] shrink-0">
            <Link to={`/online-artist/${encodeURIComponent(artist.name)}`} state={{ imageUrl: artist.imageUrl }} className="group block text-center" aria-label={`Show songs by ${artist.name}`}>
              <Artwork src={artist.imageUrl} alt="" className="mx-auto h-[96px] w-[96px] rounded-full" />
              <span className="mt-2 block truncate text-[12.5px] font-semibold text-ink group-hover:underline">{artist.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const INITIAL_SONGS = 5;

function ProviderSongs({ entry, playableRefs, playableIndex }: { entry: OnlineProviderResult; playableRefs: PlayRef[]; playableIndex: Map<string, number> }) {
  const [all, setAll] = useState(false);
  if (entry.tracks.length === 0) return null;
  const shown = all ? entry.tracks : entry.tracks.slice(0, INITIAL_SONGS);
  return (
    <section className="mb-8">
      <h3 className={sectionTitle}>Songs</h3>
      <div className="mb-1 flex h-8 items-center gap-3 border-b border-line px-2.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-3">
        <span className="w-5" aria-hidden />
        <span className="w-10" aria-hidden />
        <span className="min-w-0 flex-1">Title</span>
        <span className="hidden w-[30%] md:block">Album</span>
        <span className="hidden w-10 text-right sm:block">Duration</span>
        <span className={entry.provider.id === "ytmusic" ? "w-[110px]" : "w-7"} aria-hidden />
      </div>
      <div role="list">
        {shown.map((track, position) => (
          <ProviderTrackRow
            key={`${track.provider}-${track.id}`}
            provider={entry.provider}
            track={track}
            index={position + 1}
            albumColumn
            contextRefs={playableRefs}
            contextIndex={playableIndex.get(`${track.provider}:${track.id}`) ?? 0}
          />
        ))}
      </div>
      {entry.tracks.length > INITIAL_SONGS && (
        <button type="button" onClick={() => setAll((value) => !value)} className="mt-2 rounded-full px-3 py-1.5 text-[12px] text-ink-2 hover:bg-hover hover:text-ink">
          {all ? "Show fewer songs" : `Show all ${entry.tracks.length} songs`}
        </button>
      )}
    </section>
  );
}

/**
 * Online results, grouped by provider. Renders nothing until a provider is
 * connected, so a fresh install never looks broken or nags.
 */
export function ProviderResults({ online }: { online: OnlineSearch }) {
  if (!online.ready || !online.hasConnectedProviders) return null;

  const visible = online.entries.filter(
    (entry) =>
      entry.isPending ||
      entry.error ||
      entry.tracks.length > 0 ||
      (entry.artists?.length ?? 0) > 0 ||
      (entry.albums?.length ?? 0) > 0,
  );
  if (visible.length === 0) return null;

  // Row clicks play the whole playable result list (in visual order), so
  // Jamendo and the opt-in YouTube Music results advance like a queue.
  const playableRefs: { kind: "provider"; track: ProviderTrack }[] = online.entries.flatMap((entry) =>
    entry.tracks
      .filter((track) => playable(entry.provider, track))
      .map((track) => ({ kind: "provider" as const, track })),
  );
  const playableIndex = new Map(
    playableRefs.map((ref, position) => [`${ref.track.provider}:${ref.track.id}`, position]),
  );

  return (
    <div aria-label="Online results">
      {visible.map((entry) => (
        <section key={entry.provider.id} className="mb-10">
          {entry.error ? (
            <ProviderError entry={entry} />
          ) : entry.isPending ? (
            <p role="status" className="flex px-2.5 py-3 text-ink-3">
              <Loader2 size={16} className="animate-spin" aria-hidden />
              <span className="sr-only">Loading results</span>
            </p>
          ) : (
            <>
              {(entry.artists?.length ?? 0) > 0 && <TopResult artist={entry.artists![0]!} />}
              <ProviderSongs entry={entry} playableRefs={playableRefs} playableIndex={playableIndex} />
              <OnlineAlbums albums={entry.albums ?? []} />
              <OnlineArtists artists={entry.artists ?? []} />
            </>
          )}
        </section>
      ))}
    </div>
  );
}
