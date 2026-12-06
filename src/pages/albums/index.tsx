import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlbumCard } from "@/components/cards/AlbumCard";
import { CatalogueState } from "@/components/common/CatalogueState";
import { PageHeader } from "@/components/common/PageHeader";
import { Select } from "@/components/common/Select";
import { libraryService } from "@/services/library";
import { libraryKeys } from "@/stores/libraryStore";

type SortKey = "recent" | "title" | "year" | "artist";
const SORTS = [{ value: "recent", label: "Recently added" }, { value: "title", label: "Title" }, { value: "year", label: "Release year" }, { value: "artist", label: "Artist" }] as const;
export function AlbumsPage() {
  const [sort, setSort] = useState<SortKey>("recent");
  const albums = useQuery({ queryKey: [...libraryKeys.albums(), sort], queryFn: () => libraryService.albums({ sort, limit: 1000 }) });
  return <div><PageHeader eyebrow={`${albums.data?.length ?? 0} albums`} title="Albums" description="Your collection by record, with artwork large enough to matter." actions={<Select<SortKey> label="Sort by" value={sort} options={SORTS} onChange={setSort} />} /><CatalogueState pending={albums.isPending} error={albums.error} empty={albums.data?.length === 0} onRetry={() => void albums.refetch()}><div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{albums.data?.map((album, index) => <AlbumCard key={album.id} album={album} priority={index < 5} />)}</div></CatalogueState></div>;
}
