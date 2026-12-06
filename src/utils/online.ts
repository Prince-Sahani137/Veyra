import type { PlayHistoryEntry } from "@/types/library";
import type { PlayRef, TrackSummary } from "@/types/models";
import type { ProviderId, ProviderTrack } from "@/types/providers";
import type { RecommendedTrack } from "@/types/recommend";

/** The provider track behind a player summary (ids look like `ytmusic:abc`). */
export function summaryToProviderTrack(track: TrackSummary): ProviderTrack {
  const prefix = `${track.provider}:`;
  const id = track.id.startsWith(prefix) ? track.id.slice(prefix.length) : track.id;
  return {
    provider: track.provider as ProviderId,
    id,
    title: track.title,
    artist: track.artist,
    album: track.album,
    durationMs: track.durationMs,
    artworkUrl: track.artworkUrl,
    streamUrl: null,
    externalUrl: track.provider === "ytmusic" ? `https://www.youtube.com/watch?v=${id}` : null,
    license: null,
  };
}

export function providerToRecommended(track: ProviderTrack): RecommendedTrack {
  return {
    id: `${track.provider}:${track.id}`,
    title: track.title,
    artist: track.artist,
    album: track.album,
    durationMs: track.durationMs,
    artworkUrl: track.artworkUrl,
    provider: track.provider,
    isLocal: false,
    reference: { kind: "provider", track },
  };
}

export function parsePlayRef(raw: string | null | undefined): PlayRef | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as PlayRef | null;
    return value && (value.kind === "local" || value.kind === "provider") ? value : null;
  } catch {
    return null;
  }
}

/**
 * Newest-first unique songs from play history, local and online alike.
 * Online rows replay through the `PlayRef` the engine stored with them.
 */
export function playedRecommended(
  entries: readonly PlayHistoryEntry[],
  limit: number,
  fromLocal: (track: NonNullable<PlayHistoryEntry["track"]>) => RecommendedTrack,
): RecommendedTrack[] {
  const seen = new Set<string>();
  const out: RecommendedTrack[] = [];
  for (const entry of entries) {
    const key = entry.trackId ?? entry.sourceId ?? `${entry.title}|${entry.artist}`;
    if (seen.has(key)) continue;
    let item: RecommendedTrack | null = null;
    if (entry.track) item = fromLocal(entry.track);
    else {
      const ref = parsePlayRef(entry.playRef);
      if (ref?.kind === "provider") item = providerToRecommended(ref.track);
    }
    if (!item) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}
