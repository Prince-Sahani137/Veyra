import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { cn } from "@/utils/cn";

type Side = "top" | "bottom" | "right";

interface TooltipProps {
  label: string;
  children: ReactNode;
  side?: Side;
  /** Disable while the child already exposes the same text. */
  enabled?: boolean;
}

/**
 * Portal-based tooltip. Rendered outside the scroll container so collapsed
 * sidebar labels and row actions are never clipped.
 */
export function Tooltip({ label, children, side = "bottom", enabled = true }: TooltipProps) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const enterTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const place = useCallback(() => {
    const rect = anchor.current?.getBoundingClientRect();
    if (!rect) return;

    const gap = 8;
    let top = rect.bottom + gap;
    let left = rect.left + rect.width / 2;

    if (side === "top") top = rect.top - gap;
    if (side === "right") {
      top = rect.top + rect.height / 2;
      left = rect.right + gap;
    }

    setPosition({ top, left });
  }, [side]);

  useEffect(() => {
    if (!open) return;
    place();

    const onScroll = () => setOpen(false);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open, place]);

  useEffect(() => () => clearTimeout(enterTimer.current), []);

  if (!enabled) return <>{children}</>;

  const transform =
    side === "right" ? "translate(0, -50%)" : side === "top" ? "translate(-50%, -100%)" : "translate(-50%, 0)";

  return (
    <>
      <span
        ref={anchor}
        className="inline-flex"
        onMouseEnter={() => {
          enterTimer.current = setTimeout(() => setOpen(true), 260);
        }}
        onMouseLeave={() => {
          clearTimeout(enterTimer.current);
          setOpen(false);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onPointerDown={(event) => {
          if (event.pointerType === "touch") setOpen(true);
        }}
      >
        {children}
      </span>
      {open &&
        createPortal(
          <span
            role="tooltip"
            style={{ top: position.top, left: position.left, transform }}
            className={cn(
              "pointer-events-none fixed z-[90] max-w-[240px] rounded-md border border-line",
              "bg-[var(--canvas-deep)] px-2 py-1 text-[11px] leading-snug text-ink-2 shadow-menu",
            )}
          >
            {label}
          </span>,
          document.body,
        )}
    </>
  );
}
