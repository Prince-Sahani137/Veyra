import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, SlidersHorizontal } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";

import { call } from "@/services/ipc";
import { usePlayerStore } from "@/stores/playerStore";
import type { AudioSettings, NormalizationMode } from "@/types/models";
import { isDemoEnabled } from "@/utils/env";
import { cn } from "@/utils/cn";

const FREQUENCIES = [
  "31 Hz",
  "62 Hz",
  "125 Hz",
  "250 Hz",
  "500 Hz",
  "1 kHz",
  "2 kHz",
  "4 kHz",
  "8 kHz",
  "16 kHz",
];

interface Preset {
  id: string;
  label: string;
  bands: number[];
}

const PRESETS: Preset[] = [
  { id: "flat", label: "Flat", bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: "bass", label: "Bass boost", bands: [6, 5, 3, 1, 0, 0, 0, 0, 0, 0] },
  { id: "vocal", label: "Vocal", bands: [-2, -1, 0, 2, 4, 3, 1, 0, -1, -2] },
  { id: "rock", label: "Rock", bands: [4, 3, 1, -1, -2, 0, 2, 4, 5, 5] },
  { id: "electronic", label: "Electronic", bands: [5, 4, 2, 0, -1, 1, 2, 3, 4, 5] },
  { id: "podcast", label: "Podcast", bands: [-4, -3, -1, 2, 3, 3, 2, 1, 0, -2] },
  { id: "classical", label: "Classical", bands: [2, 1, 0, 0, 0, 0, 0, 1, 2, 3] },
];

const NORMALIZATION: { value: NormalizationMode; label: string; hint: string }[] = [
  { value: "off", label: "Off", hint: "Leave the file's own levels untouched." },
  { value: "track", label: "Track", hint: "Match loudness from REPLAYGAIN_TRACK_GAIN tags." },
  { value: "album", label: "Album", hint: "Keep an album's relative dynamics using album gain." },
];

function flat(): AudioSettings {
  return {
    eqEnabled: false,
    eqPreampDb: 0,
    eqBands: FREQUENCIES.map(() => 0),
    normalization: "off",
    crossfadeMs: 0,
  };
}

