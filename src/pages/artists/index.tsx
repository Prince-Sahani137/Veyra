import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Artwork } from "@/components/artwork/Artwork";
import { ArtistCard } from "@/components/cards/ArtistCard";
import { CatalogueState } from "@/components/common/CatalogueState";
import { Chip } from "@/components/common/Chip";
import { LoadMore } from "@/components/common/LoadMore";
import { PageHeader } from "@/components/common/PageHeader";
import { usePagedArtists } from "@/hooks/useLibraryData";
import { libraryService } from "@/services/library";
import { useFavoriteArtistsStore } from "@/stores/favoriteArtistsStore";
import { libraryKeys } from "@/stores/libraryStore";

export function ArtistsPage() {
  const favorites = useFavoriteArtistsStore((state) => state.artists);
  const [genre, setGenre] = useState("All");
  const artists = usePagedArtists({ sort: "name" });
  const stats = useQuery({ queryKey: libraryKeys.stats(), queryFn: () => libraryService.stats() });
  const total = stats.data?.artists ?? artists.data.length;
  const genres = useMemo(() => ["All", ...new Set(artists.data.flatMap((artist) => artist.genres))].sort((a, b) => a === "All" ? -1 : b === "All" ? 1 : a.localeCompare(b)), [artists.data]);
  const visible = artists.data.filter((artist) => genre === "All" || artist.genres.includes(genre));
  return (
    <div>
      {favorites.length > 0 && (
        <section className="mb-10" aria-label="Favourite artists">
          <h2 className="mb-4 text-[15px] font-semibold text-ink">Favourite artists</h2>
          <div className="grid grid-cols-2 gap-x-5 gap-y-9 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {favorites.map((artist) => (
              <Link key={artist.name} to={`/online-artist/${encodeURIComponent(artist.name)}`} state={{ imageUrl: artist.imageUrl }} className="group block min-w-0 text-center">
                <Artwork src={artist.imageUrl} alt="" className="mx-auto aspect-square w-full rounded-full" />
                <p className="mt-3 truncate text-[13px] font-medium text-ink group-hover:underline">{artist.name}</p>
                <p className="mt-0.5 text-[11.5px] text-ink-3">All songs</p>
              </Link>
            ))}
          </div>
        </section>
      )}
      <PageHeader eyebrow={`${total} artists`} title="Artists" description="Everyone in your library, grouped from tags rather than guessed from filenames." />
      <CatalogueState pending={artists.isPending} error={artists.error} empty={artists.data.length === 0 && favorites.length === 0} onRetry={() => void artists.refetch()}>
        <>
          <div className="mb-6 flex flex-wrap gap-2" role="group" aria-label="Filter by genre">
            {genres.map((item) => <Chip key={item} active={genre === item} onClick={() => setGenre(item)}>{item}</Chip>)}
          </div>
          <div className="grid grid-cols-2 gap-x-5 gap-y-9 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {visible.map((artist, index) => <ArtistCard key={artist.id} artist={artist} priority={index < 6} />)}
          </div>
          <LoadMore hasMore={artists.hasMore} loading={artists.isFetchingNextPage} onLoadMore={artists.loadMore} label="Load more artists" />
        </>
      </CatalogueState>
    </div>
  );
}
