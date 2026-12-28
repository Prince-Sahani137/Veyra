import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AlbumCard } from "@/components/cards/AlbumCard";
import { CatalogueState } from "@/components/common/CatalogueState";
import { LoadMore } from "@/components/common/LoadMore";
import { PageHeader } from "@/components/common/PageHeader";
import { Select } from "@/components/common/Select";
import { usePagedAlbums } from "@/hooks/useLibraryData";
import { libraryService } from "@/services/library";
import { libraryKeys } from "@/stores/libraryStore";

type SortKey = "recent" | "title" | "year" | "artist";
const SORTS = [{ value: "recent", label: "Recently added" }, { value: "title", label: "Title" }, { value: "year", label: "Release year" }, { value: "artist", label: "Artist" }] as const;

export function AlbumsPage() {
  const [sort, setSort] = useState<SortKey>("recent");
  const albums = usePagedAlbums({ sort });
  const stats = useQuery({ queryKey: libraryKeys.stats(), queryFn: () => libraryService.stats() });
  const total = stats.data?.albums ?? albums.data.length;
  return (
    <div>
      <PageHeader
        eyebrow={`${total} albums`}
        title="Albums"
        description="Your collection by record, with artwork large enough to matter."
        actions={<Select<SortKey> label="Sort by" value={sort} options={SORTS} onChange={setSort} />}
      />
      <CatalogueState pending={albums.isPending} error={albums.error} empty={albums.data.length === 0} onRetry={() => void albums.refetch()}>
        <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {albums.data.map((album, index) => <AlbumCard key={album.id} album={album} priority={index < 5} />)}
        </div>
        <LoadMore hasMore={albums.hasMore} loading={albums.isFetchingNextPage} onLoadMore={albums.loadMore} label="Load more albums" />
      </CatalogueState>
    </div>
  );
}
