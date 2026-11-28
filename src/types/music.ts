/**
 * Shared music models for the UI.
 *
 * These are view models over whatever a provider returns. Milestone 2 feeds
 * them from the mock catalogue; Milestone 3+ maps real library and provider
 * payloads into the same shapes, so components never change.
 */

export interface Artist {
  id: string;
  name: string;
  imageUrl: string;
  genres: string[];
  bio: string;
  monthlyListeners: number;
}

export interface Album {
  id: string;
  title: string;
  artistId: string;
  year: number;
  genre: string;
  artworkUrl: string;
  /** ISO date the album entered the library. */
  addedAt: string;
  trackIds: string[];
}

export interface Track {
  id: string;
  title: string;
  artistId: string;
  albumId: string;
  trackNumber: number;
  durationMs: number;
  plays: number;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  artworkUrl: string;
  trackIds: string[];
  owner: string;
  createdAt: string;
  /** Curated by Veyra, versus created by the listener. */
  curated: boolean;
}

export interface RecentEntry {
  trackId: string;
  playedAt: string;
}

export interface Category {
  id: string;
  name: string;
  artworkUrl: string;
  query: string;
}
