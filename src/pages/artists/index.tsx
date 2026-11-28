import { useMemo, useState } from "react";

import { ArtistCard } from "@/components/cards/ArtistCard";
import { Chip } from "@/components/common/Chip";
import { PageHeader } from "@/components/common/PageHeader";
import { ARTISTS } from "@/data/mock";

export function ArtistsPage() {
  const [genre, setGenre] = useState<string>("All");

  const genres = useMemo(() => {
    const unique = new Set<string>();
    for (const artist of ARTISTS) for (const item of artist.genres) unique.add(item);
    return ["All", ...Array.from(unique).sort()];
  }, []);

  const artists = useMemo(
    () =>
      ARTISTS.filter((artist) => genre === "All" || artist.genres.includes(genre)).sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    [genre],
  );

  return (
    <div>
      <PageHeader
        eyebrow={`${ARTISTS.length} artists`}
        title="Artists"
        description="Everyone in your library, grouped from tags rather than guessed from filenames."
      />

      <div className="mb-6 flex flex-wrap gap-2" role="group" aria-label="Filter by genre">
        {genres.map((item) => (
          <Chip key={item} active={genre === item} onClick={() => setGenre(item)}>
            {item}
          </Chip>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-x-5 gap-y-9 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {artists.map((artist, index) => (
          <ArtistCard key={artist.id} artist={artist} priority={index < 6} />
        ))}
      </div>
    </div>
  );
}
