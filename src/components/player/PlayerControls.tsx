import { Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from "lucide-react";

import { IconButton } from "@/components/common/IconButton";
import { usePlayerStore } from "@/stores/playerStore";
import { cn } from "@/utils/cn";

export function PlayerControls() {
  const track = usePlayerStore((state) => state.snapshot.track);
  const status = usePlayerStore((state) => state.snapshot.status);
  const shuffle = usePlayerStore((state) => state.snapshot.shuffle);
  const repeat = usePlayerStore((state) => state.snapshot.repeat);
  const pending = usePlayerStore((state) => state.pending);
  const toggle = usePlayerStore((state) => state.toggle);
  const next = usePlayerStore((state) => state.next);
  const previous = usePlayerStore((state) => state.previous);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const cycleRepeat = usePlayerStore((state) => state.cycleRepeat);
  const disabled = pending || !track;
  const playing = status === "playing";

  const transportClass =
    "grid h-9 w-9 place-items-center rounded-full text-ink-2 transition-colors duration-150 hover:bg-hover hover:text-ink enabled:active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-35";

  return (
    <div className="flex items-center gap-0.5 sm:gap-1">
      <IconButton
        label={shuffle ? "Disable shuffle" : "Enable shuffle"}
        icon={<Shuffle size={15} strokeWidth={1.6} />}
        size="sm"
        active={shuffle}
        disabled={pending}
        onClick={() => void toggleShuffle()}
        tooltip={false}
        className="hidden sm:grid"
      />
      <button
        type="button"
        aria-label="Previous track"
        disabled={disabled}
        onClick={() => void previous()}
        className={transportClass}
      >
        <SkipBack size={16} strokeWidth={1.6} fill="currentColor" aria-hidden />
      </button>
      <button
        type="button"
        aria-label={playing ? "Pause" : "Play"}
        disabled={disabled}
        onClick={() => void toggle()}
        className={cn(
          "mx-1 grid h-10 w-10 place-items-center rounded-full",
          "bg-accent text-on-accent",
          "transition-[background-color,transform] duration-150 hover:bg-accent-hover enabled:active:scale-[0.96]",
          "disabled:cursor-not-allowed disabled:opacity-40",
        )}
      >
        {playing ? (
          <Pause size={16} strokeWidth={1.6} fill="currentColor" aria-hidden />
        ) : (
          <Play
            size={16}
            strokeWidth={1.6}
            fill="currentColor"
            className="translate-x-[1px]"
            aria-hidden
          />
        )}
      </button>
      <button
        type="button"
        aria-label="Next track"
        disabled={disabled}
        onClick={() => void next()}
        className={transportClass}
      >
        <SkipForward size={16} strokeWidth={1.6} fill="currentColor" aria-hidden />
      </button>
      <IconButton
        label={`Repeat ${repeat}`}
        icon={
          repeat === "one" ? (
            <Repeat1 size={15} strokeWidth={1.6} />
          ) : (
            <Repeat size={15} strokeWidth={1.6} />
          )
        }
        size="sm"
        active={repeat !== "off"}
        disabled={pending}
        onClick={() => void cycleRepeat()}
        tooltip={false}
        className="hidden sm:grid"
      />
    </div>
  );
}
