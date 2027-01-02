import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Monitor, Save, Trash2, TriangleAlert, Wand2 } from "lucide-react";
import { useState } from "react";

import { VolumeControl } from "@/components/player/VolumeControl";
import { call } from "@/services/ipc";
import { lyricsService } from "@/services/lyrics";
import { playbackSettingsService, type ShuffleStyle } from "@/services/playbackSettings";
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
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileStatus, setProfileStatus] = useState<string | null>(null);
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
  const audioSettings = useQuery({
    queryKey: ["audio-settings"],
    queryFn: () => call("audio_settings"),
    retry: false,
  });
  const profiles = useQuery({
    queryKey: ["audio-profiles"],
    queryFn: () => call("audio_profiles"),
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

  const profileKey = activeDevice?.id ?? "default";
  const savedProfile = profiles.data?.[profileKey];

  const saveDeviceProfile = async () => {
    if (profileBusy || unsupported) return;
    setProfileBusy(true);
    setProfileStatus(null);
    try {
      const current = await call("audio_settings");
      const next = await call("audio_profile_save", { deviceId: activeDevice?.id ?? null, settings: current });
      queryClient.setQueryData(["audio-profiles"], next);
      setProfileStatus("Saved for this output.");
    } catch (error) {
      reportError(error);
    } finally {
      setProfileBusy(false);
    }
  };

  const applyDeviceProfile = async () => {
    if (!savedProfile || profileBusy || unsupported) return;
    setProfileBusy(true);
    setProfileStatus(null);
    try {
      const applied = await call("set_audio_settings", { settings: savedProfile });
      queryClient.setQueryData(["audio-settings"], applied);
      setProfileStatus("Applied saved sound profile.");
    } catch (error) {
      reportError(error);
    } finally {
      setProfileBusy(false);
    }
  };

  const deleteDeviceProfile = async () => {
    if (!savedProfile || profileBusy || unsupported) return;
    setProfileBusy(true);
    setProfileStatus(null);
    try {
      const next = await call("audio_profile_delete", { deviceId: activeDevice?.id ?? null });
      queryClient.setQueryData(["audio-profiles"], next);
      setProfileStatus("Removed the saved profile.");
    } catch (error) {
      reportError(error);
    } finally {
      setProfileBusy(false);
    }
  };

  const crossfadeMs = audioSettings.data?.crossfadeMs ?? 0;
  const [crossfadeDraft, setCrossfadeDraft] = useState<number | null>(null);
  const [crossfadeBusy, setCrossfadeBusy] = useState(false);
  const shownCrossfade = crossfadeDraft ?? crossfadeMs;

  const commitCrossfade = async (value: number) => {
    if (!audioSettings.data || crossfadeBusy || unsupported) return;
    setCrossfadeBusy(true);
    try {
      const applied = await call("set_audio_settings", {
        settings: { ...audioSettings.data, crossfadeMs: value },
      });
      queryClient.setQueryData(["audio-settings"], applied);
      setCrossfadeDraft(null);
    } catch (error) {
      reportError(error);
      setCrossfadeDraft(null);
    } finally {
      setCrossfadeBusy(false);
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

  const chooseShuffleStyle = async (style: ShuffleStyle) => {
    try {
      queryClient.setQueryData(["playback-settings"], await playbackSettingsService.setShuffleStyle(style));
    } catch (error) {
      reportError(error);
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
      {!unsupported && (
        <div className="mt-5 max-w-[440px] border-t border-line/40 pt-4">
          <span className="text-[12px] text-ink-2">Device sound profile</span>
          <p className="mt-1 text-[11.5px] leading-relaxed text-ink-3">
            Saves EQ, volume normalisation and crossfade for{" "}
            <span className="text-ink-2">{activeDevice?.name ?? "the system default output"}</span>. Saved
            profiles are applied automatically when you switch to that output.
          </p>
          {profiles.isError && (
            <p role="alert" className="mt-1 text-[11.5px] text-warning">
              Saved sound profiles could not be read.
            </p>
          )}
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={profileBusy || !profiles.isSuccess}
              onClick={() => void saveDeviceProfile()}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[11.5px] text-ink-2 transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
            >
              <Save size={12} aria-hidden />
              {savedProfile ? "Update profile" : "Save current sound"}
            </button>
            {savedProfile && (
              <>
                <button
                  type="button"
                  disabled={profileBusy}
                  onClick={() => void applyDeviceProfile()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[11.5px] text-ink-2 transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
                >
                  <Wand2 size={12} aria-hidden />
                  Apply saved
                </button>
                <button
                  type="button"
                  disabled={profileBusy}
                  onClick={() => void deleteDeviceProfile()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[11.5px] text-ink-3 transition-colors hover:bg-hover hover:text-warning disabled:opacity-50"
                >
                  <Trash2 size={12} aria-hidden />
                  Remove
                </button>
              </>
            )}
          </div>
          {profileStatus && <p className="mt-2 text-[11.5px] text-ink-3">{profileStatus}</p>}
        </div>
      )}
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
      <div className="mt-5 max-w-[440px] border-t border-line/40 pt-4">
        <div className="flex items-center justify-between gap-4">
          <label htmlFor="crossfade" className="text-[12px] text-ink-2">Crossfade</label>
          <span className="font-mono text-[11.5px] text-ink-2">
            {shownCrossfade === 0 ? "Off" : `${(shownCrossfade / 1000).toFixed(1)} s`}
          </span>
        </div>
        <input
          id="crossfade"
          type="range"
          min={0}
          max={12}
          step={0.5}
          value={shownCrossfade / 1000}
          disabled={unsupported || !audioSettings.isSuccess || crossfadeBusy}
          onChange={(event) => setCrossfadeDraft(Math.round(Number(event.target.value) * 1000))}
          onPointerUp={() => {
            if (crossfadeDraft !== null && crossfadeDraft !== crossfadeMs) void commitCrossfade(crossfadeDraft);
          }}
          onKeyUp={() => {
            if (crossfadeDraft !== null && crossfadeDraft !== crossfadeMs) void commitCrossfade(crossfadeDraft);
          }}
          className="mt-2 w-full accent-[var(--ink)] disabled:opacity-50"
        />
        <p className="mt-1 text-[11.5px] leading-relaxed text-ink-3">
          Fades the end of each track into the start of the next. Gapless prebuffering keeps the handoff seamless; zero leaves track boundaries untouched.
          {unsupported ? " Unavailable in the browser demo." : ""}
        </p>
        {audioSettings.isError && (
          <p role="alert" className="mt-1 text-[11.5px] text-warning">
            Crossfade could not be read.
          </p>
        )}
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
      <div className="mt-5 max-w-[440px] border-t border-line/40 pt-4">
        <label htmlFor="shuffle-style" className="text-[12px] text-ink-2">Shuffle style</label>
        <select
          id="shuffle-style"
          value={playback.data?.shuffleStyle ?? "random"}
          disabled={!playback.isSuccess}
          onChange={(event) => void chooseShuffleStyle(event.target.value as ShuffleStyle)}
          className="mt-2 h-9 w-full rounded-lg border border-line bg-surface px-3 text-[12px] text-ink focus:border-line-strong focus:outline-none disabled:opacity-60"
        >
          <option value="random">Random</option>
          <option value="balanced">Balanced: spaces out the same artist</option>
          <option value="fresh">Fresh: favours songs you haven't played lately</option>
        </select>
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
