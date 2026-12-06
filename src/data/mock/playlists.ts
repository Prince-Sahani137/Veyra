import playlistDeepFocus from "@/assets/artwork/playlist-deep-focus.webp";
import playlistGolden from "@/assets/artwork/playlist-golden-hour.webp";
import playlistLateNight from "@/assets/artwork/playlist-late-night-drive.webp";
import playlistRainy from "@/assets/artwork/playlist-rainy-window.webp";
import playlistSunday from "@/assets/artwork/playlist-sunday-morning.webp";
import playlistWarehouse from "@/assets/artwork/playlist-warehouse-floor.webp";
import { trackId } from "@/data/mock/albums";
import type { Playlist } from "@/types/music";

/** Selects specific tracks from an album, keeping playlist data readable. */
function pick(albumId: string, positions: readonly number[]): string[] {
  return positions.map((position) => trackId(albumId, position));
}

export const PLAYLISTS: Playlist[] = [
  {
    id: "playlist-late-night-drive",
    name: "Late Night Drive",
    description: "Motorway lights, empty lanes and a synth that never quite resolves.",
    artworkUrl: playlistLateNight,
    owner: "Veyra",
    createdAt: "2026-11-01",
    curated: true,
    trackIds: [
      ...pick("album-night-geometry", [2, 3, 6, 8]),
      ...pick("album-lowlight", [1, 3, 5, 7]),
      ...pick("album-glasshouse", [1, 5]),
      ...pick("album-slow-static", [3, 8]),
    ],
  },
  {
    id: "playlist-deep-focus",
    name: "Deep Focus",
    description: "Long forms and slow changes. Nothing that asks for attention.",
    artworkUrl: playlistDeepFocus,
    owner: "Veyra",
    createdAt: "2026-10-18",
    curated: true,
    trackIds: [
      ...pick("album-tidal", [1, 4, 8]),
      ...pick("album-signal", [1, 3, 6]),
      ...pick("album-glasshouse", [4, 6]),
      ...pick("album-night-geometry", [5]),
    ],
  },
  {
    id: "playlist-sunday-morning",
    name: "Sunday Morning",
    description: "Coffee, open windows, and nothing on the schedule.",
    artworkUrl: playlistSunday,
    owner: "Veyra",
    createdAt: "2026-09-27",
    curated: true,
    trackIds: [
      ...pick("album-paper-sun", [1, 3, 7]),
      ...pick("album-field-notes", [1, 2, 5]),
      ...pick("album-amber-hours", [1, 7]),
      ...pick("album-understory", [1, 8]),
    ],
  },
  {
    id: "playlist-rainy-window",
    name: "Rainy Window",
    description: "Soft edges and slow tempos for grey afternoons.",
    artworkUrl: playlistRainy,
    owner: "Veyra",
    createdAt: "2026-08-12",
    curated: true,
    trackIds: [
      ...pick("album-slow-static", [1, 4, 5, 8]),
      ...pick("album-tidal", [2, 6]),
      ...pick("album-understory", [2, 5]),
      ...pick("album-salt", [4, 8]),
    ],
  },
  {
    id: "playlist-golden-hour",
    name: "Golden Hour",
    description: "Warm, unhurried songs for the last hour of daylight.",
    artworkUrl: playlistGolden,
    owner: "Veyra",
    createdAt: "2026-07-05",
    curated: true,
    trackIds: [
      ...pick("album-amber-hours", [1, 5, 8]),
      ...pick("album-salt", [1, 5, 7]),
      ...pick("album-paper-sun", [2, 8]),
      ...pick("album-field-notes", [8]),
    ],
  },
  {
    id: "playlist-warehouse-floor",
    name: "Warehouse Floor",
    description: "Guitars that take their time, and drums that eventually arrive.",
    artworkUrl: playlistWarehouse,
    owner: "Veyra",
    createdAt: "2026-06-22",
    curated: true,
    trackIds: [
      ...pick("album-vermilion", [1, 3, 7]),
      ...pick("album-glasshouse", [2, 8]),
      ...pick("album-night-geometry", [4]),
      ...pick("album-signal", [7]),
    ],
  },
];

const PLAYLIST_INDEX = new Map(PLAYLISTS.map((playlist) => [playlist.id, playlist]));

export function getPlaylist(id: string): Playlist | undefined {
  return PLAYLIST_INDEX.get(id);
}
