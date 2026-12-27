import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import { Artwork } from "@/components/artwork/Artwork";
import { MobileEmpty, MobileScreen, SkeletonList } from "@/components/mobile/MobileUI";
import { historyService } from "@/services/history";
import { usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import { libraryKeys } from "@/stores/libraryStore";
import type { PlayStats, SongStat } from "@/types/library";
import type { PlayRef } from "@/types/models";
import { parsePlayRef } from "@/utils/online";
import { PullToRefresh } from "@/components/mobile/PullToRefresh";
import { parseTimestampMs } from "@/utils/format";

function listeningLabel(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  return `${hours >= 10 ? Math.round(hours) : hours.toFixed(1)} hrs`;
}

const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];

function refFor(song: SongStat): PlayRef | null {
  if (song.trackId) return { kind: "local", trackId: song.trackId };
  return parsePlayRef(song.playRef);
}

/** Stats screen: all-time listening stats with top songs and artists. */
export function MobileStatsScreen() {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((state) => state.push);
  const stats = useQuery<PlayStats>({
    queryKey: libraryKeys.playStats(),
    queryFn: () => historyService.stats(200),
    staleTime: 0,
  });
  const history = useQuery({
    queryKey: libraryKeys.history(),
    queryFn: () => historyService.played(500),
    staleTime: 0,
  });
  const playRefs = usePlayerStore((state) => state.playRefs);
  const pending = usePlayerStore((state) => state.pending);

  // All-time stats from the backend
  const totalMs = stats.data?.totalListenedMs ?? 0;
  const totalPlays = stats.data?.totalPlays ?? 0;

  // Top songs from all-time stats (already aggregated by backend)
  const topSongs = useMemo(() => (stats.data?.songs ?? []).slice(0, 10), [stats.data]);

  // Last 7 days of listening, in minutes per day (drives the graph)
  const days = useMemo(() => {
    const buckets = Array.from({ length: 7 }, () => 0);
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    for (const entry of history.data ?? []) {
      const playedAt = parseTimestampMs(entry.playedAt);
      if (!Number.isFinite(playedAt)) continue;
      const playedDate = new Date(playedAt);
      const playedStart = new Date(playedDate.getFullYear(), playedDate.getMonth(), playedDate.getDate()).getTime();
      const age = Math.round((todayStart - playedStart) / 86_400_000);
      if (age >= 0 && age < 7) {
        const slot = 6 - age;
        buckets[slot] = (buckets[slot] ?? 0) + Math.max(1, Math.round((entry.msPlayed || 0) / 60_000));
      }
    }
    const max = Math.max(1, ...buckets);
    return buckets.map((value, index) => {
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (6 - index));
      return { value, max, letter: DAY_LETTERS[date.getDay()]!, today: index === 6 };
    });
  }, [history.data]);

  const play = (song: SongStat) => {
    const ref = refFor(song);
    if (ref && !pending) void playRefs([ref]);
  };

  const refreshAll = async () => {
    try {
      await Promise.all([
        stats.refetch(),
        history.refetch(),
      ]);
      queryClient.invalidateQueries({ queryKey: libraryKeys.playStats() });
      queryClient.invalidateQueries({ queryKey: libraryKeys.history() });
      pushToast("Refreshed");
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "Could not refresh");
    }
  };

  const loading = stats.isPending || history.isPending;
  const herror = stats.error ?? history.error;

  return (
    <MobileScreen
      title="Stats"
      bodyClassName="stitch-screen-body--compact"
    >
      <PullToRefresh onRefresh={refreshAll}>
        {loading ? (
          <SkeletonList rows={5} />
        ) : herror ? (
          <MobileEmpty
            icon="cloud_off"
            title="Could not load listening stats"
            description={herror instanceof Error ? herror.message : "Try again in a moment."}
          />
        ) : totalPlays === 0 ? (
          <MobileEmpty
            icon="bar_chart"
            title="No counted plays yet"
            description="Listen to about half of a song and it will show up here."
          />
        ) : (
          <>
            <section aria-labelledby="activity-heading" className="stitch-card flex flex-col gap-4 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col">
                  <span className="stitch-caption">Total Listening Time</span>
                  <h2 id="activity-heading" className="stitch-display tabular-nums">
                    {listeningLabel(totalMs)}
                  </h2>
                </div>
                <span className="stitch-mono-sm shrink-0 text-accent">
                  {totalPlays} {totalPlays === 1 ? "play" : "plays"}
                </span>
              </div>
              <div
                className="grid h-32 grid-cols-7 gap-2"
                role="img"
                aria-label="Listening activity for the last seven days"
              >
                {days.map((day, index) => (
                  <div key={index} className="flex h-full min-w-0 flex-col items-center justify-end gap-1.5">
                    <div className="flex min-h-0 w-full flex-1 items-end">
                      <div
                        className="w-full rounded-[4px]"
                        style={{
                          height: `${Math.max(6, Math.round((day.value / day.max) * 100))}%`,
                          background:
                            day.value === 0
                              ? "var(--panel-2)"
                              : `color-mix(in srgb, var(--accent) ${day.today ? 100 : 55}%, transparent)`,
                        }}
                      />
                    </div>
                    <span className={day.today ? "stitch-mono-sm text-accent" : "stitch-mono-sm"}>{day.letter}</span>
                  </div>
                ))}
              </div>
            </section>

            {topSongs.length > 0 && (
              <section aria-labelledby="top-songs-heading" className="flex flex-col gap-2.5">
                <h2 id="top-songs-heading" className="stitch-headline-md">
                  Most Played Songs
                </h2>
                <ol className="flex flex-col gap-1">
                  {topSongs.map((song, index) => (
                    <li key={song.key}>
                      <button type="button" onClick={() => play(song)} className="stitch-list-row" disabled={pending}>
                        <span className={`w-6 shrink-0 tabular-nums stitch-mono-md ${index === 0 ? "text-accent" : ""}`}>
                          {index + 1}
                        </span>
                        <Artwork src={song.artworkUrl} alt="" className="h-11 w-11 shrink-0 rounded-[4px]" />
                        <span className="min-w-0 flex-1">
                          <span className="stitch-title-md block truncate">{song.title}</span>
                          <span className="stitch-body-sm block truncate">{song.artist}</span>
                        </span>
                        <span className="stitch-mono-sm shrink-0">{song.plays} {song.plays === 1 ? "play" : "plays"}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </>
        )}
      </PullToRefresh>
    </MobileScreen>
  );
}
