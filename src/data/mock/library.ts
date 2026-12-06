import albumAmber from "@/assets/artwork/album-amber-hours.webp";
import albumField from "@/assets/artwork/album-field-notes.webp";
import albumGlasshouse from "@/assets/artwork/album-glasshouse.webp";
import albumNight from "@/assets/artwork/album-night-geometry.webp";
import albumSlow from "@/assets/artwork/album-slow-static.webp";
import albumVermilion from "@/assets/artwork/album-vermilion.webp";
import { trackId } from "@/data/mock/albums";

import type { Category, RecentEntry } from "@/types/music";

/** Featured release on Discover. */
export const FEATURED_ALBUM_ID = "album-signal";
export const FEATURED_PLAYLIST_ID = "playlist-late-night-drive";

/** Recently played tracks, newest first. Drives Home and Recently Played. */
export const RECENTLY_PLAYED: RecentEntry[] = [
  { trackId: trackId("album-signal", 3), playedAt: "2026-11-28T09:41:00Z" },
  { trackId: trackId("album-paper-sun", 2), playedAt: "2026-11-28T08:12:00Z" },
  { trackId: trackId("album-night-geometry", 6), playedAt: "2026-11-27T21:48:00Z" },
  { trackId: trackId("album-slow-static", 1), playedAt: "2026-11-27T19:05:00Z" },
  { trackId: trackId("album-understory", 4), playedAt: "2026-11-27T16:30:00Z" },
  { trackId: trackId("album-vermilion", 5), playedAt: "2026-11-26T22:14:00Z" },
  { trackId: trackId("album-amber-hours", 1), playedAt: "2026-11-26T18:52:00Z" },
  { trackId: trackId("album-field-notes", 5), playedAt: "2026-11-25T10:07:00Z" },
  { trackId: trackId("album-lowlight", 7), playedAt: "2026-11-24T23:39:00Z" },
  { trackId: trackId("album-salt", 2), playedAt: "2026-11-24T07:58:00Z" },
];

/** Categories on Discover and the empty search page. */
export const CATEGORIES: Category[] = [
  { id: "electronic", name: "Electronic", artworkUrl: albumNight, query: "electronic" },
  { id: "folk", name: "Folk", artworkUrl: albumField, query: "folk" },
  { id: "ambient", name: "Ambient", artworkUrl: albumGlasshouse, query: "ambient" },
  { id: "soul", name: "R&B & Soul", artworkUrl: albumSlow, query: "r&b" },
  { id: "indie", name: "Indie", artworkUrl: albumAmber, query: "indie" },
  { id: "post-rock", name: "Post-rock", artworkUrl: albumVermilion, query: "post-rock" },
];

/** Short editorial lines for album headers and the Discover feature. */
export const ALBUM_BLURBS: Record<string, string> = {
  "album-night-geometry":
    "Six months of modular sessions edited down to eight pieces. Patient, architectural, and best heard end to end.",
  "album-lowlight":
    "The debut that set the template: tape hiss, slow arpeggios and melodies that arrive just before you expect them.",
  "album-paper-sun":
    "Fingerpicked and close-miked, written mostly on a borrowed guitar over one wet summer on the coast.",
  "album-salt":
    "Spare arrangements, doubled vocals and a rhythm section that knows when to stay out of the way.",
  "album-tidal":
    "Field recordings from an estuary, stretched into long tones and allowed to move at their own pace.",
  "album-signal":
    "Transmission towers, shortwave static and bowed strings. Their warmest record and their most patient.",
  "album-slow-static":
    "Live drums, warm keys and a voice recorded inches from the microphone. Nothing here is in a hurry.",
  "album-amber-hours":
    "Four friends on a porch, one tape machine, and the last hour of daylight as a production technique.",
  "album-vermilion":
    "Eight instrumentals that build slowly, break loudly, and then take their time putting themselves back together.",
  "album-field-notes":
    "Traditional structures with new words, recorded outdoors. The birds kept their takes.",
  "album-understory":
    "A quieter follow-up: closer microphones, fewer instruments, and more room around the voice.",
  "album-glasshouse":
    "Built from sampled rooms and struck glass. Bright on the surface, uneasy underneath.",
};
