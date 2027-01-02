import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ThemeMode = "dark" | "light" | "system";
export type GlassIntensity = "clear" | "balanced" | "frosted";
export const PALETTES = [
  { value: "default", label: "Graphite", swatch: "#3a3a42" },
  { value: "ocean", label: "Ocean", swatch: "#2f8fd8" },
  { value: "forest", label: "Forest", swatch: "#2fa66a" },
  { value: "sunset", label: "Sunset", swatch: "#e8743b" },
  { value: "rose", label: "Rose", swatch: "#d9547e" },
  { value: "violet", label: "Violet", swatch: "#8b6cf0" },
  { value: "oled", label: "Black", swatch: "#000000" },
] as const;
export type Palette = (typeof PALETTES)[number]["value"];

export interface Appearance {
  palette: Palette;
  /** `null` follows the Liquid Glass preset. */
  blurPx: number | null;
  cornerPx: number;
  backgroundMotion: boolean;
  performanceMode: boolean;
}

export const DEFAULT_APPEARANCE: Appearance = {
  palette: "default",
  blurPx: null,
  cornerPx: 26,
  backgroundMotion: false,
  performanceMode: false,
};

export type NowPlayingTab = "queue" | "lyrics";

/**
 * Private builds can ship with Simple mode already on (`VITE_SIMPLE_MODE=1`);
 * otherwise it is opt-in from Settings and remembered on the device.
 */
const SIMPLE_MODE_DEFAULT = import.meta.env.VITE_SIMPLE_MODE === "1";

interface UiState {
  sidebarCollapsed: boolean;
  theme: ThemeMode;
  glassIntensity: GlassIntensity;
  artworkAmbientGlow: boolean;
  reduceMotion: boolean;
  /** Grandparent-friendly phone screen: big controls, large text, one song list. */
  simpleMode: boolean;
  queueOpen: boolean;
  nowPlayingOpen: boolean;
  nowPlayingTab: NowPlayingTab;
  /** Saved preference; the audio engine applies it from Milestone 4. */
  volume: number;
  muted: boolean;

  appearance: Appearance;
  setAppearance: (change: Partial<Appearance>) => void;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setTheme: (theme: ThemeMode) => void;
  setGlassIntensity: (intensity: GlassIntensity) => void;
  setArtworkAmbientGlow: (enabled: boolean) => void;
  setReduceMotion: (enabled: boolean) => void;
  setSimpleMode: (enabled: boolean) => void;
  toggleQueue: () => void;
  setQueueOpen: (open: boolean) => void;
  setNowPlayingOpen: (open: boolean) => void;
  setNowPlayingTab: (tab: NowPlayingTab) => void;
  setVolume: (volume: number) => void;
  toggleMuted: () => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      theme: "dark",
      glassIntensity: "balanced",
      artworkAmbientGlow: true,
      reduceMotion: false,
      simpleMode: SIMPLE_MODE_DEFAULT,
      queueOpen: false,
      nowPlayingOpen: false,
      nowPlayingTab: "lyrics",
      volume: 0.8,
      muted: false,

      appearance: DEFAULT_APPEARANCE,
      setAppearance: (change) => set((state) => ({ appearance: { ...state.appearance, ...change } })),
      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
      setTheme: (theme) => set({ theme }),
      setGlassIntensity: (glassIntensity) => set({ glassIntensity }),
      setArtworkAmbientGlow: (artworkAmbientGlow) => set({ artworkAmbientGlow }),
      setReduceMotion: (reduceMotion) => set({ reduceMotion }),
      setSimpleMode: (simpleMode) => set({ simpleMode, nowPlayingOpen: false }),
      toggleQueue: () => set((state) => ({ queueOpen: !state.queueOpen })),
      setQueueOpen: (queueOpen) => set({ queueOpen }),
      setNowPlayingOpen: (nowPlayingOpen) => set({ nowPlayingOpen }),
      setNowPlayingTab: (nowPlayingTab) => set({ nowPlayingTab }),
      setVolume: (volume) => set({ volume: Math.min(1, Math.max(0, volume)) }),
      toggleMuted: () => set((state) => ({ muted: !state.muted })),
    }),
    {
      name: "veyra.ui",
      version: 6,
      migrate: (persisted, version) => {
        const state = (persisted ?? {}) as Partial<{
          sidebarCollapsed: boolean;
          theme: ThemeMode;
          glassIntensity: GlassIntensity;
          artworkAmbientGlow: boolean;
          reduceMotion: boolean;
          simpleMode: boolean;
          volume: number;
          muted: boolean;
        }>;
        // Black is the default; older saved preferences are reset once.
        return {
          appearance: DEFAULT_APPEARANCE,
          sidebarCollapsed: state.sidebarCollapsed ?? false,
          theme: version < 3 ? "dark" : (state.theme ?? "dark"),
          glassIntensity: state.glassIntensity ?? "balanced",
          artworkAmbientGlow: state.artworkAmbientGlow ?? true,
          reduceMotion: state.reduceMotion ?? false,
          simpleMode: state.simpleMode ?? SIMPLE_MODE_DEFAULT,
          volume: state.volume ?? 0.8,
          muted: state.muted ?? false,
        };
      },
      partialize: (state) => ({
        appearance: state.appearance,
        sidebarCollapsed: state.sidebarCollapsed,
        theme: state.theme,
        glassIntensity: state.glassIntensity,
        artworkAmbientGlow: state.artworkAmbientGlow,
        reduceMotion: state.reduceMotion,
        simpleMode: state.simpleMode,
        volume: state.volume,
        muted: state.muted,
      }),
    },
  ),
);
