import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { Artwork } from "@/components/artwork/Artwork";
import { MobileEmpty, MobileScreen, SkeletonList, SymbolIcon } from "@/components/mobile/MobileUI";
import { historyService } from "@/services/history";
import { usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import { libraryKeys } from "@/stores/libraryStore";
import { PullToRefresh } from "@/components/mobile/PullToRefresh";
import type { PlayHistoryEntry, PlayStats, SongStat } from "@/types/library";
import type { PlayRef } from "@/types/models";
import { formatDuration } from "@/utils/format";
import { parsePlayRef } from "@/utils/online";

type Period = "week" | "month" | "all";

const PERIODS: { id: Period; label: string; days: number | null }[] = [
  { id: "week", label: "Week", days: 7 },
  { id: "month", label: "Month", days: 30 },
  { id: "all", label: "All Time", days: null },
];

const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];

function listeningLabel(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  return `${hours >= 10 ? Math.round(hours) : hours.toFixed(1)} hrs`;
}

function cutoffFor(period: Period): number {
  const days = PERIODS.find((entry) => entry.id === period)?.days;
  return days === null || days === undefined ? 0 : Date.now() - days * 86_400_000;
}

function refFor(song: SongStat): PlayRef | null {
  if (song.trackId) return { kind: "local", trackId: song.trackId };
  return parsePlayRef(song.playRef);
}

