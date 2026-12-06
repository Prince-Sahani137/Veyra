import type {
  AlbumSummary,
  ArtistSummary,
  LibraryTrack,
  PlayHistoryEntry,
} from "@/types/library";

export interface GenreTaste {
  genre: string;
  trackCount: number;
  score: number;
}

export interface ArtistTaste {
  artist: string;
  trackCount: number;
  score: number;
}

export interface BecauseYouListen {
  artist: string;
  tracks: LibraryTrack[];
}

export interface HomeMix {
  id: string;
  title: string;
  description: string;
  trackIds: string[];
  artworkUrls: string[];
}

/**
 * One mild weight per track plus real listening. Lifetime play counts are
 * logarithmic so one very old favourite cannot drown out recent habits.
 */
function trackWeights(
  tracks: readonly LibraryTrack[],
  history: readonly PlayHistoryEntry[],
): Map<string, number> {
  const plays = new Map<string, number>();
  for (const entry of history) {
    if (!entry.trackId) continue;
    plays.set(entry.trackId, (plays.get(entry.trackId) ?? 0) + 1);
  }
  const weights = new Map<string, number>();
  for (const track of tracks) {
    weights.set(track.id, 1 + (plays.get(track.id) ?? 0) * 6 + Math.log2(1 + track.playCount));
  }
  return weights;
}

/** Tags that say nothing about taste; providers often write these instead of a genre. */
const GENERIC_GENRES = new Set([
  "music",
  "misc",
  "miscellaneous",
  "other",
  "unknown",
  "none",
  "various",
]);

export function topGenres(
  tracks: readonly LibraryTrack[],
  history: readonly PlayHistoryEntry[],
  limit = 6,
): GenreTaste[] {
  const weights = trackWeights(tracks, history);
  const genres = new Map<string, GenreTaste>();
  for (const track of tracks) {
    const genre = track.genre?.trim();
    if (!genre || GENERIC_GENRES.has(genre.toLowerCase())) continue;
    const key = genre.toLowerCase();
    const entry = genres.get(key) ?? { genre, trackCount: 0, score: 0 };
    entry.trackCount += 1;
    entry.score += weights.get(track.id) ?? 1;
    genres.set(key, entry);
  }
  return [...genres.values()]
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.trackCount - a.trackCount ||
        a.genre.localeCompare(b.genre),
    )
    .slice(0, limit);
}

export function topArtists(
  tracks: readonly LibraryTrack[],
  history: readonly PlayHistoryEntry[],
  limit = 6,
): ArtistTaste[] {
  const weights = trackWeights(tracks, history);
  const artists = new Map<string, ArtistTaste>();
  for (const track of tracks) {
    const artist = track.artist.trim();
    if (!artist || artist.toLowerCase() === "unknown artist") continue;
    const key = artist.toLowerCase();
    const entry = artists.get(key) ?? { artist, trackCount: 0, score: 0 };
    entry.trackCount += 1;
    entry.score += weights.get(track.id) ?? 1;
    artists.set(key, entry);
  }
  return [...artists.values()]
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.trackCount - a.trackCount ||
        a.artist.localeCompare(b.artist),
    )
    .slice(0, limit);
}

/** Songs that lean into the listener's strongest artist and genre. */
export function madeForYou(
  tracks: readonly LibraryTrack[],
  history: readonly PlayHistoryEntry[],
  limit = 8,
): LibraryTrack[] {
  const weights = trackWeights(tracks, history);
  const artist = topArtists(tracks, history, 1)[0]?.artist ?? null;
  const genre = topGenres(tracks, history, 1)[0]?.genre.toLowerCase() ?? null;
  const score = (track: LibraryTrack): number =>
    Math.log2(1 + (weights.get(track.id) ?? 1)) +
    (artist && track.artist === artist ? 4 : 0) +
    (genre && track.genre?.toLowerCase() === genre ? 2.5 : 0);
  return [...tracks]
    .sort((a, b) => score(b) - score(a) || a.title.localeCompare(b.title))
    .slice(0, limit);
}

function hash(text: string): number {
  let value = 2_166_136_261;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16_777_619);
  }
  return value >>> 0;
}

/**
 * Daily rotation: deterministic for the same day, different tomorrow, and
 * gently biased towards the genres and artists the listener already favours.
 */
