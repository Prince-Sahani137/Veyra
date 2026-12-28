import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { UpdateNotifier } from "@/components/update/UpdateNotifier";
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

function makeUpdate(overrides: Partial<AppUpdate> = {}): AppUpdate {
  return {
    info: { version: "0.2.0", currentVersion: "0.1.3", body: "Release notes for 0.2.0" },
    downloadAndInstall: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("UpdateNotifier", () => {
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

  it("checks on launch and shows a persistent update card", async () => {
    vi.mocked(checkForAppUpdate).mockResolvedValue(makeUpdate());
    render(<UpdateNotifier />);

    expect(await screen.findByText("Update available")).toBeInTheDocument();
    expect(screen.getByText("Version 0.1.3 → 0.2.0")).toBeInTheDocument();
    expect(screen.getByText("Release notes for 0.2.0")).toBeInTheDocument();
    expect(checkForAppUpdate).toHaveBeenCalledTimes(1);
  });

  it("downloads, installs and relaunches from one click", async () => {
    const handle = makeUpdate();
    vi.mocked(checkForAppUpdate).mockResolvedValue(handle);
    render(<UpdateNotifier />);

    await userEvent.click(await screen.findByRole("button", { name: "Update now" }));
    await waitFor(() => expect(handle.downloadAndInstall).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(relaunchApp).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Update installed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restart now" })).toBeInTheDocument();
  });

  it("shows progress while downloading", async () => {
    let finish: () => void = () => undefined;
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const handle = makeUpdate({
      downloadAndInstall: vi.fn(async (callback) => {
        callback({ downloaded: 512, total: 1024 });
        await waiting;
      }),
    });
    vi.mocked(checkForAppUpdate).mockResolvedValue(handle);
    render(<UpdateNotifier />);

    await userEvent.click(await screen.findByRole("button", { name: "Update now" }));
    expect(await screen.findByText(/50% · 512 B of 1 KB/)).toBeInTheDocument();
    expect(screen.getByText("Updating Veyra")).toBeInTheDocument();

    finish();
    await waitFor(() => expect(relaunchApp).toHaveBeenCalledTimes(1));
  });

  it("offers retry after an install failure", async () => {
    const handle = makeUpdate({
      downloadAndInstall: vi
        .fn()
        .mockRejectedValueOnce(new Error("download failed"))
        .mockResolvedValueOnce(undefined),
    });
    vi.mocked(checkForAppUpdate).mockResolvedValue(handle);
    render(<UpdateNotifier />);

    await userEvent.click(await screen.findByRole("button", { name: "Update now" }));
    expect(await screen.findByText("Update failed")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("download failed");

    await userEvent.click(screen.getByRole("button", { name: "Retry update" }));
    await waitFor(() => expect(relaunchApp).toHaveBeenCalledTimes(1));
  });

  it("hides after Later and does not check on unsupported platforms", async () => {
    vi.mocked(checkForAppUpdate).mockResolvedValue(makeUpdate());
    const { unmount } = render(<UpdateNotifier />);
    await userEvent.click(await screen.findByRole("button", { name: "Later" }));
    expect(screen.queryByLabelText("Software update")).not.toBeInTheDocument();
    unmount();

    vi.mocked(checkForAppUpdate).mockClear();
    vi.mocked(isUpdaterSupported).mockReturnValue(false);
    render(<UpdateNotifier />);
    expect(checkForAppUpdate).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Software update")).not.toBeInTheDocument();
  });
});
