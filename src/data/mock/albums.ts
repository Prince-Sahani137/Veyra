import albumAmber from "@/assets/artwork/album-amber-hours.webp";
import albumField from "@/assets/artwork/album-field-notes.webp";
import albumGlasshouse from "@/assets/artwork/album-glasshouse.webp";
import albumLowlight from "@/assets/artwork/album-lowlight.webp";
import albumNight from "@/assets/artwork/album-night-geometry.webp";
import albumPaper from "@/assets/artwork/album-paper-sun.webp";
import albumSalt from "@/assets/artwork/album-salt.webp";
import albumSignal from "@/assets/artwork/album-signal.webp";
import albumSlow from "@/assets/artwork/album-slow-static.webp";
import albumTidal from "@/assets/artwork/album-tidal.webp";
import albumUnderstory from "@/assets/artwork/album-understory.webp";
import albumVermilion from "@/assets/artwork/album-vermilion.webp";

import type { Album } from "@/types/music";

export type TrackSeed = readonly [title: string, duration: string];

export interface AlbumSeed {
  id: string;
  title: string;
  artistId: string;
  year: number;
  genre: string;
  artworkUrl: string;
  addedAt: string;
  tracks: readonly TrackSeed[];
}

/** Stable id for the nth track of an album, used by playlists and the queue. */
export function trackId(albumId: string, position: number): string {
  return `${albumId}:${position}`;
}

