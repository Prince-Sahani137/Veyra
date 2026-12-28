import { create } from "zustand";

import { toIpcError } from "@/services/ipc";
import {
  checkForAppUpdate,
  isUpdaterSupported,
  isWindowsDesktop,
  relaunchApp,
  type AppUpdate,
  type AppUpdateInfo,
  type UpdateProgress,
} from "@/services/updater";

export type UpdateStatus =
  | "idle"
  | "unsupported"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "installing"
  | "ready"
  | "error";

interface UpdateState {
  status: UpdateStatus;
  update: AppUpdateInfo | null;
  progress: UpdateProgress | null;
  error: string | null;
  lastCheckedAt: number | null;
  dismissedVersion: string | null;

  check: (options?: { manual?: boolean }) => Promise<void>;
  install: () => Promise<void>;
  restart: () => Promise<void>;
  dismiss: () => void;
}

let activeUpdate: AppUpdate | null = null;

function discardActiveUpdate() {
  const previous = activeUpdate;
  activeUpdate = null;
  if (previous) void previous.close().catch(() => undefined);
}

export const useUpdateStore = create<UpdateState>()((set, get) => ({
  status: "idle",
  update: null,
  progress: null,
  error: null,
  lastCheckedAt: null,
  dismissedVersion: null,

  check: async (options) => {
    if (!isUpdaterSupported()) {
      set({ status: "unsupported", error: null });
      return;
    }

    const { status } = get();
    // A background check must not interrupt an update already offered or in flight.
    if (
      status === "checking" ||
      status === "downloading" ||
      status === "installing" ||
      status === "ready"
    ) {
      return;
    }
    if (!options?.manual && status === "available") return;

    discardActiveUpdate();
    set({ status: "checking", error: null });

    try {
      const found = await checkForAppUpdate();
      if (!found) {
        set({
          status: "up-to-date",
          update: null,
          progress: null,
          lastCheckedAt: Date.now(),
          error: null,
        });
        return;
      }
      activeUpdate = found;
      set({
        status: "available",
        update: found.info,
        progress: null,
        lastCheckedAt: Date.now(),
        error: null,
      });
    } catch (caught) {
      set({
        status: "error",
        progress: null,
        error: toIpcError(caught).message,
        lastCheckedAt: Date.now(),
      });
    }
  },

  install: async () => {
    const handle = activeUpdate;
    const { status, update } = get();
    if (!handle || !update || status === "downloading" || status === "installing") return;

    set({
      status: "downloading",
      progress: { downloaded: 0, total: null },
      error: null,
    });

    try {
      await handle.downloadAndInstall((progress) => {
        const total = progress.total;
        const downloadedAll = total !== null && total > 0 && progress.downloaded >= total;
        set({ progress, status: downloadedAll ? "installing" : "downloading" });
      });
    } catch (caught) {
      set({ status: "error", progress: null, error: toIpcError(caught).message });
      return;
    }

    discardActiveUpdate();
    set({ status: "ready", progress: null, error: null });

    // Windows' NSIS installer relaunches Veyra itself; macOS and Linux need
    // the process plugin to start the freshly installed build.
    if (!isWindowsDesktop()) {
      try {
        await relaunchApp();
      } catch (caught) {
        set({
          error: `Update installed, but Veyra could not restart automatically: ${toIpcError(caught).message}`,
        });
      }
    }
  },

  restart: async () => {
    set({ error: null });
    try {
      await relaunchApp();
    } catch (caught) {
      set({ error: toIpcError(caught).message });
    }
  },

  dismiss: () => {
    set((state) => ({
      dismissedVersion: state.update?.version ?? state.dismissedVersion,
    }));
  },
}));
