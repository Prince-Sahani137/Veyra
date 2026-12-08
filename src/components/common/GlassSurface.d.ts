import type { CSSProperties, ReactElement, ReactNode, RefObject } from "react";

export type GlassRenderer = "auto" | "svg" | "mirror" | "webgl";
export type GlassChannel = "R" | "G" | "B";

export interface GlassSurfaceProps {
  children?: ReactNode;
  width?: number | string;
  height?: number | string;
  borderRadius?: number;
  shape?: string;
  refraction?: boolean;
  renderer?: GlassRenderer;
  backdrop?: RefObject<HTMLElement | HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | null>
    | HTMLElement
    | HTMLImageElement
    | HTMLVideoElement
    | HTMLCanvasElement;
  distortionScale?: number;
  borderWidth?: number;
  blur?: number;
  brightness?: number;
  opacity?: number;
  displace?: number;
  redOffset?: number;
  greenOffset?: number;
  blueOffset?: number;
  backgroundOpacity?: number;
  saturation?: number;
  xChannel?: GlassChannel;
  yChannel?: GlassChannel;
  mixBlendMode?: CSSProperties["mixBlendMode"];
  className?: string;
  style?: CSSProperties;
}

declare function GlassSurface(props: GlassSurfaceProps): ReactElement;
export default GlassSurface;
