import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { BarChart3 } from "lucide-react";

import { Artwork } from "@/components/artwork/Artwork";
import { CatalogueState } from "@/components/common/CatalogueState";
import { EmptyState } from "@/components/common/EmptyState";
import { PageHeader } from "@/components/common/PageHeader";
import { MobileStatsScreen } from "@/components/mobile/MobileStats";
import { PlayedRows, type PlayedRow } from "@/components/track/PlayedRows";
import { historyService } from "@/services/history";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { libraryKeys } from "@/stores/libraryStore";
import type { PlayHistoryEntry, SongStat } from "@/types/library";
import { parseTimestampMs } from "@/utils/format";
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
    <div className="rounded-[14px] border border-line bg-surface px-4 py-3">
      <p className="text-[11px] uppercase tracking-[0.08em] text-ink-3">{label}</p>
      <p className="mt-1 text-[22px] font-semibold tracking-[-0.02em] text-ink">{value}</p>
    </div>
  );
}

/** How often each song was really listened to. See `audio::listen` for what counts. */
export function StatsPage() {
  const stats = useQuery({ queryKey: libraryKeys.playStats(), queryFn: () => historyService.stats(200), staleTime: 0 });
  const history = useQuery({
    queryKey: libraryKeys.history(),
    queryFn: () => historyService.played(500),
    staleTime: 0,
  });
  const data = stats.data;
  // Be tolerant of older/mobile IPC payloads written before the current stats
  // DTO added both arrays. One missing collection must not crash the route.
  const songs = Array.isArray(data?.songs) ? data.songs : [];
  const artists = Array.isArray(data?.artists) ? data.artists : [];
  const albums = Array.isArray(data?.topAlbums) ? data.topAlbums : [];
  const genres = Array.isArray(data?.topGenres) ? data.topGenres : [];
  const totalPlays = finiteNumber(data?.totalPlays);
  const totalListenedMs = finiteNumber(data?.totalListenedMs);
  const uniqueSongs = finiteNumber(data?.uniqueSongs);
  const listened24h = finiteNumber(data?.listened24hMs);
  const listened7d = finiteNumber(data?.listened7dMs);
  const listened30d = finiteNumber(data?.listened30dMs);
  const streak = finiteNumber(data?.listeningStreakDays);
  // Keep the desktop activity buckets identical to the Android Stats graph.
  const days = useMemo(() => {
    const buckets = Array.from({ length: 7 }, () => 0);
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    for (const entry of (history.data ?? []) as PlayHistoryEntry[]) {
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
      return { value, max, letter: date.toLocaleDateString(undefined, { weekday: "short" }), today: index === 6 };
    });
  }, [history.data]);
  const mobile = useMediaQuery("(max-width: 767px)");
  if (mobile) return <MobileStatsScreen />;
  return (
    <div>
      <PageHeader eyebrow="Listening" title="Stats" description="A song counts once you have heard half of it, up to four minutes. Skipping or jumping to the end does not count, and each listen counts once." />
      <CatalogueState pending={stats.isPending || history.isPending} error={stats.error ?? history.error} onRetry={() => { void stats.refetch(); void history.refetch(); }}>
        {!data || totalPlays === 0 ? (
          <EmptyState icon={BarChart3} title="No counted plays yet" description="Listen to a song for about half its length and it will show up here." />
        ) : (
          <div className="space-y-10">
            <section aria-label="Listening activity for the last seven days" className="max-w-[720px] rounded-[14px] border border-line bg-surface p-4">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-[14px] font-semibold text-ink">Listening activity</h2>
                  <p className="mt-0.5 text-[11px] text-ink-3">Last 7 days · minutes listened per day</p>
                </div>
                <span className="text-[11px] text-ink-3">Today</span>
              </div>
              <div className="grid h-36 grid-cols-7 gap-3" role="img" aria-label={`Listening minutes over the last seven days: ${days.map((day) => `${day.letter} ${day.value} minutes`).join(", ")}`}>
                {days.map((day, index) => (
                  <div key={index} className="flex h-full min-w-0 flex-col items-center justify-end gap-1.5">
                    <span className="h-3 text-[10px] leading-3 tabular-nums text-ink-3">{day.value > 0 ? day.value : ""}</span>
                    <div className="flex min-h-0 w-full flex-1 items-end">
                      <div title={`${day.letter}: ${day.value} min`} className="w-full rounded-t-[5px]" style={{ height: `${Math.max(4, Math.round((day.value / day.max) * 100))}%`, background: day.value === 0 ? "var(--panel-2)" : `color-mix(in srgb, var(--accent) ${day.today ? 100 : 55}%, transparent)` }} />
                    </div>
                    <span className={`h-3 text-[10px] leading-3 ${day.today ? "font-semibold text-accent" : "text-ink-3"}`}>{day.letter}</span>
                  </div>
                ))}
              </div>
            </section>
            <div className="grid max-w-[720px] grid-cols-1 gap-3 sm:grid-cols-3">
              <Figure label="Plays" value={String(totalPlays)} />
              <Figure label="Time listened" value={hours(totalListenedMs)} />
              <Figure label="Different songs" value={String(uniqueSongs)} />
            </div>
            <section aria-label="Listening periods" className="max-w-[720px]">
              <h2 className="mb-3 text-[15px] font-semibold text-ink">Listening periods</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Figure label="Last 24 hours" value={hours(listened24h)} />
                <Figure label="Last 7 days" value={hours(listened7d)} />
                <Figure label="Last 30 days" value={hours(listened30d)} />
                <Figure label="Current streak" value={`${streak} ${streak === 1 ? "day" : "days"}`} />
              </div>
            </section>
            <section aria-label="Top songs">
              <h2 className="mb-3 text-[15px] font-semibold text-ink">Songs you played most</h2>
              <PlayedRows rows={songs.map(toRow)} label="Most played songs" />
            </section>
            <div className="grid max-w-[720px] gap-8 lg:grid-cols-2">
              {artists.length > 0 && (
                <section aria-label="Top artists">
                  <h2 className="mb-3 text-[15px] font-semibold text-ink">Top artists</h2>
                  <ol className="divide-y divide-line/60 rounded-[14px] border border-line">
                    {artists.map((artist, index) => (
                      <li key={artist.artist} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                        <span className="w-6 text-[11.5px] tabular-nums text-ink-3">{String(index + 1).padStart(2, "0")}</span>
                        <span className="min-w-0 flex-1 truncate font-medium text-ink">{artist.artist}</span>
                        <span className="text-[12px] text-ink-3">{artist.songs} {artist.songs === 1 ? "song" : "songs"}</span>
                        <span className="w-20 text-right text-[12px] font-semibold tabular-nums text-ink">{artist.plays} {artist.plays === 1 ? "play" : "plays"}</span>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
              {albums.length > 0 && (
                <section aria-label="Top albums">
                  <h2 className="mb-3 text-[15px] font-semibold text-ink">Top albums</h2>
                  <ol className="divide-y divide-line/60 rounded-[14px] border border-line">
                    {albums.map((album, index) => (
                      <li key={`${album.artist}-${album.album}`} className="flex items-center gap-3 px-4 py-2 text-[13px]">
                        <span className="w-5 text-[11.5px] tabular-nums text-ink-3">{String(index + 1).padStart(2, "0")}</span>
                        <Artwork src={album.artworkUrl} alt="" className="h-9 w-9 shrink-0 rounded-[6px]" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-ink">{album.album}</span>
                          <span className="block truncate text-[11.5px] text-ink-3">{album.artist}</span>
                        </span>
                        <span className="shrink-0 text-right text-[12px] font-semibold tabular-nums text-ink">{album.plays} {album.plays === 1 ? "play" : "plays"}</span>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
            </div>
            {genres.length > 0 && (
              <section aria-label="Top genres" className="max-w-[720px]">
                <h2 className="mb-3 text-[15px] font-semibold text-ink">Top genres</h2>
                <div className="flex flex-wrap gap-2">
                  {genres.map((genre) => (
                    <span key={genre.genre} className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-[12px] text-ink-2">
                      {genre.genre}
                      <span className="text-[11px] tabular-nums text-ink-3">{genre.plays}</span>
                    </span>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </CatalogueState>
    </div>
  );
}
