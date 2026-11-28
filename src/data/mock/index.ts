import { ALBUMS } from "@/data/mock/albums";
import { ARTISTS } from "@/data/mock/artists";
import { PLAYLISTS } from "@/data/mock/playlists";
import { TRACKS } from "@/data/mock/tracks";

import type { Album, Artist, Playlist, Track } from "@/types/music";

export { ALBUMS, trackId } from "@/data/mock/albums";
export { ARTISTS } from "@/data/mock/artists";
export {
  ALBUM_BLURBS,
  CATEGORIES,
  FEATURED_ALBUM_ID,
  FEATURED_PLAYLIST_ID,
  RECENTLY_PLAYED,
} from "@/data/mock/library";
export { PLAYLISTS, getPlaylist } from "@/data/mock/playlists";
export { TRACKS, getTrack, getTracks } from "@/data/mock/tracks";

const ALBUM_INDEX = new Map(ALBUMS.map((album) => [album.id, album]));
const ARTIST_INDEX = new Map(ARTISTS.map((artist) => [artist.id, artist]));

export function getAlbum(id: string): Album | undefined {
  return ALBUM_INDEX.get(id);
}

export function getArtist(id: string): Artist | undefined {
  return ARTIST_INDEX.get(id);
}

export function albumsByArtist(artistId: string): Album[] {
  return ALBUMS.filter((album) => album.artistId === artistId).sort((a, b) => b.year - a.year);
}

/** Highest-played tracks for an artist, used on artist pages. */
export function popularTracksByArtist(artistId: string, limit = 5): Track[] {
  return TRACKS.filter((track) => track.artistId === artistId)
    .sort((a, b) => b.plays - a.plays)
    .slice(0, limit);
}

export function relatedArtists(artistId: string, limit = 4): Artist[] {
  const artist = ARTIST_INDEX.get(artistId);
  if (!artist) return [];

  return ARTISTS.filter((candidate) => candidate.id !== artistId)
    .map((candidate) => ({
      candidate,
      score: candidate.genres.filter((genre) => artist.genres.includes(genre)).length,
    }))
    .sort((a, b) => b.score - a.score || a.candidate.name.localeCompare(b.candidate.name))
    .slice(0, limit)
    .map((entry) => entry.candidate);
}

export function tracksDuration(trackIds: readonly string[]): number {
  return trackIds.reduce((total, id) => {
    const track = TRACKS.find((candidate) => candidate.id === id);
    return total + (track?.durationMs ?? 0);
  }, 0);
}

export interface SearchResults {
  tracks: Track[];
  albums: Album[];
  artists: Artist[];
  playlists: Playlist[];
}

/** Case-insensitive search across the demo catalogue. */
export function searchCatalogue(rawQuery: string): SearchResults {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return { tracks: [], albums: [], artists: [], playlists: [] };

  const artistName = (id: string) => ARTIST_INDEX.get(id)?.name.toLowerCase() ?? "";
  const albumTitle = (id: string) => ALBUM_INDEX.get(id)?.title.toLowerCase() ?? "";

  return {
    tracks: TRACKS.filter(
      (track) =>
        track.title.toLowerCase().includes(query) ||
        artistName(track.artistId).includes(query) ||
        albumTitle(track.albumId).includes(query),
    ).slice(0, 20),
    albums: ALBUMS.filter(
      (album) =>
        album.title.toLowerCase().includes(query) ||
        album.genre.toLowerCase().includes(query) ||
        artistName(album.artistId).includes(query),
    ),
    artists: ARTISTS.filter(
      (artist) =>
        artist.name.toLowerCase().includes(query) ||
        artist.genres.some((genre) => genre.toLowerCase().includes(query)),
    ),
    playlists: PLAYLISTS.filter(
      (playlist) =>
        playlist.name.toLowerCase().includes(query) ||
        playlist.description.toLowerCase().includes(query),
    ),
  };
}
