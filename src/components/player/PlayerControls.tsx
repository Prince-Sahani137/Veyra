import { Pause, Play, Repeat, Shuffle, SkipBack, SkipForward } from "lucide-react";

import { IconButton } from "@/components/common/IconButton";
import { Tooltip } from "@/components/common/Tooltip";
import type { PlaybackStatus } from "@/types/models";

const UNAVAILABLE = "Playback arrives in Milestone 4";

interface PlayerControlsProps {
  status: PlaybackStatus;
  shuffle: boolean;
  repeat: string;
  disabled?: boolean;
}

export function PlayerControls({ status, shuffle, repeat, disabled = true }: PlayerControlsProps) {
  const playing = status === "playing";

  return (
    <div className="flex items-center gap-1.5">
      <IconButton
        label={shuffle ? "Shuffle on" : "Shuffle"}
        icon={<Shuffle size={15} strokeWidth={1.8} />}
        size="sm"
        active={shuffle}
        disabled={disabled}
        tooltip={false}
      />
      <Tooltip label={UNAVAILABLE} side="top">
        <button
          type="button"
          disabled={disabled}
          aria-label="Previous track"
          title={UNAVAILABLE}
          className="grid h-8 w-8 place-items-center rounded-full text-ink-2 transition-colors enabled:hover:bg-hover enabled:hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
        >
          <SkipBack size={16} strokeWidth={1.8} aria-hidden />
        </button>
      </Tooltip>

      <Tooltip label={UNAVAILABLE} side="top">
        <button
          type="button"
          disabled={disabled}
          aria-label={playing ? "Pause" : "Play"}
          title={UNAVAILABLE}
          className="mx-1 grid h-9.5 w-9.5 place-items-center rounded-full bg-ink text-[var(--canvas)] transition-transform enabled:hover:scale-105 enabled:active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {playing ? (
            <Pause size={15} strokeWidth={2} fill="currentColor" aria-hidden />
          ) : (
            <Play size={15} strokeWidth={2} fill="currentColor" className="translate-x-[1px]" aria-hidden />
          )}
        </button>
      </Tooltip>

      <Tooltip label={UNAVAILABLE} side="top">
        <button
          type="button"
          disabled={disabled}
          aria-label="Next track"
          title={UNAVAILABLE}
          className="grid h-8 w-8 place-items-center rounded-full text-ink-2 transition-colors enabled:hover:bg-hover enabled:hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
        >
          <SkipForward size={16} strokeWidth={1.8} aria-hidden />
        </button>
      </Tooltip>

      <IconButton
        label={`Repeat ${repeat}`}
        icon={<Repeat size={15} strokeWidth={1.8} />}
        size="sm"
        active={repeat !== "off"}
        disabled={disabled}
        tooltip={false}
      />
    </div>
  );
}
