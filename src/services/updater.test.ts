import { beforeEach, describe, expect, it, vi } from "vitest";

import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import {
  checkForAppUpdate,
  isUpdaterSupported,
  isWindowsDesktop,
  relaunchApp,
} from "@/services/updater";
import { isAndroid, isTauri } from "@/utils/env";

vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));
vi.mock("@/utils/env", () => ({
  isTauri: vi.fn(),
  isAndroid: vi.fn(),
}));

describe("updater service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(isAndroid).mockReturnValue(false);
    vi.mocked(relaunch).mockResolvedValue(undefined);
  });

  it("is only supported inside the desktop Tauri runtime", () => {
    expect(isUpdaterSupported()).toBe(true);
    vi.mocked(isTauri).mockReturnValue(false);
    expect(isUpdaterSupported()).toBe(false);
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(isAndroid).mockReturnValue(true);
    expect(isUpdaterSupported()).toBe(false);
  });

  it("detects Windows from the user agent", () => {
    const original = navigator.userAgent;
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    });
    expect(isWindowsDesktop()).toBe(true);
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: "Mozilla/5.0 (X11; Linux x86_64)",
    });
    expect(isWindowsDesktop()).toBe(false);
    Object.defineProperty(navigator, "userAgent", { configurable: true, value: original });
  });

  it("returns null when no update is available", async () => {
    vi.mocked(check).mockResolvedValue(null);
    await expect(checkForAppUpdate()).resolves.toBeNull();
    expect(check).toHaveBeenCalledWith({ timeout: 30_000 });
  });

  it("wraps update metadata and streams download progress", async () => {
    const close = vi.fn(async () => undefined);
    const downloadAndInstall = vi.fn(async (onEvent?: (event: unknown) => void) => {
      onEvent?.({ event: "Started", data: { contentLength: 10 } });
      onEvent?.({ event: "Progress", data: { chunkLength: 4 } });
      onEvent?.({ event: "Progress", data: { chunkLength: 6 } });
      onEvent?.({ event: "Finished" });
    });
    vi.mocked(check).mockResolvedValue({
      version: "0.2.0",
      currentVersion: "0.1.3",
      date: "2026-12-28T00:00:00Z",
      body: "Fixes",
      downloadAndInstall,
      close,
    } as never);

    const update = await checkForAppUpdate();
    expect(update?.info).toEqual({
      version: "0.2.0",
      currentVersion: "0.1.3",
      date: "2026-12-28T00:00:00Z",
      body: "Fixes",
    });

    const progress = vi.fn();
    await update?.downloadAndInstall(progress);
    expect(progress.mock.calls.map(([value]) => value)).toEqual([
      { downloaded: 0, total: 10 },
      { downloaded: 4, total: 10 },
      { downloaded: 10, total: 10 },
      { downloaded: 10, total: 10 },
    ]);

    await update?.close();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("relaunches through the process plugin", async () => {
    await relaunchApp();
    expect(relaunch).toHaveBeenCalledTimes(1);
  });
});