function same(left: AudioSettings | null, right: AudioSettings | null) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function signed(value: number) {
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}`;
}

function Toggle({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-50",
        checked ? "border-line-strong bg-nav-active" : "border-line bg-hover",
      )}
    >
      <span
        className={cn(
          "absolute top-1/2 left-[3px] h-4 w-4 -translate-y-1/2 rounded-full bg-ink transition-transform",
          checked ? "translate-x-5" : "translate-x-0",
        )}
      />
    </button>
  );
}

function SpectrumBars({ active }: { active: boolean }) {
  const [levels, setLevels] = useState<number[]>(() => Array.from({ length: 16 }, () => 0));
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      void call("audio_spectrum")
        .then((next) => {
          if (!cancelled) setLevels(Array.isArray(next) ? next : []);
        })
        .catch(() => {
          if (!cancelled) setLevels(Array.from({ length: 16 }, () => 0));
        })
        .finally(() => {
          if (!cancelled) timer = setTimeout(tick, 70);
        });
    };
    timer = setTimeout(tick, 0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [active]);
  return (
    <div className="mt-5 border-t border-line/40 pt-4">
      <div className="flex items-center justify-between">
        <span className="text-[11px] uppercase tracking-[0.12em] text-ink-3">Live spectrum</span>
        {!active && <span className="text-[11px] text-ink-3">Desktop playback only</span>}
      </div>
      <div
        aria-hidden
        data-testid="spectrum-visualizer"
        className="mt-2 flex h-24 max-w-[560px] items-end gap-[3px] overflow-hidden rounded-[10px] border border-line bg-canvas/50 px-2 pt-3 pb-2"
      >
        {levels.map((level, index) => (
          <span
            key={index}
            className="min-w-0 flex-1 rounded-t-[3px] bg-gradient-to-t from-[color-mix(in_srgb,var(--ink)_30%,transparent)] to-ink transition-[height] duration-75 ease-out"
            style={{ height: `${Math.max(3, Math.round(Math.min(1, Math.max(0, level)) * 100))}%` }}
          />
        ))}
      </div>
    </div>
  );
}

export function EqualizerSettings() {
  const queryClient = useQueryClient();
  const reportError = usePlayerStore((state) => state.reportError);
  const unsupported = isDemoEnabled();
  const { data, isPending, isError } = useQuery({
    queryKey: ["audio-settings"],
    queryFn: () => call("audio_settings"),
    retry: false,
  });
  const [draft, setDraft] = useState<AudioSettings | null>(null);
  const [saved, setSaved] = useState<AudioSettings | null>(null);
  const [saving, setSaving] = useState(false);
  // Before the first edit the fetched value is both the draft and the saved
  // baseline, so no write is scheduled just for opening the page.
  const current = draft ?? data ?? null;
  const baseline = saved ?? data ?? null;

  // Debounced write: dragging a slider updates the UI immediately but only
  // sends one IPC call once the value settles.
  useEffect(() => {
    if (!current || !baseline || same(current, baseline)) return;
    const timer = setTimeout(() => {
      setSaving(true);
      void call("set_audio_settings", { settings: current })
        .then((applied) => {
          setSaved(applied);
          queryClient.setQueryData(["audio-settings"], applied);
        })
        .catch((error: unknown) => reportError(error))
        .finally(() => setSaving(false));
    }, 220);
    return () => clearTimeout(timer);
  }, [current, baseline, queryClient, reportError]);

  if (isPending) {
    return <p role="status" className="text-[12px] text-ink-3">Loading audio settings…</p>;
  }
  if (isError || !current) {
    return (
      <p role="alert" className="text-[12px] leading-relaxed text-warning">
        The equaliser settings could not be read. Native playback is unaffected.
      </p>
    );
  }

  const update = (patch: Partial<AudioSettings>) => {
    setDraft((previous) => ({ ...(previous ?? current), ...patch }));
  };
  const setBand = (index: number, value: number) => {
    update({
      eqBands: current.eqBands.map((gain, position) => (position === index ? value : gain)),
    });
  };
  const applyPreset = (preset: Preset) => {
    update({ eqEnabled: true, eqBands: [...preset.bands] });
  };
  const reset = () => {
    setDraft(flat());
  };
  const presetActive = PRESETS.find((preset) => preset.bands.every((gain, index) => gain === current.eqBands[index]));

  return (
    <div className="max-w-[560px]">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <SlidersHorizontal size={15} strokeWidth={1.8} className="mt-0.5 text-ink-3" aria-hidden />
          <div>
            <span id="eq-enabled-label" className="text-[12.5px] text-ink">Graphic equaliser</span>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-3">
              Ten octave bands from 31 Hz to 16 kHz. Applied on the decoder thread so output stays glitch-free.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {saving && <span className="text-[11px] text-ink-3">Saving…</span>}
          <Toggle
            checked={current.eqEnabled}
            disabled={unsupported}
            label="Enable equaliser"
            onChange={(enabled) => update({ eqEnabled: enabled })}
          />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-1.5">
        {PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            disabled={unsupported}
            onClick={() => applyPreset(preset)}
            aria-pressed={presetActive?.id === preset.id}
            className={cn(
              "h-7 rounded-full border px-2.5 text-[11.5px] transition-colors disabled:opacity-50",
              presetActive?.id === preset.id
                ? "border-line-strong bg-nav-active text-ink"
                : "border-line text-ink-3 hover:bg-hover hover:text-ink-2",
            )}
          >
            {preset.label}
          </button>
        ))}
        <button
          type="button"
          disabled={unsupported}
          onClick={reset}
          className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line px-2.5 text-[11.5px] text-ink-3 transition-colors hover:bg-hover hover:text-ink-2 disabled:opacity-50"
        >
          <RotateCcw size={11} aria-hidden />
          Reset
        </button>
      </div>

      <div className={cn("mt-5 transition-opacity", !current.eqEnabled && "opacity-45")}>
        <div className="flex items-center justify-between gap-4 border-b border-line/40 pb-2">
          <span className="text-[11px] uppercase tracking-[0.12em] text-ink-3">Preamp</span>
          <span className="w-12 text-right font-mono text-[11px] text-ink-2">{signed(current.eqPreampDb)} dB</span>
          <input
            type="range"
            min={-12}
            max={12}
            step={0.5}
            value={current.eqPreampDb}
            disabled={unsupported}
            aria-label="Equaliser preamp"
            onChange={(event) => update({ eqPreampDb: Number(event.target.value) })}
            style={{ "--pct": `${((current.eqPreampDb + 12) / 24) * 100}%` } as CSSProperties}
            className="volume-range w-full max-w-[260px]"
          />
        </div>

        <div className="mt-1 grid gap-x-8 md:grid-cols-2">
          {FREQUENCIES.map((frequency, index) => {
            const gain = current.eqBands[index] ?? 0;
            return (
              <div key={frequency} className="flex items-center gap-3 py-1.5">
                <span className="w-12 shrink-0 font-mono text-[11px] text-ink-3">{frequency}</span>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={gain}
                  disabled={unsupported}
                  aria-label={`${frequency} gain`}
                  onChange={(event) => setBand(index, Number(event.target.value))}
                  style={{ "--pct": `${((gain + 12) / 24) * 100}%` } as CSSProperties}
                  className="volume-range w-full"
                />
                <span className="w-12 shrink-0 text-right font-mono text-[11px] text-ink-2">{signed(gain)}</span>
              </div>
            );
          })}
        </div>
      </div>

      <SpectrumBars active={!unsupported} />

      <div className="mt-5 border-t border-line/40 pt-4">
        <label htmlFor="normalization" className="text-[12.5px] text-ink">
          Volume normalisation
        </label>
        <p className="mt-1 text-[11.5px] leading-relaxed text-ink-3">
          {NORMALIZATION.find((entry) => entry.value === current.normalization)?.hint}
        </p>
        <select
          id="normalization"
          value={current.normalization}
          disabled={unsupported}
          onChange={(event) => update({ normalization: event.target.value as NormalizationMode })}
          className="mt-2 h-9 w-full max-w-[240px] rounded-lg border border-line bg-surface px-3 text-[12px] text-ink focus:border-line-strong focus:outline-none disabled:opacity-60"
        >
          {NORMALIZATION.map((entry) => (
            <option key={entry.value} value={entry.value}>{entry.label}</option>
          ))}
        </select>
        <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
          Uses ReplayGain tags already in your files. Remote provider streams carry no tags, so they stay untouched.
        </p>
      </div>

      {unsupported && (
        <p className="mt-3 text-[11.5px] text-ink-3">
          The browser demo cannot process audio. Open the desktop app to hear changes.
        </p>
      )}
    </div>
  );
}
