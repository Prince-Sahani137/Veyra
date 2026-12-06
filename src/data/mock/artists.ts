import artistAlder from "@/assets/artwork/artist-alder-fen.webp";
import artistElin from "@/assets/artwork/artist-elin-marlow.webp";
import artistIvo from "@/assets/artwork/artist-ivo-renn.webp";
import artistKestrel from "@/assets/artwork/artist-kestrel-vane.webp";
import artistLongQuiet from "@/assets/artwork/artist-long-quiet.webp";
import artistMira from "@/assets/artwork/artist-mira-oduya.webp";
import artistNocturne from "@/assets/artwork/artist-nocturne-assembly.webp";
import artistSable from "@/assets/artwork/artist-sable-choir.webp";

import type { Artist } from "@/types/music";

/**
 * Demo catalogue. Names, bios and imagery are fictional; the artwork in
 * `src/assets/artwork` is generated for this project and is not real cover art.
 */
export const ARTISTS: Artist[] = [
  {
    id: "artist-nocturne-assembly",
    name: "Nocturne Assembly",
    imageUrl: artistNocturne,
    genres: ["Electronic", "Ambient"],
    bio: "Slow-burning electronics from a two-person studio in the north. Built from modular synths, tape loops and a stubborn refusal to rush.",
    monthlyListeners: 412_800,
  },
  {
    id: "artist-elin-marlow",
    name: "Elin Marlow",
    imageUrl: artistElin,
    genres: ["Folk", "Singer-songwriter"],
    bio: "Fingerpicked guitar and close-miked vocals. Writes about coastlines, weather and the people who stay.",
    monthlyListeners: 1_284_000,
  },
  {
    id: "artist-kestrel-vane",
    name: "Kestrel & Vane",
    imageUrl: artistKestrel,
    genres: ["Ambient", "Modern classical"],
    bio: "A composer pair working with field recordings, bowed strings and long, patient forms.",
    monthlyListeners: 268_400,
  },
  {
    id: "artist-mira-oduya",
    name: "Mira Oduya",
    imageUrl: artistMira,
    genres: ["R&B", "Soul"],
    bio: "Warm, unhurried R&B with a live rhythm section and a fondness for the space between notes.",
    monthlyListeners: 2_106_000,
  },
  {
    id: "artist-long-quiet",
    name: "The Long Quiet",
    imageUrl: artistLongQuiet,
    genres: ["Indie", "Folk rock"],
    bio: "Four friends, one porch, a lot of reverb. Songs that sound like the last hour of daylight.",
    monthlyListeners: 634_200,
  },
  {
    id: "artist-sable-choir",
    name: "Sable Choir",
    imageUrl: artistSable,
    genres: ["Post-rock", "Instrumental"],
    bio: "Guitar-led instrumentals that take their time getting loud, then take their time getting quiet again.",
    monthlyListeners: 189_700,
  },
  {
    id: "artist-alder-fen",
    name: "Alder Fen",
    imageUrl: artistAlder,
    genres: ["Folk", "Acoustic"],
    bio: "Traditional structures, new words. Recorded mostly outdoors, birds included.",
    monthlyListeners: 347_100,
  },
  {
    id: "artist-ivo-renn",
    name: "Ivo Renn",
    imageUrl: artistIvo,
    genres: ["Electronic", "Downtempo"],
    bio: "Producer and sound designer. Builds glassy, architectural tracks out of sampled rooms.",
    monthlyListeners: 521_900,
  },
];
