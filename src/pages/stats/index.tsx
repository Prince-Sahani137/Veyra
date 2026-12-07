import { useQuery } from "@tanstack/react-query";
import { BarChart3 } from "lucide-react";

import { CatalogueState } from "@/components/common/CatalogueState";
import { EmptyState } from "@/components/common/EmptyState";
import { PageHeader } from "@/components/common/PageHeader";
import { PlayedRows, type PlayedRow } from "@/components/track/PlayedRows";
import { historyService } from "@/services/history";
import { libraryKeys } from "@/stores/libraryStore";
import type { SongStat } from "@/types/library";
import { parsePlayRef } from "@/utils/online";

function hours(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const whole = Math.floor(minutes / 60);
  return `${whole} h ${minutes % 60} min`;
}

function finiteNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function toRow(song: SongStat): PlayedRow {
  const ref = song.trackId ? { kind: "local" as const, trackId: song.trackId } : parsePlayRef(song.playRef);
  const playerId = song.trackId ?? (ref?.kind === "provider" ? `${ref.track.provider}:${ref.track.id}` : song.key);
  return {
    key: song.key,
    title: song.title,
    artist: song.artist,
    artworkUrl: song.artworkUrl,
    playerId,
    ref,
    trailing: <span className="font-semibold text-ink">{song.plays} {song.plays === 1 ? "play" : "plays"}</span>,
  };
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[20px] bg-surface-container px-4 py-4">
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">{label}</p>
      <p className="mt-1.5 text-[24px] font-extrabold tracking-[-0.03em] text-ink">{value}</p>
    </div>
  );
}

/** How often each song was really listened to. See `audio::listen` for what counts. */
export function StatsPage() {
  const stats = useQuery({ queryKey: libraryKeys.playStats(), queryFn: () => historyService.stats(200), staleTime: 0 });
  const data = stats.data;
  // Be tolerant of older/mobile IPC payloads written before the current stats
  // DTO added both arrays. One missing collection must not crash the route.
  const songs = Array.isArray(data?.songs) ? data.songs : [];
  const artists = Array.isArray(data?.artists) ? data.artists : [];
  const totalPlays = finiteNumber(data?.totalPlays);
  const totalListenedMs = finiteNumber(data?.totalListenedMs);
  const uniqueSongs = finiteNumber(data?.uniqueSongs);
  return (
    <div>
      <PageHeader eyebrow="Listening" title="Stats" description="A song counts once you have heard half of it, up to four minutes. Skipping or jumping to the end does not count, and each listen counts once." />
      <CatalogueState pending={stats.isPending} error={stats.error} onRetry={() => void stats.refetch()}>
        {!data || totalPlays === 0 ? (
          <EmptyState icon={BarChart3} title="No counted plays yet" description="Listen to a song for about half its length and it will show up here." />
        ) : (
          <div className="space-y-10">
            <div className="grid max-w-[760px] grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
              <div className="rounded-[20px] bg-[var(--accent-container)] px-4 py-4 text-[var(--on-accent-container)]">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] opacity-75">Plays</p>
                <p className="mt-1.5 text-[24px] font-extrabold tracking-[-0.03em]">{totalPlays}</p>
              </div>
              <div className="rounded-[20px] bg-[var(--secondary-container)] px-4 py-4 text-[var(--on-secondary-container)]">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] opacity-75">Time listened</p>
                <p className="mt-1.5 text-[24px] font-extrabold tracking-[-0.03em]">{hours(totalListenedMs)}</p>
              </div>
              <Figure label="Different songs" value={String(uniqueSongs)} />
            </div>
            <section aria-label="Top songs">
              <h2 className="mb-3 text-[20px] font-extrabold tracking-[-0.025em] text-ink">Songs you played most</h2>
              <PlayedRows rows={songs.map(toRow)} label="Most played songs" />
            </section>
            {artists.length > 0 && (
              <section aria-label="Top artists" className="max-w-[760px]">
                <h2 className="mb-3 text-[20px] font-extrabold tracking-[-0.025em] text-ink">Top artists</h2>
                <ol className="space-y-[2px]">
                  {artists.map((artist, index) => (
                    <li key={artist.artist} className="flex min-h-[58px] items-center gap-3 rounded-[20px] bg-surface-container px-4 py-2.5 text-[13px]">
                      <span className="w-6 text-[11.5px] tabular-nums text-ink-3">{String(index + 1).padStart(2, "0")}</span>
                      <span className="min-w-0 flex-1 truncate font-medium text-ink">{artist.artist}</span>
                      <span className="text-[12px] text-ink-3">{artist.songs} {artist.songs === 1 ? "song" : "songs"}</span>
                      <span className="w-20 text-right text-[12px] font-semibold tabular-nums text-ink">{artist.plays} {artist.plays === 1 ? "play" : "plays"}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>
        )}
      </CatalogueState>
    </div>
  );
}
