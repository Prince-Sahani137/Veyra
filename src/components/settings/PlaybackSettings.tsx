import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Monitor, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { VolumeControl } from "@/components/player/VolumeControl";
import { call } from "@/services/ipc";
import { lyricsService } from "@/services/lyrics";
import { playbackSettingsService } from "@/services/playbackSettings";
import { usePlayerStore } from "@/stores/playerStore";
import { isDemoEnabled } from "@/utils/env";
import { cn } from "@/utils/cn";

export function PlaybackSettings() {
  const queryClient = useQueryClient();
  const activeDevice = usePlayerStore((state) => state.snapshot.outputDevice);
  const gapless = usePlayerStore((state) => state.snapshot.gapless);
  const apply = usePlayerStore((state) => state.apply);
  const reportError = usePlayerStore((state) => state.reportError);
  const [pending, setPending] = useState(false);
  const [gaplessPending, setGaplessPending] = useState(false);
  const [lyricsPending, setLyricsPending] = useState(false);
  const [autoplayPending, setAutoplayPending] = useState(false);
  const [requestedId, setRequestedId] = useState<string | null>(null);
  const devices = useQuery({
    queryKey: ["player-devices"],
    queryFn: () => call("player_devices"),
    retry: false,
  });
  const lyricsOnline = useQuery({
    queryKey: ["lyrics-online"],
    queryFn: () => lyricsService.online(),
    retry: false,
  });
  const playback = useQuery({
    queryKey: ["playback-settings"],
    queryFn: () => playbackSettingsService.get(),
    retry: false,
  });
  const unsupported = isDemoEnabled();
  const selectedId = pending && requestedId !== null
    ? requestedId
    : activeDevice?.id ?? "";

  const selectDevice = async (deviceId: string) => {
    if (pending || unsupported) return;
    setPending(true);
    setRequestedId(deviceId);
    try {
      apply(await call("player_set_device", { deviceId: deviceId || null }));
      setRequestedId(null);
    } catch (error) {
      reportError(error);
      setRequestedId(null);
    } finally {
      setPending(false);
    }
  };

  const toggleGapless = async () => {
    if (gaplessPending || unsupported) return;
    setGaplessPending(true);
    try {
      apply(await call("player_set_gapless", { gapless: !gapless }));
    } catch (error) {
      reportError(error);
    } finally {
      setGaplessPending(false);
    }
  };

  const lyricsEnabled = lyricsOnline.data === true;
  const autoplay = playback.data?.autoplay ?? true;

  const toggleAutoplay = async () => {
    if (autoplayPending || !playback.isSuccess) return;
    setAutoplayPending(true);
    try {
      queryClient.setQueryData(["playback-settings"], await playbackSettingsService.setAutoplay(!autoplay));
    } catch (error) {
      reportError(error);
    } finally {
      setAutoplayPending(false);
    }
  };

  const toggleLyrics = async () => {
    if (lyricsPending || unsupported || !lyricsOnline.isSuccess) return;
    setLyricsPending(true);
    try {
      const enabled = await lyricsService.setOnline(!lyricsEnabled);
      queryClient.setQueryData(["lyrics-online"], enabled);
      void queryClient.invalidateQueries({ queryKey: ["lyrics"] });
    } catch (error) {
      reportError(error);
    } finally {
      setLyricsPending(false);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <VolumeControl />
        <span className="text-[11.5px] text-ink-3">Applied to native playback</span>
      </div>
      <div className="mt-4 max-w-[440px]">
        <label htmlFor="output-device" className="mb-2 flex items-center gap-1.5 text-[12px] text-ink-2">
          <Monitor size={13} strokeWidth={1.8} aria-hidden />
          Output device
        </label>
        {unsupported ? (
          <p className="text-[12px] leading-relaxed text-ink-3">
            Output device selection is unavailable in the browser demo. Use the desktop app to select a real audio output.
          </p>
        ) : devices.isPending ? (
          <p role="status" className="text-[12px] text-ink-3">Loading audio outputs…</p>
        ) : devices.isError ? (
          <div role="alert" className="flex items-start gap-2 text-[12px] leading-relaxed text-warning">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
            <span>Audio outputs are unavailable. {devices.error instanceof Error ? devices.error.message : "Try again later."}</span>
          </div>
        ) : devices.data.length === 0 ? (
          <p className="text-[12px] leading-relaxed text-ink-3">
            No audio output devices were found. Connect an output or check the system audio service.
          </p>
        ) : (
          <>
            <select
              id="output-device"
              aria-label="Output device"
              value={selectedId}
              disabled={pending}
              onChange={(event) => void selectDevice(event.target.value)}
              className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-[12px] text-ink focus:border-line-strong focus:outline-none disabled:opacity-60"
            >
              <option value="">System default{activeDevice === null ? " (active)" : ""}</option>
              {devices.data.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name}{device.isDefault ? " (system default)" : ""}{activeDevice?.id === device.id ? " (active)" : ""}
                </option>
              ))}
            </select>
            <p className="mt-2 text-[11.5px] leading-relaxed text-ink-3">
              {activeDevice ? `Active: ${activeDevice.name}` : "The system chooses the active output."}
              {pending ? " · Switching…" : ""}
            </p>
          </>
        )}
      </div>
      <div className="mt-5 flex max-w-[440px] items-start justify-between gap-6 border-t border-line/40 pt-4">
        <div>
          <span id="gapless-label" className="text-[12px] text-ink-2">Gapless playback</span>
          <p className="mt-1 text-[11.5px] leading-relaxed text-ink-3">
            Prebuffers the next queue item so album transitions have no silent drain.{" "}
            {unsupported
              ? "Unavailable in the browser demo."
              : "Off falls back to the normal track-change drain."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={gapless}
          aria-labelledby="gapless-label"
          disabled={unsupported || gaplessPending}
          onClick={() => void toggleGapless()}
          className={cn(
            "relative h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-50",
            gapless ? "border-line-strong bg-nav-active" : "border-line bg-hover",
          )}
        >
          <span
            className={cn(
              // Anchor the knob explicitly: an absolutely positioned child with
              // `left: auto` sits at its centred static position, so the old
              // translate pushed the "on" knob outside the 44px track.
              "absolute top-1/2 left-[3px] h-4 w-4 -translate-y-1/2 rounded-full bg-ink transition-transform",
              gapless ? "translate-x-5" : "translate-x-0",
            )}
          />
        </button>
      </div>
      <div className="mt-5 flex max-w-[440px] items-start justify-between gap-6 border-t border-line/40 pt-4">
        <div>
          <span id="autoplay-label" className="text-[12px] text-ink-2">Autoplay</span>
          <p className="mt-1 text-[11.5px] leading-relaxed text-ink-3">
            When the queue ends, continue with local tracks by the same artist or from your
            most-played library. Played in the last day are skipped. Stop never autoplays.
          </p>
          {playback.isError && (
            <p role="alert" className="mt-1 text-[11.5px] text-warning">
              The autoplay setting could not be read.
            </p>
          )}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={autoplay}
          aria-labelledby="autoplay-label"
          disabled={autoplayPending || !playback.isSuccess}
          onClick={() => void toggleAutoplay()}
          className={cn(
            "relative h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-50",
            autoplay ? "border-line-strong bg-nav-active" : "border-line bg-hover",
          )}
        >
          <span
            className={cn(
              "absolute top-1/2 left-[3px] h-4 w-4 -translate-y-1/2 rounded-full bg-ink transition-transform",
              autoplay ? "translate-x-5" : "translate-x-0",
            )}
          />
        </button>
      </div>
      <div className="mt-5 flex max-w-[440px] items-start justify-between gap-6 border-t border-line/40 pt-4">
        <div>
          <span id="lyrics-label" className="text-[12px] text-ink-2">Online lyrics</span>
          <p className="mt-1 text-[11.5px] leading-relaxed text-ink-3">
            Look up synced lyrics on LRCLIB when a local .lrc file is missing. Local files are always preferred.{" "}
            {unsupported ? "Unavailable in the browser demo." : "Results are cached per track."}
          </p>
          {lyricsOnline.isError && (
            <p role="alert" className="mt-1 text-[11.5px] text-warning">
              The lyrics setting could not be read.
            </p>
          )}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={lyricsEnabled}
          aria-labelledby="lyrics-label"
          disabled={unsupported || lyricsPending || !lyricsOnline.isSuccess}
          onClick={() => void toggleLyrics()}
          className={cn(
            "relative h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-50",
            lyricsEnabled ? "border-line-strong bg-nav-active" : "border-line bg-hover",
          )}
        >
          <span
            className={cn(
              "absolute top-1/2 left-[3px] h-4 w-4 -translate-y-1/2 rounded-full bg-ink transition-transform",
              lyricsEnabled ? "translate-x-5" : "translate-x-0",
            )}
          />
        </button>
      </div>
    </div>
  );
}
