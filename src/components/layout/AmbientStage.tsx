import type { CSSProperties } from "react";

import { useDesktopBackdrop } from "@/hooks/useDesktopBackdrop";
import { usePlayerStore } from "@/stores/playerStore";
import { useUiStore } from "@/stores/uiStore";

/**
 * Apple-style desktop wallpaper behind the glass shell: the Lerp wallpaper
 * crop sampled at this window's position (blurred like local.glassplayer),
 * drifting colour orbs for the fallback, and the current cover as a saturated
 * blurred wash when artwork is available. Pure decoration; the panels above
 * provide contrast.
 */
export function AmbientStage() {
  const artworkUrl = usePlayerStore((state) => state.snapshot.track?.artworkUrl ?? null);
  const ambientGlow = useUiStore((state) => state.artworkAmbientGlow);
  const reduceMotion = useUiStore((state) => state.reduceMotion);
  const backdrop = useDesktopBackdrop();
  const showArt = ambientGlow && Boolean(artworkUrl);
  const wallpaper = backdrop?.url && backdrop.width > 0 && backdrop.height > 0 ? backdrop : null;
  // Custom properties consumed by liquid-glass.css to place the wallpaper
  // exactly where it sits behind the window on the monitor.
  const wallpaperStyle = wallpaper
    ? ({
        "--wallpaper-image": `url("${wallpaper.url}")`,
        "--wallpaper-width": `${wallpaper.width}px`,
        "--wallpaper-height": `${wallpaper.height}px`,
        "--wallpaper-x": `${-wallpaper.originX}px`,
        "--wallpaper-y": `${-wallpaper.originY}px`,
      } as CSSProperties)
    : undefined;

  return (
    <div
      className="ambient-stage"
      style={wallpaperStyle}
      data-reduce-motion={reduceMotion ? "true" : undefined}
      data-has-art={showArt ? "true" : undefined}
      data-has-wallpaper={wallpaper ? "true" : undefined}
      aria-hidden
    >
      {wallpaper && (
        <>
          <div className="ambient-wallpaper" />
          <div className="ambient-wallpaper-rim" />
        </>
      )}
      <div className="ambient-fallback" />
      <div className="ambient-orbs">
        <span className="ambient-orb ambient-orb-a" />
        <span className="ambient-orb ambient-orb-b" />
        <span className="ambient-orb ambient-orb-c" />
        <span className="ambient-orb ambient-orb-d" />
      </div>
      {showArt && (
        <img
          key={artworkUrl}
          src={artworkUrl ?? undefined}
          alt=""
          draggable={false}
          className="ambient-cover"
        />
      )}
      <div className="ambient-scrim" />
    </div>
  );
}
