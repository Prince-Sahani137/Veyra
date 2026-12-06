import { Play, Shuffle } from "lucide-react";
import type { ReactNode } from "react";

import { Artwork } from "@/components/artwork/Artwork";
import { ArtworkPlaceholder } from "@/components/artwork/ArtworkPlaceholder";
import { usePlayerStore } from "@/stores/playerStore";
import type { PlayRef } from "@/types/models";
import { cn } from "@/utils/cn";

interface CollectionHeaderProps {
  kind: string;
  title: string;
  /** e.g. "4 tracks" */
  summary: string;
  artworkUrl: string | null | undefined;
  trackIds: string[];
  /** Local and online songs together; replaces `trackIds` for Play all and Shuffle. */
  refs?: PlayRef[];
  /** Extra buttons shown after Play all / Shuffle. */
  actions?: ReactNode;
  description?: string;
}

const pill = "inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[12px] transition-colors disabled:cursor-not-allowed disabled:opacity-50";

/** Compact playlist-style header: cover, kind, title, count, Play all and Shuffle. */
export function CollectionHeader({ kind, title, summary, artworkUrl, trackIds, refs, actions, description }: CollectionHeaderProps) {
  const playContext = usePlayerStore((state) => state.playContext);
  const playRefs = usePlayerStore((state) => state.playRefs);
  const count = refs ? refs.length : trackIds.length;
  const shuffle = () => {
    if (refs) {
      const mixed = [...refs];
      for (let index = mixed.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(Math.random() * (index + 1));
        [mixed[index], mixed[swap]] = [mixed[swap]!, mixed[index]!];
      }
      void playRefs(mixed, 0);
      return;
    }
    const ids = [...trackIds];
    for (let index = ids.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(Math.random() * (index + 1));
      [ids[index], ids[swap]] = [ids[swap]!, ids[index]!];
    }
    void playContext(ids);
  };
  return (
    <header className="mb-6 flex flex-wrap items-end gap-5">
      {artworkUrl ? (
        <Artwork src={artworkUrl} alt={`${title} artwork`} priority className="h-[152px] w-[152px] shrink-0 rounded-[14px]" />
      ) : (
        <div className="relative h-[152px] w-[152px] shrink-0 overflow-hidden rounded-[14px] border border-line"><ArtworkPlaceholder /></div>
      )}
      <div className="min-w-0 pb-1">
        <p className="t-micro text-ink-3">{kind}</p>
        <h1 className="mt-1 truncate text-[28px] font-semibold leading-tight tracking-[-0.02em] text-ink">{title}</h1>
        {description && <p className="mt-1 text-[12.5px] text-ink-2">{description}</p>}
        <p className="mt-1 text-[12px] text-ink-3">{summary}</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" disabled={!count} onClick={() => (refs ? void playRefs(refs, 0) : void playContext(trackIds))} className={cn(pill, "bg-accent font-medium text-on-accent hover:bg-accent-hover")}>
            <Play size={13} fill="currentColor" aria-hidden />Play all
          </button>
          <button type="button" disabled={!count} onClick={shuffle} className={cn(pill, "border border-line bg-surface text-ink hover:bg-hover")}>
            <Shuffle size={13} aria-hidden />Shuffle
          </button>
          {actions}
        </div>
      </div>
    </header>
  );
}

