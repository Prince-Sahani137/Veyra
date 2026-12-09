import { ChevronRight } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { cn } from "@/utils/cn";

export interface MenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  onSelect?: () => void;
  /** Render as a real link so external URLs open outside the webview. */
  href?: string;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
  /** Draws a divider above this item to group related actions. */
  separatorBefore?: boolean;
  /** Shows a submenu-style arrow on the right. */
  chevron?: boolean;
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
  const itemCount = items.length;
  const separatorCount = items.filter((item) => item.separatorBefore).length;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const rect = anchor.current?.getBoundingClientRect();
    if (rect) {
      const width = 224;
      const left =
        align === "end"
          ? Math.min(rect.right - width, window.innerWidth - width - 8)
          : Math.min(rect.left, window.innerWidth - width - 8);
      const estimatedHeight = itemCount * 34 + 16 + separatorCount * 9;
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
        menu.current?.querySelectorAll<HTMLElement>(
          '[role="menuitem"]:not([disabled]):not([aria-disabled="true"])',
        ) ?? [],
      );
      if (buttons.length === 0) return;
      event.preventDefault();
      const current = buttons.indexOf(document.activeElement as HTMLElement);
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
      menu.current
        ?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]):not([aria-disabled="true"])')
        ?.focus(),
    );

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      if (document.activeElement?.getAttribute("role") === "menuitem") previouslyFocused?.focus();
    };
  }, [open, align, itemCount, separatorCount]);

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
            className="fixed z-[95] w-56 rounded-lg border border-line bg-[var(--canvas-deep)] p-1 shadow-menu"
          >
            {items.map((item) => {
              const className = cn(
                "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[12.5px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-inset",
                "disabled:cursor-not-allowed disabled:opacity-40",
                item.danger
                  ? "text-danger hover:bg-danger/12"
                  : "text-ink-2 hover:bg-hover hover:text-ink",
              );
              const content = (
                <>
                  <span className="grid h-4 w-4 shrink-0 place-items-center text-current [&_svg]:h-3.5 [&_svg]:w-3.5">
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.hint && <span className="text-[10.5px] text-ink-3">{item.hint}</span>}
                  {item.chevron && <ChevronRight size={14} className="shrink-0 text-ink-3" aria-hidden />}
                </>
              );
              const separator = item.separatorBefore ? (
                <div key={`${item.id}-sep`} role="separator" className="my-1 h-px bg-line" />
              ) : null;
              const node = item.href ? (
                <a
                  key={item.id}
                  role="menuitem"
                  href={item.href}
                  target="_blank"
                  rel="noreferrer noopener"
                  aria-disabled={item.disabled || undefined}
                  onClick={() => setOpen(false)}
                  className={className}
                >
                  {content}
                </a>
              ) : (
                <button
                  key={item.id}
                  role="menuitem"
                  type="button"
                  disabled={item.disabled}
                  onClick={() => {
                    setOpen(false);
                    item.onSelect?.();
                  }}
                  className={className}
                >
                  {content}
                </button>
              );
              return (
                <Fragment key={item.id}>
                  {separator}
                  {node}
                </Fragment>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
