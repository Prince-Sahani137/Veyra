import { relaunch } from "@tauri-apps/plugin-process";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";

import { isAndroid, isTauri } from "@/utils/env";

/** Metadata shown before and during an update. */
export interface AppUpdateInfo {
  version: string;
  currentVersion: string;
  date?: string;
  body?: string;
}

export interface UpdateProgress {
  downloaded: number;
  total: number | null;
}

/** Thin wrapper around the native update resource so UI code is easy to test. */
export interface AppUpdate {
  info: AppUpdateInfo;
  downloadAndInstall: (onProgress: (progress: UpdateProgress) => void) => Promise<void>;
  close: () => Promise<void>;
}

/**
 * Tauri's updater only exists on desktop. Android installs are updated through
 * the APK/package installer, and browser previews have no update channel.
 */
export function isUpdaterSupported(): boolean {
  return isTauri() && !isAndroid();
}

/** True on Windows, where the NSIS updater restarts the app by itself. */
export function isWindowsDesktop(): boolean {
  return typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
}

export async function checkForAppUpdate(): Promise<AppUpdate | null> {
  const update = await check({ timeout: 30_000 });
  return update ? wrapUpdate(update) : null;
}

export async function relaunchApp(): Promise<void> {
  await relaunch();
}

function wrapUpdate(update: Update): AppUpdate {
  return {
    info: {
      version: update.version,
      currentVersion: update.currentVersion,
      ...(update.date ? { date: update.date } : {}),
      ...(update.body ? { body: update.body } : {}),
    },
    downloadAndInstall: async (onProgress) => {
      let downloaded = 0;
      let total: number | null = null;

      await update.downloadAndInstall((event: DownloadEvent) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? null;
          downloaded = 0;
          onProgress({ downloaded, total });
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          onProgress({ downloaded, total });
        } else if (event.event === "Finished") {
          const finalTotal = total ?? downloaded;
          onProgress({ downloaded: finalTotal, total: finalTotal });
        }
      });
    },
    close: () => update.close(),
  };
}
