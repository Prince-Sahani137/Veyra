import { Volume1, Volume2, VolumeX } from "lucide-react";
import type { CSSProperties } from "react";

import { IconButton } from "@/components/common/IconButton";
import { usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";

export function VolumeControl() {
  const track = usePlayerStore((state) => state.snapshot.track);
  const snapshotVolume = usePlayerStore((state) => state.snapshot.volume);
  const snapshotMuted = usePlayerStore((state) => state.snapshot.muted);
  const preferenceVolume = useUiStore((state) => state.volume);
  const preferenceMuted = useUiStore((state) => state.muted);
  const volume = track ? snapshotVolume : preferenceVolume;
  const muted = track ? snapshotMuted : preferenceMuted;
  const setVolume = usePlayerStore((state) => state.setVolume);
  const toggleMuted = usePlayerStore((state) => state.toggleMuted);
  const level = muted ? 0 : volume;
  const Icon = level === 0 ? VolumeX : level < 0.5 ? Volume1 : Volume2;
  return (
    <div className="group flex items-center gap-1.5">
      <IconButton label={muted ? "Unmute" : "Mute"} icon={<Icon size={16} strokeWidth={1.7} />} size="sm" onClick={() => void toggleMuted()} tooltip={false} />
      <input type="range" min={0} max={100} step={1} value={Math.round(volume * 100)} aria-label="Volume" onChange={(event) => void setVolume(Number(event.target.value) / 100)} style={{ "--pct": `${level * 100}%` } as CSSProperties} className="volume-range w-[76px]" />
    </div>
  );
}
