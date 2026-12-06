import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ThemeMode = "dark" | "light";
export type NowPlayingTab = "queue" | "lyrics";

interface UiState {
  sidebarCollapsed: boolean;
  theme: ThemeMode;
  queueOpen: boolean;
  nowPlayingOpen: boolean;
  nowPlayingTab: NowPlayingTab;
  /** Saved preference; the audio engine applies it from Milestone 4. */
  volume: number;
  muted: boolean;

  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setTheme: (theme: ThemeMode) => void;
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
      queueOpen: false,
      nowPlayingOpen: false,
      nowPlayingTab: "lyrics",
      volume: 0.8,
      muted: false,

      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
      setTheme: (theme) => set({ theme }),
      toggleQueue: () => set((state) => ({ queueOpen: !state.queueOpen })),
      setQueueOpen: (queueOpen) => set({ queueOpen }),
      setNowPlayingOpen: (nowPlayingOpen) => set({ nowPlayingOpen }),
      setNowPlayingTab: (nowPlayingTab) => set({ nowPlayingTab }),
      setVolume: (volume) => set({ volume: Math.min(1, Math.max(0, volume)) }),
      toggleMuted: () => set((state) => ({ muted: !state.muted })),
    }),
    {
      name: "veyra.ui",
      version: 3,
      migrate: (persisted, version) => {
        const state = (persisted ?? {}) as Partial<{
          sidebarCollapsed: boolean;
          theme: ThemeMode;
          volume: number;
          muted: boolean;
        }>;
        // Black is the default; older saved preferences are reset once.
        return {
          sidebarCollapsed: state.sidebarCollapsed ?? false,
          theme: version < 3 ? "dark" : (state.theme ?? "dark"),
          volume: state.volume ?? 0.8,
          muted: state.muted ?? false,
        };
      },
      partialize: (state) => ({
        sidebarCollapsed: state.sidebarCollapsed,
        theme: state.theme,
        volume: state.volume,
        muted: state.muted,
      }),
    },
  ),
);
