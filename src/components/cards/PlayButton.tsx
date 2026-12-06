import { Play } from "lucide-react";

import { Tooltip } from "@/components/common/Tooltip";
import { usePlayerStore } from "@/stores/playerStore";
import { cn } from "@/utils/cn";

const SIZES = { sm: "h-9 w-9", md: "h-11 w-11", lg: "h-14 w-14" } as const;
const ICONS = { sm: 14, md: 17, lg: 22 } as const;

interface PlayButtonProps {
  label?: string;
  size?: keyof typeof SIZES;
  className?: string;
  trackId?: string;
  trackIds?: string[];
  disabled?: boolean;
  onClick?: () => void;
}

export function PlayButton({ label = "Play", size = "md", className, trackId, trackIds, disabled = false, onClick }: PlayButtonProps) {
  const playContext = usePlayerStore((state) => state.playContext);
  const pending = usePlayerStore((state) => state.pending);
  const unavailable = disabled || pending || (!trackId && !trackIds?.length && !onClick);
  return (
    <Tooltip label={unavailable && disabled ? "No tracks available" : label} side="top">
      <button
        type="button"
        aria-label={label}
        disabled={unavailable}
        onClick={onClick ?? (() => { if (trackIds?.length) void playContext(trackIds); else if (trackId) void playContext([trackId]); })}
        className={cn(
          "grid place-items-center rounded-full",
          "bg-accent text-on-accent",
          "shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]",
          "transition-colors duration-150 hover:bg-accent-hover enabled:active:scale-[0.98]",
          "disabled:cursor-not-allowed disabled:opacity-55",
          SIZES[size],
          className,
        )}
      >
        <Play size={ICONS[size]} strokeWidth={1.5} fill="currentColor" className="translate-x-[1px]" aria-hidden />
      </button>
    </Tooltip>
  );
}
