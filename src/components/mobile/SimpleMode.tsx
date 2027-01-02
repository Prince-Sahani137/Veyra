import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import { Artwork } from "@/components/artwork/Artwork";
import { SymbolIcon } from "@/components/mobile/MobileUI";
import { useLocalCatalogue } from "@/hooks/useLibraryData";
import { providers } from "@/services/providers";
import { useOnlineLikesStore } from "@/stores/onlineLikesStore";
import { usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";
import type { PlayRef } from "@/types/models";
import type { ProviderTrack } from "@/types/providers";
import { formatClock } from "@/utils/mobileFormat";

interface SimpleItem {
  key: string;
  title: string;
  artist: string;
  artworkUrl: string | null;
  ref: PlayRef;
}

const PAGE = 60;

function providerRef(track: ProviderTrack): PlayRef {
  return { kind: "provider", track };
}

/**
 * "Simple mode": a deliberately pared-back phone screen for listeners who only
 * want big play/pause/next buttons, a large now-playing view and a plain list
 * of songs. No navigation, lyrics, equalizer or settings chrome competes for
 * attention; the Settings button leaves the mode for setup.
 */
export function SimpleMode() {
  const navigate = useNavigate();
  const setSimpleMode = useUiStore((state) => state.setSimpleMode);

  const track = usePlayerStore((state) => state.snapshot.track);
  const status = usePlayerStore((state) => state.snapshot.status);
  const positionMs = usePlayerStore((state) => state.snapshot.positionMs);
  const durationMs = usePlayerStore((state) => state.snapshot.durationMs);
  const volume = usePlayerStore((state) => state.snapshot.volume);
  const muted = usePlayerStore((state) => state.snapshot.muted);
  const pending = usePlayerStore((state) => state.pending);
  const playRefs = usePlayerStore((state) => state.playRefs);
  const toggle = usePlayerStore((state) => state.toggle);
  const next = usePlayerStore((state) => state.next);
  const previous = usePlayerStore((state) => state.previous);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const toggleMuted = usePlayerStore((state) => state.toggleMuted);

  const catalogue = useLocalCatalogue({ sort: "title", pageSize: 300 });
  const onlineLikes = useOnlineLikesStore((state) => state.tracks);

  const items = useMemo<SimpleItem[]>(() => {
    const local: SimpleItem[] = catalogue.data.map((entry) => ({
      key: `local:${entry.id}`,
      title: entry.title || "Untitled",
      artist: entry.artist || "Unknown artist",
      artworkUrl: entry.artworkUrl,
      ref: { kind: "local", trackId: entry.id },
    }));
    const liked: SimpleItem[] = onlineLikes
      .filter((entry) => entry.provider === "ytmusic" || entry.provider === "jamendo")
      .map((entry) => ({
        key: `provider:${entry.provider}:${entry.id}`,
        title: entry.title || "Untitled",
        artist: entry.artist || "Unknown artist",
        artworkUrl: entry.artworkUrl,
        ref: providerRef(entry),
      }));
    return [...local, ...liked].sort((a, b) => a.title.localeCompare(b.title));
  }, [catalogue.data, onlineLikes]);

  const [visible, setVisible] = useState(PAGE);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SimpleItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [spotifyReady, setSpotifyReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const overview = await providers.overview();
        const spotify = overview.providers.find((provider) => provider.id === "spotify");
        if (!spotify?.connected || !spotify.capabilities.searchTracks) return;
        const playbackConnected = await providers.spotify.playbackStatus();
        if (!cancelled) setSpotifyReady(playbackConnected);
      } catch {
        // Searching still works with YouTube Music when Spotify setup cannot be read.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const playing = status === "playing" || status === "buffering";
  const percent = durationMs > 0 ? Math.min(100, Math.max(0, (positionMs / durationMs) * 100)) : 0;

  const runSearch = async (event: FormEvent) => {
    event.preventDefault();
    const text = query.trim();
    if (!text) {
      setResults(null);
      setSearchError(null);
      return;
    }
    setSearching(true);
    setSearchError(null);
    try {
      const requests = [
        providers.search(
          "ytmusic",
          text,
          { tracks: true, albums: false, artists: false },
          12,
        ),
      ];
      if (spotifyReady) {
        requests.push(
          providers.search(
            "spotify",
            text,
            { tracks: true, albums: false, artists: false },
            12,
          ),
        );
      }
      const settled = await Promise.allSettled(requests);
      const found: SimpleItem[] = [];
      const seen = new Set<string>();
      let firstFailure: unknown = null;
      for (const outcome of settled) {
        if (outcome.status === "rejected") {
          firstFailure ??= outcome.reason;
          continue;
        }
        for (const entry of outcome.value.tracks) {
          const key = `provider:${entry.provider}:${entry.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          found.push({
            key,
            title: entry.title || "Untitled",
            artist: entry.artist || "Unknown artist",
            artworkUrl: entry.artworkUrl,
            ref: providerRef(entry),
          });
        }
      }
      if (settled.every((outcome) => outcome.status === "rejected")) {
        throw firstFailure;
      }
      setResults(found);
    } catch (error) {
      setSearchError(error instanceof Error ? error.message : "Search failed. Please try again.");
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const clearSearch = () => {
    setQuery("");
    setResults(null);
    setSearchError(null);
  };

  const openSettings = () => {
    setSimpleMode(false);
    navigate("/settings");
  };

  const adjustVolume = async (delta: number) => {
    if (muted) await toggleMuted();
    const target = Math.min(1, Math.max(0.05, Math.round((volume + delta) * 100) / 100));
    await setVolume(target);
  };

  const shown = results ?? items;
  const listTitle = results !== null ? `Results for “${query.trim()}”` : "My Songs";

  const playItem = (index: number) => {
    if (pending) return;
    if (shown.length === 0) return;
    void playRefs(
      shown.map((entry) => entry.ref),
      index,
    );
  };

  return (
    <div
      data-mobile-ui="true"
      className="flex h-dvh w-full flex-col overflow-hidden bg-canvas text-ink"
    >
      <header className="mx-auto flex w-full max-w-md shrink-0 items-center justify-between gap-3 px-4 pb-2 pt-[max(env(safe-area-inset-top,0px),0.75rem)]">
        <span className="text-[18px] font-extrabold tracking-[0.16em] text-ink-2">
          VEYRA
        </span>
        <button
          type="button"
          onClick={openSettings}
          className="flex h-12 items-center gap-2 rounded-full border-2 border-line px-4 text-[16px] font-bold text-ink-2 active:scale-95"
        >
          <SymbolIcon name="settings" className="text-[22px]" />
          Settings
        </button>
      </header>

      <section
        aria-label="Now playing"
        className="mx-auto flex w-full max-w-md shrink-0 flex-col items-center gap-3 px-4"
      >
        <div className="relative flex h-[clamp(112px,25vh,230px)] w-[clamp(112px,25vh,230px)] items-center justify-center overflow-hidden rounded-3xl bg-raised shadow-lg">
          {track ? (
            <Artwork
              src={track.artworkUrl}
              alt={`${track.title} artwork`}
              priority
              className="h-full w-full"
            />
          ) : (
            <span
              role="img"
              aria-label="No song playing"
              className="grid h-full w-full place-items-center text-ink-3"
            >
              <SymbolIcon name="music_note" className="text-[64px]" />
            </span>
          )}
        </div>

        <div className="min-h-[74px] w-full text-center">
          <h1
            aria-live="polite"
            className="line-clamp-2 text-balance text-[27px] font-extrabold leading-[1.12] text-ink"
          >
            {track?.title ?? "Nothing playing"}
          </h1>
          <p className="mt-1 truncate text-[19px] font-semibold text-ink-2">
            {track?.artist ?? "Pick a song below"}
          </p>
        </div>

        <div className="w-full" aria-hidden={!track}>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-panel-2">
            <div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
          </div>
          <div className="mt-1.5 flex justify-between text-[16px] font-semibold text-ink-2">
            <span>{formatClock(positionMs)}</span>
            <span>{track ? (status === "buffering" ? "Loading…" : formatClock(durationMs)) : ""}</span>
          </div>
        </div>

        <div className="flex w-full items-stretch justify-center gap-3">
          <button
            type="button"
            aria-label="Previous song"
            disabled={pending}
            onClick={() => void previous()}
            className="flex h-24 w-[84px] flex-col items-center justify-center gap-0.5 rounded-3xl border-2 border-line-strong bg-raised text-ink active:scale-95 disabled:opacity-50"
          >
            <SymbolIcon name="skip_previous" className="text-[38px]" filled />
            <span className="text-[14px] font-bold">Back</span>
          </button>
          <button
            type="button"
            aria-label={playing ? "Pause" : "Play"}
            disabled={pending || !track}
            onClick={() => void toggle()}
            className="flex h-24 min-w-0 flex-1 max-w-[190px] flex-col items-center justify-center gap-0.5 rounded-3xl bg-accent text-on-accent shadow-lg active:scale-95 disabled:opacity-50"
          >
            <SymbolIcon
              name={playing ? "pause" : "play_arrow"}
              className="text-[48px]"
              filled
              weight={600}
            />
            <span className="text-[16px] font-extrabold leading-none">
              {playing ? "Pause" : "Play"}
            </span>
          </button>
          <button
            type="button"
            aria-label="Next song"
            disabled={pending}
            onClick={() => void next()}
            className="flex h-24 w-[84px] flex-col items-center justify-center gap-0.5 rounded-3xl border-2 border-line-strong bg-raised text-ink active:scale-95 disabled:opacity-50"
          >
            <SymbolIcon name="skip_next" className="text-[38px]" filled />
            <span className="text-[14px] font-bold">Next</span>
          </button>
        </div>

        <div className="flex w-full items-center gap-2.5">
          <button
            type="button"
            aria-label="Quieter"
            onClick={() => void adjustVolume(-0.1)}
            className="flex h-14 flex-1 items-center justify-center gap-1.5 rounded-2xl border-2 border-line-strong bg-raised text-[17px] font-bold text-ink active:scale-95"
          >
            <SymbolIcon name="volume_down" className="text-[24px]" />
            Quieter
          </button>
          <span className="w-14 shrink-0 text-center text-[16px] font-bold text-ink-2">
            {muted ? "Muted" : `${Math.round(volume * 100)}%`}
          </span>
          <button
            type="button"
            aria-label="Louder"
            onClick={() => void adjustVolume(0.1)}
            className="flex h-14 flex-1 items-center justify-center gap-1.5 rounded-2xl border-2 border-line-strong bg-raised text-[17px] font-bold text-ink active:scale-95"
          >
            <SymbolIcon name="volume_up" className="text-[24px]" />
            Louder
          </button>
        </div>
      </section>

      <div className="mx-auto mt-3 flex min-h-0 w-full max-w-md flex-1 flex-col gap-2 px-4 pb-[max(env(safe-area-inset-bottom,0px),0.75rem)]">
        <form role="search" onSubmit={(event) => void runSearch(event)} className="flex shrink-0 gap-2">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search a song"
            aria-label="Search for a song"
            enterKeyHint="search"
            className="h-14 min-w-0 flex-1 rounded-2xl border-2 border-line-strong bg-raised px-4 text-[19px] font-semibold text-ink outline-none placeholder:text-ink-3 focus:border-ink-2"
          />
          <button
            type="submit"
            disabled={searching}
            className="flex h-14 shrink-0 items-center gap-1.5 rounded-2xl bg-accent px-4 text-[17px] font-extrabold text-on-accent active:scale-95 disabled:opacity-50"
          >
            <SymbolIcon name="search" className="text-[24px]" />
            {searching ? "…" : "Search"}
          </button>
        </form>

        <div className="flex shrink-0 items-center justify-between gap-3 px-1">
          <h2 className="truncate text-[20px] font-extrabold text-ink">{listTitle}</h2>
          {results !== null ? (
            <button
              type="button"
              onClick={clearSearch}
              className="flex h-11 shrink-0 items-center gap-1 rounded-full border-2 border-line px-4 text-[15px] font-bold text-ink-2 active:scale-95"
            >
              <SymbolIcon name="close" className="text-[20px]" />
              Clear
            </button>
          ) : (
            <span className="shrink-0 text-[15px] font-semibold text-ink-3">
              {items.length} songs
            </span>
          )}
        </div>

        {searchError ? (
          <p role="alert" className="rounded-2xl border-2 border-line bg-raised p-4 text-[17px] font-semibold text-ink-2">
            {searchError}
          </p>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
          {shown.length === 0 ? (
            <div className="flex flex-col items-center gap-4 rounded-3xl border-2 border-line bg-raised px-5 py-8 text-center">
              <SymbolIcon name="music_note" className="text-[52px] text-ink-3" />
              <p className="text-[21px] font-extrabold text-ink">
                {results !== null
                  ? searching
                    ? "Searching…"
                    : "No songs found"
                  : catalogue.isLoading
                    ? "Loading songs…"
                    : "No songs yet"}
              </p>
              {results === null && !catalogue.isLoading ? (
                <>
                  <p className="text-[17px] leading-snug text-ink-2">
                    Use the search box above, or open Settings to add music.
                  </p>
                  <button
                    type="button"
                    onClick={openSettings}
                    className="flex h-16 w-full items-center justify-center gap-2 rounded-2xl bg-accent text-[19px] font-extrabold text-on-accent active:scale-95"
                  >
                    <SymbolIcon name="settings" className="text-[26px]" />
                    Open Settings
                  </button>
                </>
              ) : null}
            </div>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {shown.slice(0, visible).map((entry, index) => {
                const active =
                  entry.ref.kind === "local"
                    ? track?.isLocal === true && track.id === entry.ref.trackId
                    : track?.id === `${entry.ref.track.provider}:${entry.ref.track.id}`;
                return (
                  <li key={entry.key}>
                    <button
                      type="button"
                      onClick={() => playItem(index)}
                      disabled={pending}
                      aria-label={`Play ${entry.title} by ${entry.artist}`}
                      className={`flex min-h-[78px] w-full items-center gap-3.5 rounded-2xl border-2 px-3.5 py-2.5 text-left active:scale-[0.99] disabled:opacity-60 ${
                        active
                          ? "border-accent bg-accent/15"
                          : "border-line bg-raised"
                      }`}
                    >
                      <span className="relative block h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-panel">
                        {entry.artworkUrl ? (
                          <Artwork src={entry.artworkUrl} alt="" className="h-full w-full" />
                        ) : (
                          <span className="grid h-full w-full place-items-center text-ink-3">
                            <SymbolIcon name="music_note" className="text-[28px]" />
                          </span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[21px] font-extrabold leading-tight text-ink">
                          {entry.title}
                        </span>
                        <span className="mt-1 block truncate text-[17px] font-semibold leading-tight text-ink-2">
                          {active ? "Playing now" : entry.artist}
                        </span>
                      </span>
                      <span
                        aria-hidden="true"
                        className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-accent text-on-accent"
                      >
                        <SymbolIcon
                          name={active && playing ? "graphic_eq" : "play_arrow"}
                          className="text-[30px]"
                          filled
                        />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {results === null && shown.length > visible ? (
            <button
              type="button"
              onClick={() => setVisible((count) => count + PAGE)}
              className="mt-3 flex h-16 w-full items-center justify-center gap-2 rounded-2xl border-2 border-line-strong bg-raised text-[18px] font-extrabold text-ink active:scale-95"
            >
              <SymbolIcon name="expand_more" className="text-[26px]" />
              Show more songs
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
