import { SearchX, X } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { Chip } from "@/components/common/Chip";
import { EmptyState } from "@/components/common/EmptyState";
import { MobileSearchScreen } from "@/components/mobile/MobileSearch";
import { PageHeader } from "@/components/common/PageHeader";
import { SectionHeader } from "@/components/common/SectionHeader";
import { ProviderResults } from "@/components/search/ProviderResults";
import { SearchInput } from "@/components/search/SearchInput";
import { useOnlineSearch } from "@/hooks/useOnlineSearch";
import { useLibraryStore } from "@/stores/libraryStore";
import { useMediaQuery } from "@/hooks/useMediaQuery";

/** Search shows YouTube Music (yt-dlp) results only; the local library is never mixed in. */
export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const urlQuery = params.get("q") ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const query = draft ?? urlQuery;
  const deferred = useDeferredValue(query.trim());
  const recentSearches = useLibraryStore((state) => state.recentSearches);
  const addRecentSearch = useLibraryStore((state) => state.addRecentSearch);
  const clearRecentSearches = useLibraryStore((state) => state.clearRecentSearches);
  const enabled = deferred.length > 0;
  const online = useOnlineSearch(query);
  const change = (value: string) => { setDraft(value); if (!value) { setDraft(null); setParams({}); } };
  const submit = () => {
    const trimmed = query.trim();
    if (!trimmed) { setDraft(null); setParams({}); return; }
    setDraft(null);
    setParams({ q: trimmed });
    void addRecentSearch(trimmed);
  };
  // Picking a suggestion or a stored query must commit that exact text; the
  // old handler called onSubmit from the previous render, so it submitted the
  // stale (usually empty) draft and nothing happened.
  const pickSearch = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setDraft(null);
    setParams({ q: trimmed });
    void addRecentSearch(trimmed);
  };
  const noResults = enabled && online.ready && !online.isPending && online.total === 0;
  const mobile = useMediaQuery("(max-width: 767px)");

  if (mobile) {
    return (
      <MobileSearchScreen
        query={query}
        onChange={change}
        onSubmit={submit}
        onPickSearch={pickSearch}
        online={online}
        recentSearches={recentSearches}
        onClearRecent={() => void clearRecentSearches()}
      />
    );
  }

  return (
    <div>
      <PageHeader eyebrow="Catalogue" title="Search" />
      <SearchInput value={query} onChange={change} onSubmit={submit} size="lg" autoFocus className="mb-8 max-w-[620px]" />
      {!enabled ? (
        recentSearches.length > 0 && (
          <section className="mb-10 max-w-[900px]">
            <SectionHeader title="Recent searches"><button type="button" onClick={() => void clearRecentSearches()} className="inline-flex items-center gap-1 text-[11.5px] text-ink-3 hover:text-ink"><X size={12} aria-hidden />Clear</button></SectionHeader>
            <div className="flex flex-wrap gap-2">{recentSearches.map((entry) => <Chip key={entry.query} onClick={() => pickSearch(entry.query)}>{entry.query}</Chip>)}</div>
          </section>
        )
      ) : (
        <div>
          {noResults && (
            <EmptyState
              icon={SearchX}
              title={`No results for “${deferred}”`}
              description="Try a different spelling or an artist name."
              className="max-w-[620px]"
              action={!online.hasConnectedProviders ? <Link to="/settings" className="inline-flex h-8 items-center rounded-[10px] border border-line px-3.5 text-[12px] text-ink hover:bg-hover">Enable YouTube Music in settings</Link> : undefined}
            />
          )}
          <ProviderResults online={online} />
        </div>
      )}
    </div>
  );
}
