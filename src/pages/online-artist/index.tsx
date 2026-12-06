import { useQuery } from "@tanstack/react-query";
import { Heart, Loader2, Users } from "lucide-react";
import { Link, useLocation, useParams } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { EmptyState } from "@/components/common/EmptyState";
import { ProviderTrackRow } from "@/components/search/ProviderResults";
import { playable } from "@/components/search/playable";
import { ARTIST_RESULT_LIMIT } from "@/hooks/useOnlineSearch";
import { providers } from "@/services/providers";
import { useFavoriteArtistsStore } from "@/stores/favoriteArtistsStore";
import { usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import type { ProviderStatus, ProviderTrack } from "@/types/providers";

const norm = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Every song yt-dlp / YouTube Music returns for one artist, played as a queue. */
export function OnlineArtistPage() {
  const { name = "" } = useParams();
  let artist = name;
  try { artist = decodeURIComponent(name); } catch { /* keep raw */ }
  const imageUrl = (useLocation().state as { imageUrl?: string | null } | null)?.imageUrl ?? null;
  const apply = usePlayerStore((state) => state.apply);
  const reportError = usePlayerStore((state) => state.reportError);
  const favorite = useFavoriteArtistsStore((state) => state.artists.some((entry) => entry.name.toLowerCase() === artist.trim().toLowerCase()));
  const toggleFavorite = useFavoriteArtistsStore((state) => state.toggle);
  const pushToast = useToastStore((state) => state.push);

  const songs = useQuery({
    queryKey: ["online-artist", artist],
    enabled: Boolean(artist),
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<{ provider: ProviderStatus; tracks: ProviderTrack[] } | null> => {
      const overview = await providers.overview();
      const provider = overview.providers.find((entry) => entry.id === "ytmusic" && entry.connected);
      if (!provider) return null;
      const found = await providers.search(provider.id, artist, { tracks: true, albums: false, artists: false }, ARTIST_RESULT_LIMIT);
      let tracks = found.tracks;
      try {
        const enriched = await providers.enrichTracks(provider.id, tracks);
        if (enriched.length === tracks.length) tracks = enriched;
      } catch { /* fast rows are still playable */ }
      const wanted = norm(artist);
      // Songs credited to the artist come first; the rest are close matches.
      const own = tracks.filter((track) => norm(track.artist).includes(wanted));
      const rest = tracks.filter((track) => !own.includes(track));
      return { provider, tracks: [...own, ...rest] };
    },
  });

  if (songs.isPending) return <p role="status" className="flex py-16 text-ink-3"><Loader2 size={18} className="animate-spin" aria-hidden /><span className="sr-only">Loading songs</span></p>;
  if (songs.isError || !songs.data || songs.data.tracks.length === 0) {
    return <EmptyState icon={Users} title={artist} description={songs.isError ? "Could not load this artist's songs." : "No songs found for this artist."} action={<Link to="/search" className="rounded-[10px] border border-line px-4 py-2 text-[12px] text-ink">Back to search</Link>} />;
  }

  const { provider, tracks } = songs.data;
  const refs = tracks.filter((track) => playable(provider, track)).map((track) => ({ kind: "provider" as const, track }));
  const indexOf = new Map(refs.map((ref, position) => [`${ref.track.provider}:${ref.track.id}`, position]));
  const playAll = async () => { try { apply(await providers.playRefs(refs, 0)); } catch (error) { reportError(error); } };

  return (
    <div>
      <header className="mb-6 flex flex-wrap items-end gap-5">
        <Artwork src={imageUrl ?? tracks[0]?.artworkUrl} alt={`${artist} portrait`} priority className="h-[152px] w-[152px] shrink-0 rounded-full" />
        <div className="min-w-0 pb-1">
          <p className="t-micro text-ink-3">Artist</p>
          <h1 className="mt-1 truncate text-[28px] font-semibold leading-tight tracking-[-0.02em] text-ink">{artist}</h1>
          <p className="mt-1 text-[12px] text-ink-3">{tracks.length} songs</p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void playAll()} disabled={refs.length === 0} className="inline-flex h-8 items-center rounded-full bg-accent px-4 text-[12px] font-medium text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-50">Play all</button>
            <button
              type="button"
              aria-pressed={favorite}
              onClick={() => pushToast(toggleFavorite(artist, imageUrl ?? tracks[0]?.artworkUrl ?? null) ? `${artist} added to favourite artists` : `${artist} removed from favourite artists`)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-[12px] text-ink transition-colors hover:bg-hover"
            >
              <Heart size={13} fill={favorite ? "currentColor" : "none"} aria-hidden />
              {favorite ? "Favourite artist" : "Add to favourite artists"}
            </button>
          </div>
        </div>
      </header>
      <div role="list">
        {tracks.map((track, position) => (
          <ProviderTrackRow key={`${track.provider}-${track.id}`} provider={provider} track={track} index={position + 1} contextRefs={refs} contextIndex={indexOf.get(`${track.provider}:${track.id}`) ?? 0} />
        ))}
      </div>
    </div>
  );
}
