import { Volume1, Volume2, VolumeX } from "lucide-react";
import type { CSSProperties } from "react";

import { IconButton } from "@/components/common/IconButton";
import { usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";

/**
 * Volume is a saved preference in Milestone 2. The audio engine applies it from
 * Milestone 4; the tooltip on the mute control says so.
 */
export function VolumeControl() {
  const snapshot = usePlayerStore((state) => state.snapshot);
  const preferenceVolume = useUiStore((state) => state.volume);
  const preferenceMuted = useUiStore((state) => state.muted);
  const volume = snapshot.track ? snapshot.volume : preferenceVolume;
  const muted = snapshot.track ? snapshot.muted : preferenceMuted;
  const setVolume = useUiStore((state) => state.setVolume);
  const toggleMuted = useUiStore((state) => state.toggleMuted);

  const level = muted ? 0 : volume;
  const Icon = level === 0 ? VolumeX : level < 0.5 ? Volume1 : Volume2;

  return (
    <div className="group flex items-center gap-1.5">
      <IconButton
        label={muted ? "Unmute" : "Mute"}
        icon={<Icon size={16} strokeWidth={1.7} />}
        size="sm"
        onClick={toggleMuted}
        disabled={Boolean(snapshot.track)}
        title={snapshot.track ? "Volume control arrives with the audio engine in Milestone 4" : "Saved volume preference"}
        tooltip={false}
      />
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={Math.round(volume * 100)}
        aria-label="Volume"
        disabled={Boolean(snapshot.track)}
        title={snapshot.track ? "Volume control arrives with the audio engine in Milestone 4" : "Saved preference; audio arrives in Milestone 4"}
        onChange={(event) => setVolume(Number(event.target.value) / 100)}
        style={{ "--pct": `${muted ? 0 : volume * 100}%` } as CSSProperties}
        className="volume-range w-[76px]"
      />
    </div>
  );
}
