import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { cn } from "@/utils/cn";

/** Material Symbols ligature icon, sized by the caller through `className`. */
export function SymbolIcon({
  name,
  className,
  filled = false,
  weight = 400,
}: {
  name: string;
  className?: string;
  filled?: boolean;
  weight?: number;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("material-symbols-outlined select-none", className)}
      style={{ fontVariationSettings: `'FILL' ${filled ? 1 : 0}, 'wght' ${weight}, 'GRAD' 0, 'opsz' 24` }}
    >
      {name}
    </span>
  );
}

interface MobileScreenProps {
  title: string;
  brand?: string;
  /** Show a back arrow instead of the brand eyebrow. */
  back?: string;
  /** Right-hand header controls. Defaults to search + settings. */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Extra row under the title row (filters, search field). */
  subheader?: ReactNode;
}

/**
 * Phone screen shell: a translucent sticky header (brand + title on the left,
 * search + settings on the right) and the Stitch body rhythm.
 */
export function MobileScreen({
  title,
  brand = "Veyra",
  back,
  actions,
  children,
  className,
  bodyClassName,
  subheader,
}: MobileScreenProps) {
  return (
    <div className={cn("stitch-screen", className)}>
      <header className={cn("stitch-app-header", subheader && "stitch-app-header--stacked")}>
        <div className="flex min-w-0 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            {back && (
              <Link to={back} aria-label="Go back" className="stitch-icon-btn stitch-icon-btn--small -ml-1">
                <SymbolIcon name="arrow_back" className="text-[20px]" />
              </Link>
            )}
            <div className="min-w-0">
              {!back && <span className="stitch-brand">{brand}</span>}
              <h1 className="stitch-app-title truncate">{title}</h1>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {actions ?? (
              <>
                <Link to="/search" aria-label="Search" className="stitch-icon-btn">
                  <SymbolIcon name="search" className="text-[22px]" />
                </Link>
                <Link to="/settings" aria-label="Settings" className="stitch-icon-btn">
                  <SymbolIcon name="tune" className="text-[22px]" />
                </Link>
              </>
            )}
          </div>
        </div>
        {subheader}
      </header>
      <div className={cn("stitch-screen-body", bodyClassName)}>{children}</div>
    </div>
  );
}

export function SectionHead({
  children,
  action,
  id,
}: {
  children: ReactNode;
  action?: ReactNode;
  id?: string;
}) {
  return (
    <div className="stitch-section-head">
      <h2 id={id} className="stitch-headline-md min-w-0 truncate">
        {children}
      </h2>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function Rail({ children, bleed = true }: { children: ReactNode; bleed?: boolean }) {
  return <div className={cn("stitch-rail", bleed && "stitch-rail-bleed")}>{children}</div>;
}

export function Pill({
  active,
  outline,
  onClick,
  children,
  pressed,
}: {
  active?: boolean;
  outline?: boolean;
  onClick?: () => void;
  children: ReactNode;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed ?? active ?? false}
      data-active={active ? "true" : undefined}
      onClick={onClick}
      className={cn("stitch-pill", outline && "stitch-pill--outline")}
    >
      {children}
    </button>
  );
}

export function MobileEmpty({
  icon,
  title,
  description,
  children,
}: {
  icon: string;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="stitch-empty">
      <span className="stitch-empty__icon">
        <SymbolIcon name={icon} className="text-[30px]" />
      </span>
      <h3 className="stitch-title-lg">{title}</h3>
      {description && <p className="stitch-body-sm max-w-[34ch] text-balance">{description}</p>}
      {children}
    </div>
  );
}

export function SkeletonList({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center gap-3">
          <div className="stitch-skeleton h-12 w-12 shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="stitch-skeleton h-3.5 w-[55%]" />
            <div className="stitch-skeleton h-3 w-[35%]" />
          </div>
        </div>
      ))}
      <span className="sr-only">Loading results</span>
    </div>
  );
}

export function PlayGlyph({ playing }: { playing: boolean }) {
  return <SymbolIcon name={playing ? "pause" : "play_arrow"} filled className="text-[22px]" />;
}

export function Equalizer({ paused = false }: { paused?: boolean }) {
  return (
    <span className="stitch-eq" aria-hidden data-paused={paused ? "true" : undefined}>
      <span />
      <span />
      <span />
    </span>
  );
}

