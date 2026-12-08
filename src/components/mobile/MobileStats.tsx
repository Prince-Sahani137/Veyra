import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import { Artwork } from "@/components/artwork/Artwork";
import { MobileEmpty, MobileScreen, SkeletonList, SymbolIcon } from "@/components/mobile/MobileUI";
import { historyService } from "@/services/history";
import { usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import { libraryKeys } from "@/stores/libraryStore";
import type { PlayStats, SongStat } from "@/types/library";
import type { PlayRef } from "@/types/models";
import { formatDuration } from "@/utils/format";
import { parsePlayRef } from "@/utils/online";
import { PullToRefresh } from "@/components/mobile/PullToRefresh";

function listeningLabel(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  return `${hours >= 10 ? Math.round(hours) : hours.toFixed(1)} hrs`;
}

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
    queryFn: () => historyService.played(),
    staleTime: 0,
  });
  const playRefs = usePlayerStore((state) => state.playRefs);
  const pending = usePlayerStore((state) => state.pending);

  // All-time stats from the backend
  const totalMs = stats.data?.totalListenedMs ?? 0;
  const totalPlays = stats.data?.totalPlays ?? 0;
  const uniqueSongs = stats.data?.uniqueSongs ?? 0;

  // Top songs from all-time stats (already aggregated by backend)
  const topSongs = useMemo(() => (stats.data?.songs ?? []).slice(0, 10), [stats.data]);

  // Top artists from all-time stats
  const topArtists = useMemo(() => (stats.data?.artists ?? []).slice(0, 4), [stats.data]);

  // Recent activity from history (last 10 entries)
  const recentActivity = useMemo(() => (history.data ?? []).slice(0, 10), [history.data]);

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
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-[12px] bg-panel-2 p-3">
                  <span className="stitch-mono-sm text-ink-3">Unique Songs</span>
                  <p className="stitch-headline-sm tabular-nums">{uniqueSongs}</p>
                </div>
                <div className="rounded-[12px] bg-panel-2 p-3">
                  <span className="stitch-mono-sm text-ink-3">Total Plays</span>
                  <p className="stitch-headline-sm tabular-nums">{totalPlays}</p>
                </div>
                <div className="rounded-[12px] bg-panel-2 p-3">
                  <span className="stitch-mono-sm text-ink-3">Time Listened</span>
                  <p className="stitch-headline-sm tabular-nums">{listeningLabel(totalMs)}</p>
                </div>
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

            {topArtists.length > 0 && (
              <section aria-labelledby="top-artists-heading" className="flex flex-col gap-2.5">
                <h2 id="top-artists-heading" className="stitch-headline-md">
                  Top Artists
                </h2>
                <div className="grid grid-cols-2 gap-2.5">
                  {topArtists.map((artist) => (
                    <div key={artist.artist} className="stitch-card flex items-center gap-2.5 p-3">
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-panel-2 text-accent">
                        <SymbolIcon name="person" filled className="text-[20px]" />
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="stitch-title-md truncate">{artist.artist}</span>
                        <span className="stitch-mono-sm">
                          {artist.plays} {artist.plays === 1 ? "play" : "plays"}
                          {artist.songs > 1 ? ` · ${artist.songs} songs` : ""}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section aria-labelledby="recent-activity-heading" className="flex flex-col gap-2">
              <h2 id="recent-activity-heading" className="stitch-headline-md">
                Recent Activity
              </h2>
              <ul className="stitch-divide">
                {recentActivity.map((entry) => (
                  <li key={entry.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0 flex flex-col">
                      <span className="stitch-body-md truncate">
                        {entry.title} · {entry.artist}
                      </span>
                      <span className="stitch-body-sm">
                        {entry.sourceId ?? (entry.trackId ? "Local" : "Online")} · {relative(entry.playedAt)}
                      </span>
                    </div>
                    <span className="stitch-mono-sm shrink-0">
                      {formatDuration(entry.durationMs ?? entry.msPlayed)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </PullToRefresh>
    </MobileScreen>
  );
}

function relative(iso: string): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}