export const ALBUM_SEEDS: readonly AlbumSeed[] = [
  {
    id: "album-night-geometry",
    title: "Night Geometry",
    artistId: "artist-nocturne-assembly",
    year: 2024,
    genre: "Electronic",
    artworkUrl: albumNight,
    addedAt: "2026-11-19",
    tracks: [
      ["First Light", "4:12"],
      ["Night Geometry", "5:38"],
      ["Parallel Lines", "3:56"],
      ["Cold Harbour", "6:04"],
      ["Interlude in Grey", "2:18"],
      ["Vanishing Point", "4:47"],
      ["Static Bloom", "5:11"],
      ["Last Light", "6:22"],
    ],
  },
  {
    id: "album-lowlight",
    title: "Lowlight",
    artistId: "artist-nocturne-assembly",
    year: 2021,
    genre: "Electronic",
    artworkUrl: albumLowlight,
    addedAt: "2026-10-02",
    tracks: [
      ["Lowlight", "4:31"],
      ["Ash", "3:48"],
      ["Rooftop", "5:02"],
      ["Undertow", "4:26"],
      ["Neon Rain", "3:39"],
      ["Half Awake", "5:47"],
      ["Dawn Chorus", "6:15"],
      ["Fade Out", "4:08"],
    ],
  },
  {
    id: "album-paper-sun",
    title: "Paper Sun",
    artistId: "artist-elin-marlow",
    year: 2025,
    genre: "Folk",
    artworkUrl: albumPaper,
    addedAt: "2026-11-24",
    tracks: [
      ["Paper Sun", "3:34"],
      ["Harbour Lights", "4:02"],
      ["Little Fires", "3:18"],
      ["Wheat", "4:41"],
      ["The Quiet Part", "3:52"],
      ["Northbound", "4:14"],
      ["Salt Air", "3:07"],
      ["Homecoming", "5:06"],
    ],
  },
  {
    id: "album-salt",
    title: "Salt",
    artistId: "artist-elin-marlow",
    year: 2022,
    genre: "Folk",
    artworkUrl: albumSalt,
    addedAt: "2026-09-14",
    tracks: [
      ["Salt", "3:44"],
      ["Tidewater", "4:19"],
      ["Old Coat", "3:26"],
      ["February", "4:53"],
      ["Milk & Honey", "3:11"],
      ["Shoreline", "4:37"],
      ["Long Way Round", "5:21"],
      ["Evening Bell", "3:58"],
    ],
  },
  {
    id: "album-tidal",
    title: "Tidal",
    artistId: "artist-kestrel-vane",
    year: 2023,
    genre: "Ambient",
    artworkUrl: albumTidal,
    addedAt: "2026-08-30",
    tracks: [
      ["Tidal", "7:12"],
      ["Drift", "6:28"],
      ["Blue Hour", "5:44"],
      ["Swell", "8:06"],
      ["Estuary", "6:51"],
      ["Foam", "4:38"],
      ["Current", "7:33"],
      ["Open Water", "9:14"],
    ],
  },
  {
    id: "album-signal",
    title: "Signal",
    artistId: "artist-kestrel-vane",
    year: 2025,
    genre: "Ambient",
    artworkUrl: albumSignal,
    addedAt: "2026-11-27",
    tracks: [
      ["Signal", "6:02"],
      ["Carrier", "5:37"],
      ["Shortwave", "7:48"],
      ["Nocturne", "6:19"],
      ["Relay", "4:56"],
      ["Static Field", "8:22"],
      ["Beacon", "5:08"],
      ["Return", "7:01"],
    ],
  },
  {
    id: "album-slow-static",
    title: "Slow Static",
    artistId: "artist-mira-oduya",
    year: 2024,
    genre: "R&B",
    artworkUrl: albumSlow,
    addedAt: "2026-11-08",
    tracks: [
      ["Slow Static", "3:52"],
      ["Velvet", "3:29"],
      ["After Hours", "4:06"],
      ["In Between", "3:41"],
      ["Soft Focus", "4:18"],
      ["Gravity", "3:55"],
      ["Honey", "3:12"],
      ["Stay", "4:44"],
    ],
  },
  {
    id: "album-amber-hours",
    title: "Amber Hours",
    artistId: "artist-long-quiet",
    year: 2022,
    genre: "Indie",
    artworkUrl: albumAmber,
    addedAt: "2026-07-21",
    tracks: [
      ["Amber Hours", "4:02"],
      ["Porchlight", "3:47"],
      ["Slow Motion", "4:25"],
      ["Cicadas", "3:33"],
      ["Golden", "4:51"],
      ["Half-Light", "3:16"],
      ["Sunday", "5:02"],
      ["Dusk", "4:38"],
    ],
  },
  {
    id: "album-vermilion",
    title: "Vermilion",
    artistId: "artist-sable-choir",
    year: 2023,
    genre: "Post-rock",
    artworkUrl: albumVermilion,
    addedAt: "2026-06-11",
    tracks: [
      ["Vermilion", "6:44"],
      ["Ember", "5:19"],
      ["The Long Burn", "8:12"],
      ["Cinder", "4:58"],
      ["Red Sky", "7:26"],
      ["Ashfall", "6:03"],
      ["Furnace", "9:01"],
      ["Afterglow", "7:44"],
    ],
  },
  {
    id: "album-field-notes",
    title: "Field Notes",
    artistId: "artist-alder-fen",
    year: 2021,
    genre: "Folk",
    artworkUrl: albumField,
    addedAt: "2026-05-19",
    tracks: [
      ["Field Notes", "3:21"],
      ["Meadow", "4:08"],
      ["Riverbed", "3:44"],
      ["Bracken", "4:33"],
      ["The Wren", "2:58"],
      ["Hedgerow", "3:52"],
      ["Moss", "4:16"],
      ["Harvest", "5:24"],
    ],
  },
  {
    id: "album-understory",
    title: "Understory",
    artistId: "artist-alder-fen",
    year: 2025,
    genre: "Folk",
    artworkUrl: albumUnderstory,
    addedAt: "2026-11-14",
    tracks: [
      ["Understory", "3:48"],
      ["Fern", "4:11"],
      ["Roots", "3:37"],
      ["Canopy", "5:02"],
      ["Woodsmoke", "4:26"],
      ["Fallow", "3:19"],
      ["Sapling", "2:47"],
      ["Clearing", "5:38"],
    ],
  },
  {
    id: "album-glasshouse",
    title: "Glasshouse",
    artistId: "artist-ivo-renn",
    year: 2024,
    genre: "Electronic",
    artworkUrl: albumGlasshouse,
    addedAt: "2026-10-26",
    tracks: [
      ["Glasshouse", "4:58"],
      ["Refraction", "5:21"],
      ["Hothouse", "4:12"],
      ["Mirrorwork", "6:07"],
      ["Prism", "3:54"],
      ["Condensation", "5:39"],
      ["Orangery", "4:47"],
      ["Nightfall", "6:31"],
    ],
  },
];

export const ALBUMS: Album[] = ALBUM_SEEDS.map((seed) => ({
  id: seed.id,
  title: seed.title,
  artistId: seed.artistId,
  year: seed.year,
  genre: seed.genre,
  artworkUrl: seed.artworkUrl,
  addedAt: seed.addedAt,
  trackIds: seed.tracks.map((_, index) => trackId(seed.id, index + 1)),
}));
