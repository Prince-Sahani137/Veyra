import type { ButtonHTMLAttributes, ReactNode } from "react";

import { Tooltip } from "@/components/common/Tooltip";
import { cn } from "@/utils/cn";

type Size = "sm" | "md" | "lg";

const SIZES: Record<Size, string> = {
  sm: "h-7 w-7 rounded-md",
  md: "h-8.5 w-8.5 rounded-lg",
  lg: "h-10 w-10 rounded-full",
};

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> {
  label: string;
  icon: ReactNode;
  size?: Size;
  tone?: "default" | "accent" | "danger";
  active?: boolean;
  /** Suppress the tooltip when the surrounding UI already explains the action. */
  tooltip?: boolean;
}

export function IconButton({
  label,
  icon,
  size = "md",
  tone = "default",
  active,
  tooltip = true,
  className,
  ...props
}: IconButtonProps) {
  const button = (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      className={cn(
        "grid shrink-0 place-items-center transition-colors duration-150",
        "disabled:cursor-not-allowed disabled:opacity-40",
        SIZES[size],
        tone === "accent" && "text-accent hover:bg-accent-soft",
        tone === "danger" && "text-ink-3 hover:bg-danger/15 hover:text-danger",
        tone === "default" && "text-ink-3 hover:bg-hover hover:text-ink",
        active && tone === "default" && "text-ink",
        className,
      )}
      {...props}
    >
      {icon}
    </button>
  );

  if (!tooltip) return button;
  return <Tooltip label={label}>{button}</Tooltip>;
}
