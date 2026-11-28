import { Play } from "lucide-react";

import { Tooltip } from "@/components/common/Tooltip";
import { cn } from "@/utils/cn";

const SIZES = {
  sm: "h-9 w-9",
  md: "h-11 w-11",
  lg: "h-14 w-14",
} as const;

const ICONS = {
  sm: 14,
  md: 17,
  lg: 22,
} as const;

interface PlayButtonProps {
  label?: string;
  size?: keyof typeof SIZES;
  className?: string;
  /** Milestone 2 has no audio engine; the control is explicitly unavailable. */
  disabled?: boolean;
  onClick?: () => void;
}

export function PlayButton({
  label = "Play",
  size = "md",
  className,
  disabled = true,
  onClick,
}: PlayButtonProps) {
  return (
    <Tooltip label={disabled ? "Playback arrives in Milestone 4" : label} side="top">
      <button
        type="button"
        aria-label={label}
        title={disabled ? "Playback arrives in Milestone 4" : undefined}
        aria-disabled={disabled}
        disabled={false}
        onClick={disabled ? undefined : onClick}
        className={cn(
          "grid place-items-center rounded-full bg-accent text-on-accent shadow-[0_10px_28px_-10px_var(--accent)]",
          "transition-transform duration-150 enabled:hover:scale-[1.04] enabled:active:scale-95",
          "disabled:cursor-not-allowed disabled:opacity-55",
          SIZES[size],
          className,
        )}
      >
        <Play
          size={ICONS[size]}
          strokeWidth={1.5}
          fill="currentColor"
          className="translate-x-[1px]"
          aria-hidden
        />
      </button>
    </Tooltip>
  );
}
