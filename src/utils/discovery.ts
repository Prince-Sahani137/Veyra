import type { LibraryTrack } from "@/types/library";
import type { PlayRef, TrackSummary } from "@/types/models";
import type { RecommendedTrack, Shelf } from "@/types/recommend";
import type { HomeMix } from "@/utils/home";
import { parseTimestampMs } from "@/utils/format";

/** Lower-cases and strips "(feat. …)", "[Remastered]" and punctuation. */
function clean(value: string): string {
  return value
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Identity used to tell whether an online suggestion is already in the library. */
export function trackKey(title: string, artist: string): string {
  return `${clean(artist)}|${clean(title)}`;
}

export function artistKey(artist: string): string {
  return clean(artist);
}

export function libraryKeySet(tracks: readonly LibraryTrack[]): Set<string> {
  return new Set(tracks.map((track) => trackKey(track.title, track.artist)));
}

export function libraryArtistSet(tracks: readonly LibraryTrack[]): Set<string> {
  return new Set(tracks.map((track) => artistKey(track.artist)));
}

export function localToRecommended(track: LibraryTrack): RecommendedTrack {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album || null,
    durationMs: track.durationMs,
    artworkUrl: track.artworkUrl,
    provider: "local",
    isLocal: true,
    reference: { kind: "local", trackId: track.id },
  };
}

export const refsOf = (tracks: readonly RecommendedTrack[]): PlayRef[] =>
  tracks.map((track) => track.reference);

export function isHidden(track: RecommendedTrack, hidden: readonly string[]): boolean {
  return hidden.includes(track.id) || hidden.includes(`${track.provider}:${track.id}`);
}

export function visibleTracks(shelf: Shelf, hidden: readonly string[]): RecommendedTrack[] {
  return shelf.tracks.filter((track) => !isHidden(track, hidden));
}

export function isCurrentTrack(summary: TrackSummary | null, track: RecommendedTrack): boolean {
  if (!summary) return false;
  if (track.reference.kind === "local") return summary.id === track.reference.trackId;
  return summary.id === track.reference.track.id && summary.provider === track.provider;
}

export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    const held = copy[index] as T;
    copy[index] = copy[other] as T;
    copy[other] = held;
  }
  return copy;
}

/**
 * Online suggestions that are not in the library yet, in shelf order and
 * without duplicates. This is what "new music" means on Home and Discover.
 */
export function freshTracks(
  shelves: readonly Shelf[],
  owned: ReadonlySet<string>,
  hidden: readonly string[],
): RecommendedTrack[] {
  const seen = new Set<string>();
  const fresh: RecommendedTrack[] = [];
  for (const shelf of shelves) {
    for (const track of shelf.tracks) {
      if (track.isLocal || isHidden(track, hidden)) continue;
      const key = trackKey(track.title, track.artist);
      if (owned.has(key) || seen.has(key)) continue;
      seen.add(key);
      fresh.push(track);
    }
  }
  return fresh;
}

export interface HeroPool {
  label: string;
  tracks: RecommendedTrack[];
  online: boolean;
}

const HERO_KIND_ORDER = ["quick-picks", "daily-mix", "because", "explore-mix", "sound"];

/** The shelf that fronts Home: YouTube Music's own mix first, then the local engine's. */
export function pickHeroPool(shelves: readonly Shelf[], hidden: readonly string[]): HeroPool | null {
  const rank = (shelf: Shelf): number => {
    if (shelf.key.startsWith("yt-")) return 0;
    const index = HERO_KIND_ORDER.indexOf(shelf.kind);
    return index === -1 ? HERO_KIND_ORDER.length + 1 : index + 1;
  };
  const ordered = shelves
    .filter((shelf) => shelf.albums.length === 0)
    .map((shelf, position) => ({ shelf, position }))
    .sort((a, b) => rank(a.shelf) - rank(b.shelf) || a.position - b.position);
  for (const { shelf } of ordered) {
    const tracks = visibleTracks(shelf, hidden);
    if (tracks.length < 4) continue;
    const online = tracks.some((track) => !track.isLocal);
    return {
      tracks,
      online,
      label: online && shelf.key.startsWith("yt-")
        ? "For you · YouTube Music mix"
        : `For you · ${shelf.title}`,
    };
  }
  return null;
}

