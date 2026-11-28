import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { cn } from "@/utils/cn";

export interface MenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
}

interface DropdownMenuProps {
  trigger: (props: {
    onClick: () => void;
    "aria-haspopup": "menu";
    "aria-expanded": boolean;
  }) => ReactNode;
  items: MenuItem[];
  align?: "start" | "end";
}

/**
 * Small anchored menu for row actions. Closes on outside click, Escape, scroll
 * and resize; arrow keys move between items.
 */
export function DropdownMenu({ trigger, items, align = "end" }: DropdownMenuProps) {
  const anchor = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const rect = anchor.current?.getBoundingClientRect();
    if (rect) {
      const width = 208;
      const left =
        align === "end"
          ? Math.min(rect.right - width, window.innerWidth - width - 8)
          : Math.min(rect.left, window.innerWidth - width - 8);
      const estimatedHeight = items.length * 34 + 16;
      const top =
        rect.bottom + estimatedHeight > window.innerHeight
          ? Math.max(8, rect.top - estimatedHeight - 6)
          : rect.bottom + 6;
      setPosition({ top, left: Math.max(8, left) });
    }

    const onPointerDown = (event: MouseEvent) => {
      if (
        !menu.current?.contains(event.target as Node) &&
        !anchor.current?.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        anchor.current?.querySelector<HTMLButtonElement>("button")?.focus();
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;

      const buttons = Array.from(
        menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [],
      );
      if (buttons.length === 0) return;
      event.preventDefault();
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        event.key === "ArrowDown"
          ? buttons[(current + 1) % buttons.length]
          : buttons[(current - 1 + buttons.length) % buttons.length];
      next?.focus();
    };
    const close = () => setOpen(false);

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    const raf = requestAnimationFrame(() =>
      menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')?.focus(),
    );

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      if (document.activeElement?.getAttribute("role") === "menuitem") previouslyFocused?.focus();
    };
  }, [open, align, items.length]);

  return (
    <>
      <span ref={anchor} className="inline-flex">
        {trigger({
          onClick: () => setOpen((value) => !value),
          "aria-haspopup": "menu",
          "aria-expanded": open,
        })}
      </span>
      {open &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            style={{ top: position.top, left: position.left }}
            className="fixed z-[95] w-52 rounded-lg border border-line bg-[var(--canvas-deep)] p-1 shadow-menu"
          >
            {items.map((item) => (
              <button
                key={item.id}
                role="menuitem"
                type="button"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[12.5px] transition-colors",
                  "disabled:cursor-not-allowed disabled:opacity-40",
                  item.danger
                    ? "text-danger hover:bg-danger/12"
                    : "text-ink-2 hover:bg-hover hover:text-ink",
                )}
              >
                <span className="grid h-4 w-4 shrink-0 place-items-center text-current [&_svg]:h-3.5 [&_svg]:w-3.5">
                  {item.icon}
                </span>
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.hint && <span className="text-[10.5px] text-ink-3">{item.hint}</span>}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