/** Stats screen: period filters, activity bars, most played, artists, recent plays. */
export function MobileStatsScreen() {
  const [period, setPeriod] = useState<Period>("month");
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

  const entries = useMemo<PlayHistoryEntry[]>(
    () => (history.data ?? []).filter((entry) => Date.parse(entry.playedAt) >= cutoffFor(period)),
    [history.data, period],
  );

  const songs = useMemo(() => {
    // Aggregate play counts from filtered entries for accurate period-specific stats
    const songMap = new Map<string, { key: string; title: string; artist: string; album: string; artworkUrl: string | null; trackId: string | null; playRef: any; plays: number; listenedMs: number; lastPlayedAt: string }>();
    for (const entry of entries) {
      const key = entry.trackId ?? `${entry.title}|${entry.artist}`;
      const existing = songMap.get(key);
      if (existing) {
        existing.plays += 1;
        existing.listenedMs += entry.msPlayed || 0;
        if (Date.parse(entry.playedAt) > Date.parse(existing.lastPlayedAt)) {
          existing.lastPlayedAt = entry.playedAt;
        }
      } else {
        songMap.set(key, {
          key,
          title: entry.title,
          artist: entry.artist,
          album: entry.album ?? "",
          artworkUrl: entry.artworkUrl ?? null,
          trackId: entry.trackId,
          playRef: entry.playRef,
          plays: 1,
          listenedMs: entry.msPlayed || 0,
          lastPlayedAt: entry.playedAt,
        });
      }
    }
    return Array.from(songMap.values())
      .sort((a, b) => b.plays - a.plays || Date.parse(b.lastPlayedAt) - Date.parse(a.lastPlayedAt))
      .slice(0, 5);
  }, [entries]);

  const artists = useMemo(() => {
    interface ArtistAccumulator {
      artist: string;
      plays: number;
      songs: number;
      listenedMs: number;
      songIds: Set<string>;
    }
    const artistMap = new Map<string, ArtistAccumulator>();
    for (const entry of entries) {
      const existing = artistMap.get(entry.artist);
      if (existing) {
        existing.plays += 1;
        existing.listenedMs += entry.msPlayed || 0;
        if (!existing.songIds.has(entry.trackId ?? entry.title)) {
          existing.songIds.add(entry.trackId ?? entry.title);
          existing.songs += 1;
        }
      } else {
        const songIds = new Set<string>();
        songIds.add(entry.trackId ?? entry.title);
        artistMap.set(entry.artist, {
          artist: entry.artist,
          plays: 1,
          songs: 1,
          listenedMs: entry.msPlayed || 0,
          songIds,
        });
      }
    }
    return Array.from(artistMap.values())
      .map(({ songIds, ...rest }) => rest)
      .sort((a, b) => b.plays - a.plays)
      .slice(0, 4);
  }, [entries]);

  const playedMs = entries.reduce((sum, entry) => sum + Math.max(0, entry.msPlayed || 0), 0);
  const totalMs = period === "all" ? stats.data?.totalListenedMs ?? playedMs : playedMs;
  const totalPlays = period === "all" ? stats.data?.totalPlays ?? entries.length : entries.length;

  const days = useMemo(() => {
    const buckets = Array.from({ length: 7 }, () => 0);
    const now = new Date();
    for (const entry of history.data ?? []) {
      const at = new Date(entry.playedAt);
      const age = Math.floor((now.getTime() - at.getTime()) / 86_400_000);
      if (age >= 0 && age < 7) {
        const slot = 6 - age;
        buckets[slot] = (buckets[slot] ?? 0) + Math.max(1, Math.round((entry.msPlayed || 0) / 60_000));
      }
    }
    const max = Math.max(1, ...buckets);
    return buckets.map((value, index) => {
      const date = new Date(now.getTime() - (6 - index) * 86_400_000);
      return { value, max, letter: DAY_LETTERS[date.getDay()]!, today: index === 6 };
    });
  }, [history.data]);

  const play = (song: SongStat) => {
    const ref = refFor(song);
    if (ref && !pending) void playRefs([ref]);
  };

  const queryClient = useQueryClient();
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
        <div className="flex items-center gap-2" role="tablist" aria-label="Time period">
          {PERIODS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={period === entry.id}
              onClick={() => setPeriod(entry.id)}
              className="stitch-pill px-4"
              data-active={period === entry.id ? "true" : undefined}
            >
              {entry.label}
            </button>
          ))}
        </div>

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
              className="grid h-28 grid-cols-7 items-end gap-2 pt-2"
              role="img"
              aria-label="Listening activity for the last seven days"
            >
              {days.map((day, index) => (
                <div key={index} className="flex h-full flex-col items-center justify-end gap-1.5">
                  <div
                    className="w-full rounded-[4px]"
                    style={{
                      height: `${Math.max(8, Math.round((day.value / day.max) * 100))}%`,
                      background:
                        day.value === 0
                          ? "var(--panel-2)"
                          : `color-mix(in srgb, var(--accent) ${day.today ? 100 : 55}%, transparent)`,
                    }}
                  />
                  <span className={day.today ? "stitch-mono-sm text-accent" : "stitch-mono-sm"}>{day.letter}</span>
                </div>
              ))}
            </div>
          </section>

          {songs.length > 0 && (
          <section aria-labelledby="top-songs-heading" className="flex flex-col gap-2.5">
            <h2 id="top-songs-heading" className="stitch-headline-md">
              Most Played Songs
            </h2>
            <ol className="flex flex-col gap-1">
              {songs.map((song, index) => (
                <li key={song.key}>
                  <button type="button" onClick={() => play(song)} className="stitch-list-row" disabled={pending}>
                    <span className={`w-5 shrink-0 tabular-nums stitch-mono-md ${index === 0 ? "text-accent" : ""}`}>
                      {index + 1}
                    </span>
                    <Artwork src={song.artworkUrl} alt="" className="h-11 w-11 shrink-0 rounded-[4px]" />
                    <span className="min-w-0 flex-1">
                      <span className="stitch-title-md block truncate">{song.title}</span>
                      <span className="stitch-body-sm block truncate">{song.artist}</span>
                    </span>
                    <span className="stitch-mono-sm shrink-0">{song.plays}</span>
                  </button>
                </li>
              ))}
            </ol>
          </section>
          )}

          {artists.length > 0 && (
            <section aria-labelledby="top-artists-heading" className="flex flex-col gap-2.5">
              <h2 id="top-artists-heading" className="stitch-headline-md">
                Top Artists
              </h2>
              <div className="grid grid-cols-2 gap-2.5">
                {artists.map((artist) => (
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
            <div className="flex items-center justify-between">
              <h2 id="recent-activity-heading" className="stitch-headline-md">
                Recent Activity
              </h2>
              <a href="#/recent" className="stitch-section-action">
                See all
              </a>
            </div>
            <ul className="stitch-divide">
              {(history.data ?? []).slice(0, 6).map((entry) => (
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