export interface MixItem {
  key: string;
  title: string;
  artworkUrl: string | null;
  refs: PlayRef[];
}

const isMix = (item: MixItem | null): item is MixItem => item !== null;

/**
 * Up to three mixes for "Made For You": two daily mixes, then a Discovery Mix
 * built from songs that are new to the listener. Gaps fall back to explore
 * mixes and finally to genre mixes built from the library.
 */
export function buildMixItems(
  shelves: readonly Shelf[],
  fresh: readonly RecommendedTrack[],
  localMixes: readonly HomeMix[],
  hidden: readonly string[],
  limit = 3,
): MixItem[] {
  const fromShelf = (shelf: Shelf): MixItem | null => {
    const tracks = visibleTracks(shelf, hidden);
    if (tracks.length === 0) return null;
    return {
      key: shelf.key,
      title: shelf.title,
      artworkUrl: tracks.find((track) => track.artworkUrl)?.artworkUrl ?? null,
      refs: refsOf(tracks),
    };
  };
  const daily = shelves.filter((shelf) => shelf.kind === "daily-mix").map(fromShelf).filter(isMix);
  const explore = shelves.filter((shelf) => shelf.kind === "explore-mix").map(fromShelf).filter(isMix);

  const items: MixItem[] = daily.slice(0, 2);
  if (fresh.length >= 4) {
    const pool = fresh.slice(0, 30);
    items.push({
      key: "discovery-mix",
      title: "Discovery Mix",
      artworkUrl: pool.find((track) => track.artworkUrl)?.artworkUrl ?? null,
      refs: refsOf(pool),
    });
  }
  for (const extra of [...daily.slice(2), ...explore]) {
    if (items.length >= limit) break;
    items.push(extra);
  }
  for (const mix of localMixes) {
    if (items.length >= limit) break;
    items.push({
      key: mix.id,
      title: mix.title,
      artworkUrl: mix.artworkUrls.find((url) => url) ?? null,
      refs: mix.trackIds.map((trackId): PlayRef => ({ kind: "local", trackId })),
    });
  }
  return items.slice(0, limit);
}

export interface NewArtist {
  name: string;
  artworkUrl: string | null;
}

/** Artists behind the new songs who are not in the library, most suggested first. */
export function newArtists(
  fresh: readonly RecommendedTrack[],
  libraryArtists: ReadonlySet<string>,
  limit = 8,
): NewArtist[] {
  const found = new Map<string, NewArtist & { count: number }>();
  for (const track of fresh) {
    const name = track.artist.trim();
    const key = artistKey(name);
    if (!key || libraryArtists.has(key)) continue;
    const entry = found.get(key);
    if (entry) {
      entry.count += 1;
      entry.artworkUrl ??= track.artworkUrl;
    } else {
      found.set(key, { name, artworkUrl: track.artworkUrl, count: 1 });
    }
  }
  return [...found.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map(({ name, artworkUrl }) => ({ name, artworkUrl }));
}

const FORGOTTEN_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

/** Tracks played a lot that have not been heard for a month. */
export function forgottenFavorites(
  tracks: readonly LibraryTrack[],
  now: number = Date.now(),
  limit = 12,
): LibraryTrack[] {
  return tracks
    .filter((track) => {
      if (track.playCount < 2) return false;
      const last = track.lastPlayedAt ? parseTimestampMs(track.lastPlayedAt) : Number.NaN;
      return Number.isNaN(last) || now - last > FORGOTTEN_AFTER_MS;
    })
    .sort((a, b) => b.playCount - a.playCount || a.title.localeCompare(b.title))
    .slice(0, limit);
}

/** Library tracks that have never been played, newest additions first. */
export function neverPlayed(tracks: readonly LibraryTrack[], limit = 12): LibraryTrack[] {
  return tracks
    .filter((track) => track.playCount === 0)
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt) || a.title.localeCompare(b.title))
    .slice(0, limit);
}
