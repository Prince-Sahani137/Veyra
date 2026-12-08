import { useRef, useState } from "react";
import { SymbolIcon } from "@/components/mobile/MobileUI";

interface PullToRefreshProps {
  /** Function called when user pulls down past threshold and releases */
  onRefresh: () => Promise<void>;
  /** Distance in px to trigger refresh (default: 80) */
  threshold?: number;
  /** Maximum pull distance in px (default: 120) */
  maxPull?: number;
  children: React.ReactNode;
  /** Whether a refresh is currently in progress */
  isRefreshing?: boolean;
  /** Pull-to-refresh is disabled */
  disabled?: boolean;
}

export function PullToRefresh({
  onRefresh,
  threshold = 80,
  maxPull = 120,
  children,
  isRefreshing = false,
  disabled = false,
}: PullToRefreshProps) {
  const [pullDistance, setPullDistance] = useState(0);
  const [isPulling, setIsPulling] = useState(false);
  const [shouldRefresh, setShouldRefresh] = useState(false);
  const startY = useRef<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const animating = useRef(false);

  const handleTouchStart = (event: React.TouchEvent) => {
    if (disabled || isRefreshing) return;
    const scrollTop = containerRef.current?.scrollTop ?? 0;
    if (scrollTop > 0) return; // Only allow pull-to-refresh at top
    const touch = event.touches[0];
    if (!touch) return;
    startY.current = touch.clientY;
    setIsPulling(true);
  };

  const handleTouchMove = (event: React.TouchEvent) => {
    if (!isPulling || startY.current === null || disabled || isRefreshing) return;
    const touch = event.touches[0];
    if (!touch) return;
    const delta = touch.clientY - startY.current;
    if (delta <= 0) {
      setPullDistance(0);
      return;
    }
    // Apply resistance curve
    const distance = Math.min(maxPull != null ? maxPull : 120, delta * 0.5);
    setPullDistance(distance);
    event.preventDefault();
  };

  const handleTouchEnd = async () => {
    if (!isPulling || startY.current === null || disabled || isRefreshing) return;
    const shouldTrigger = pullDistance >= (threshold ?? 80);
    if (shouldTrigger) {
      setShouldRefresh(true);
      try {
        await onRefresh();
      } finally {
        setShouldRefresh(false);
        animateRelease();
      }
    } else {
      animateRelease();
    }
    setIsPulling(false);
    startY.current = null;
  };

  const animateRelease = () => {
    animating.current = true;
    const start = pullDistance;
    const duration = 200;
    const startTime = performance.now();

    const animate = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3); // easeOutCubic
      setPullDistance(start * (1 - eased));
      if (progress < 1) {
        requestAnimationFrame(animate);
      } else {
        animating.current = false;
        setPullDistance(0);
      }
    };
    requestAnimationFrame(animate);
  };

  const pullStyle: React.CSSProperties = {
    transform: `translateY(${pullDistance}px)`,
    transition: animating.current ? "none" : "transform 0.2s cubic-bezier(0.25, 0.46, 0.45, 0.94)",
    willChange: "transform",
  };

  const indicatorOpacity = Math.min(1, pullDistance / (threshold ?? 80));
  const isArmed = pullDistance >= (threshold ?? 80) && !isRefreshing && !shouldRefresh;

  return (
    <div
      ref={containerRef}
      className="flex flex-col min-h-0 flex-1 overflow-y-auto"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      style={pullStyle}
    >
      {/* Pull-to-refresh indicator */}
      <div
        className="flex h-16 items-center justify-center gap-2"
        style={{
          opacity: isPulling || shouldRefresh ? indicatorOpacity : 0,
          transform: `translateY(${-16 + pullDistance * 0.5}px)`,
          pointerEvents: "none",
        }}
        aria-hidden="true"
      >
        {shouldRefresh || isRefreshing ? (
          <SymbolIcon name="sync" className="text-[20px] text-accent animate-spin" />
        ) : isArmed ? (
          <SymbolIcon name="expand_less" className="text-[24px] text-accent" />
        ) : (
          <SymbolIcon name="expand_more" className="text-[24px] text-ink-3" />
        )}
        <span className="stitch-caption text-ink-3">
          {shouldRefresh || isRefreshing
            ? "Refreshing…"
            : isArmed
            ? "Release to refresh"
            : "Pull to refresh"}
        </span>
      </div>

      {children}
    </div>
  );
}
