import { useMemo, useState } from "react";

import { AlbumCard } from "@/components/cards/AlbumCard";
import { PageHeader } from "@/components/common/PageHeader";
import { Select } from "@/components/common/Select";
import { ALBUMS, getArtist } from "@/data/mock";

type SortKey = "recent" | "title" | "year" | "artist";

const SORTS: ReadonlyArray<{ value: SortKey; label: string }> = [
  { value: "recent", label: "Recently added" },
  { value: "title", label: "Title" },
  { value: "year", label: "Release year" },
  { value: "artist", label: "Artist" },
];

export function AlbumsPage() {
  const [sort, setSort] = useState<SortKey>("recent");

  const albums = useMemo(() => {
    const list = [...ALBUMS];
    if (sort === "title") list.sort((a, b) => a.title.localeCompare(b.title));
    else if (sort === "year") list.sort((a, b) => b.year - a.year);
    else if (sort === "artist")
      list.sort((a, b) =>
        (getArtist(a.artistId)?.name ?? "").localeCompare(getArtist(b.artistId)?.name ?? ""),
      );
    else list.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    return list;
  }, [sort]);

  return (
    <div>
      <PageHeader
        eyebrow={`${ALBUMS.length} albums`}
        title="Albums"
        description="Your collection by record, with artwork large enough to matter."
        actions={<Select<SortKey> label="Sort by" value={sort} options={SORTS} onChange={setSort} />}
      />

      <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {albums.map((album, index) => (
          <AlbumCard
            key={album.id}
            album={album}
            artistName={getArtist(album.artistId)?.name ?? "Unknown artist"}
            priority={index < 5}
          />
        ))}
      </div>
    </div>
  );
}
