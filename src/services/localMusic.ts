import type { AlbumSummary, ArtistSummary, LibraryTrack } from "@/types/library";

export function artistId(name: string): string { return `local-artist:${name}`; }
export function albumId(artist: string, album: string): string { return `local-album:${artist}:${album}`; }
export interface LocalCatalogue { tracks: LibraryTrack[]; artists: ArtistSummary[]; albums: AlbumSummary[]; byId: Map<string, LibraryTrack>; }

/** Native DTOs stay native through every view; there is no mock-view-model conversion. */
export function localCatalogue(tracks: LibraryTrack[]): LocalCatalogue {
  const artists = new Map<string, ArtistSummary>();
  const albums = new Map<string, AlbumSummary>();
  const byId = new Map<string, LibraryTrack>();
  for (const item of tracks) {
    byId.set(item.id, item);
    const artistKey = artistId(item.artist);
    const artist = artists.get(artistKey);
    if (artist) {
      artist.trackCount += 1;
      if (!artist.imageUrl && item.artworkUrl) artist.imageUrl = item.artworkUrl;
      if (item.genre && !artist.genres.includes(item.genre)) artist.genres.push(item.genre);
    } else {
      artists.set(artistKey, { id: artistKey, name: item.artist, imageUrl: item.artworkUrl, genres: item.genre ? [item.genre] : [], trackCount: 1, albumCount: 0 });
    }
    const albumKey = albumId(item.albumArtist, item.album);
    const existing = albums.get(albumKey);
    if (existing) {
      existing.trackCount += 1;
      existing.durationMs += item.durationMs;
      if (!existing.artworkUrl && item.artworkUrl) existing.artworkUrl = item.artworkUrl;
      if (existing.year === null && item.year !== null) existing.year = item.year;
      if (!existing.genre && item.genre) existing.genre = item.genre;
      if (item.addedAt > existing.addedAt) existing.addedAt = item.addedAt;
    } else {
      albums.set(albumKey, { id: albumKey, title: item.album, artistId: artistId(item.albumArtist), artist: item.albumArtist, year: item.year, genre: item.genre, artworkUrl: item.artworkUrl, addedAt: item.addedAt, trackCount: 1, durationMs: item.durationMs });
    }
  }
  for (const album of albums.values()) {
    const artist = artists.get(album.artistId);
    if (artist) artist.albumCount += 1;
  }
  return { tracks, artists: [...artists.values()], albums: [...albums.values()], byId };
}
