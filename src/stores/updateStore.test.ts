import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  checkForAppUpdate,
  isUpdaterSupported,
  isWindowsDesktop,
  relaunchApp,
  type AppUpdate,
} from "@/services/updater";
import { useUpdateStore } from "@/stores/updateStore";

vi.mock("@/services/updater", () => ({
  isUpdaterSupported: vi.fn(),
  isWindowsDesktop: vi.fn(),
  checkForAppUpdate: vi.fn(),
  relaunchApp: vi.fn(),
}));

function makeUpdate(overrides: Partial<AppUpdate> & { downloadAndInstall?: AppUpdate["downloadAndInstall"] } = {}): AppUpdate {
  return {
    info: { version: "0.2.0", currentVersion: "0.1.3", body: "Fixes" },
    downloadAndInstall: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("update store", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUpdateStore.setState({
      status: "idle",
      update: null,
      progress: null,
      error: null,
      lastCheckedAt: null,
      dismissedVersion: null,
    });
    vi.mocked(isUpdaterSupported).mockReturnValue(true);
    vi.mocked(isWindowsDesktop).mockReturnValue(false);
    vi.mocked(relaunchApp).mockResolvedValue(undefined);
  });

  it("reports unsupported platforms without checking", async () => {
    vi.mocked(isUpdaterSupported).mockReturnValue(false);
    await useUpdateStore.getState().check();
    expect(checkForAppUpdate).not.toHaveBeenCalled();
    expect(useUpdateStore.getState().status).toBe("unsupported");
  });

  it("records an up-to-date check", async () => {
    vi.mocked(checkForAppUpdate).mockResolvedValue(null);
    await useUpdateStore.getState().check();
    const state = useUpdateStore.getState();
    expect(state.status).toBe("up-to-date");
    expect(state.update).toBeNull();
    expect(state.lastCheckedAt).not.toBeNull();
  });

  it("exposes an available update", async () => {
    vi.mocked(checkForAppUpdate).mockResolvedValue(makeUpdate());
    await useUpdateStore.getState().check();
    const state = useUpdateStore.getState();
    expect(state.status).toBe("available");
    expect(state.update?.version).toBe("0.2.0");
  });

  it("surfaces check failures", async () => {
    vi.mocked(checkForAppUpdate).mockRejectedValue(new Error("network down"));
    await useUpdateStore.getState().check();
    const state = useUpdateStore.getState();
    expect(state.status).toBe("error");
    expect(state.error).toBe("network down");
  });

  it("installs, closes the resource and relaunches on Linux/macOS", async () => {
    const onProgress = vi.fn();
    const handle = makeUpdate({
      downloadAndInstall: vi.fn(async (callback) => {
        onProgress();
        callback({ downloaded: 5, total: 10 });
        callback({ downloaded: 10, total: 10 });
      }),
    });
    vi.mocked(checkForAppUpdate).mockResolvedValue(handle);
    await useUpdateStore.getState().check();
    await useUpdateStore.getState().install();

    expect(handle.downloadAndInstall).toHaveBeenCalledTimes(1);
    expect(handle.close).toHaveBeenCalledTimes(1);
    expect(relaunchApp).toHaveBeenCalledTimes(1);
    const state = useUpdateStore.getState();
    expect(state.status).toBe("ready");
    expect(state.error).toBeNull();
  });

  it("does not relaunch on Windows", async () => {
    vi.mocked(isWindowsDesktop).mockReturnValue(true);
    vi.mocked(checkForAppUpdate).mockResolvedValue(makeUpdate());
    await useUpdateStore.getState().check();
    await useUpdateStore.getState().install();
    expect(relaunchApp).not.toHaveBeenCalled();
    expect(useUpdateStore.getState().status).toBe("ready");
  });

  it("keeps the update available for retry after a failed install", async () => {
    const handle = makeUpdate({
      downloadAndInstall: vi.fn(async () => {
        throw new Error("checksum mismatch");
      }),
    });
    vi.mocked(checkForAppUpdate).mockResolvedValue(handle);
    await useUpdateStore.getState().check();
    await useUpdateStore.getState().install();

    expect(relaunchApp).not.toHaveBeenCalled();
    const state = useUpdateStore.getState();
    expect(state.status).toBe("error");
    expect(state.error).toBe("checksum mismatch");
    expect(state.update?.version).toBe("0.2.0");
  });

  it("remembers a dismissed version", async () => {
    vi.mocked(checkForAppUpdate).mockResolvedValue(makeUpdate());
    await useUpdateStore.getState().check();
    useUpdateStore.getState().dismiss();
    expect(useUpdateStore.getState().dismissedVersion).toBe("0.2.0");
  });
});