export function quickPicks(
  tracks: readonly LibraryTrack[],
  history: readonly PlayHistoryEntry[],
  exclude: ReadonlySet<string>,
  limit = 6,
  date: Date = new Date(),
): LibraryTrack[] {
  if (tracks.length === 0) return [];
  const day = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
  const genres = new Set(topGenres(tracks, history, 3).map((entry) => entry.genre.toLowerCase()));
  const artists = new Set(topArtists(tracks, history, 3).map((entry) => entry.artist));
  const remaining = tracks.filter((track) => !exclude.has(track.id));
  const source = remaining.length > 0 ? remaining : tracks;
  const score = (track: LibraryTrack): number =>
    hash(`${day}:${track.id}`) / 0xffff_ffff +
    (track.genre && genres.has(track.genre.toLowerCase()) ? 0.08 : 0) +
    (artists.has(track.artist) ? 0.12 : 0);
  return [...source]
    .sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

/** Starts with the top artist, then fills out the same genre. */
export function becauseYouListen(
  tracks: readonly LibraryTrack[],
  history: readonly PlayHistoryEntry[],
  limit = 8,
): BecauseYouListen | null {
  const top = topArtists(tracks, history, 1)[0];
  if (!top) return null;
  const artistTracks = tracks
    .filter((track) => track.artist === top.artist)
    .sort((a, b) => b.playCount - a.playCount || a.title.localeCompare(b.title));
  const result = [...artistTracks];
  const seen = new Set(result.map((track) => track.id));
  const genre = topGenres(artistTracks, [], 1)[0]?.genre.toLowerCase();
  if (genre) {
    const peers = tracks
      .filter(
        (track) =>
          track.genre?.toLowerCase() === genre && track.artist !== top.artist,
      )
      .sort((a, b) => b.playCount - a.playCount || a.title.localeCompare(b.title));
    for (const track of peers) {
      if (result.length >= limit) break;
      if (seen.has(track.id)) continue;
      seen.add(track.id);
      result.push(track);
    }
  }
  for (const track of tracks) {
    if (result.length >= limit) break;
    if (seen.has(track.id)) continue;
    seen.add(track.id);
    result.push(track);
  }
  return { artist: top.artist, tracks: result.slice(0, limit) };
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Genre mixes from the strongest parts of the library, falling back to one
 * library mix when the catalogue has no usable genre tags.
 */
export function buildMixes(
  tracks: readonly LibraryTrack[],
  history: readonly PlayHistoryEntry[],
  limit = 4,
): HomeMix[] {
  const weights = trackWeights(tracks, history);
  const ordered = (list: readonly LibraryTrack[]): LibraryTrack[] =>
    [...list]
      .sort(
        (a, b) =>
          (weights.get(b.id) ?? 1) - (weights.get(a.id) ?? 1) ||
          a.title.localeCompare(b.title),
      )
      .slice(0, 40);
  const artwork = (list: readonly LibraryTrack[]): string[] =>
    list.flatMap((track) => (track.artworkUrl ? [track.artworkUrl] : [])).slice(0, 4);

  const mixes: HomeMix[] = [];
  for (const taste of topGenres(tracks, history, 8)) {
    if (mixes.length >= limit) break;
    if (taste.trackCount < 3) continue;
    const list = ordered(
      tracks.filter(
        (track) => track.genre?.toLowerCase() === taste.genre.toLowerCase(),
      ),
    );
    mixes.push({
      id: `mix-${slug(taste.genre)}`,
      title: `${taste.genre} mix`,
      description: `${list.length} songs in your ${taste.genre.toLowerCase()} rotation`,
      trackIds: list.map((track) => track.id),
      artworkUrls: artwork(list),
    });
  }

  // Libraries downloaded from streaming providers often carry no genre tag,
  // so fill the rail with artist mixes instead of leaving it empty.
  for (const taste of topArtists(tracks, history, 12)) {
    if (mixes.length >= limit) break;
    if (taste.trackCount < 3) continue;
    if (taste.artist.toLowerCase() === "unknown artist") continue;
    const list = ordered(tracks.filter((track) => track.artist === taste.artist));
    mixes.push({
      id: `mix-artist-${slug(taste.artist)}`,
      title: `${taste.artist} mix`,
      description: `${list.length} songs from an artist you play often`,
      trackIds: list.map((track) => track.id),
      artworkUrls: artwork(list),
    });
  }

  if (mixes.length === 0 && tracks.length > 0) {
    const list = ordered(tracks);
    mixes.push({
      id: "mix-library",
      title: "Your library mix",
      description: `${list.length} songs from your collection`,
      trackIds: list.map((track) => track.id),
      artworkUrls: artwork(list),
    });
  }
  return mixes;
}

/** Albums ranked by how much their tracks are played and their genre fit. */
export function recommendAlbums(
  albums: readonly AlbumSummary[],
  tracks: readonly LibraryTrack[],
  history: readonly PlayHistoryEntry[],
  limit = 6,
): AlbumSummary[] {
  const weights = trackWeights(tracks, history);
  const genres = new Set(topGenres(tracks, history, 3).map((entry) => entry.genre.toLowerCase()));
  const scores = new Map<string, number>();
  for (const track of tracks) {
    const key = `${track.albumArtist}\u0000${track.album}`;
    scores.set(
      key,
      (scores.get(key) ?? 0) + Math.log2(1 + (weights.get(track.id) ?? 1)),
    );
  }
  const score = (album: AlbumSummary): number =>
    (scores.get(`${album.artist}\u0000${album.title}`) ?? 0) +
    (album.genre && genres.has(album.genre.toLowerCase()) ? 1.5 : 0);
  return [...albums]
    .sort(
      (a, b) =>
        score(b) - score(a) ||
        b.addedAt.localeCompare(a.addedAt) ||
        a.title.localeCompare(b.title),
    )
    .slice(0, limit);
}

/** Artists ordered by listening weight, then catalogue size. */
export function recommendArtists(
  artists: readonly ArtistSummary[],
  tracks: readonly LibraryTrack[],
  history: readonly PlayHistoryEntry[],
  limit = 6,
): ArtistSummary[] {
  const taste = new Map(
    topArtists(tracks, history, 10_000).map((entry) => [entry.artist, entry.score]),
  );
  return [...artists]
    .sort(
      (a, b) =>
        (taste.get(b.name) ?? 0) - (taste.get(a.name) ?? 0) ||
        b.trackCount - a.trackCount ||
        a.name.localeCompare(b.name),
    )
    .slice(0, limit);
}
