import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { UpdateSettings } from "@/components/settings/UpdateSettings";
import {
  checkForAppUpdate,
  isUpdaterSupported,
  isWindowsDesktop,
  relaunchApp,
  type AppUpdate,
} from "@/services/updater";
import { useUpdateStore } from "@/stores/updateStore";
import { isAndroid } from "@/utils/env";

vi.mock("@/services/updater", () => ({
  isUpdaterSupported: vi.fn(),
  isWindowsDesktop: vi.fn(),
  checkForAppUpdate: vi.fn(),
  relaunchApp: vi.fn(),
}));
vi.mock("@/utils/env", () => ({ isAndroid: vi.fn() }));

function makeUpdate(overrides: Partial<AppUpdate> = {}): AppUpdate {
  return {
    info: { version: "0.2.0", currentVersion: "0.1.3", body: "Fixes" },
    downloadAndInstall: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("UpdateSettings", () => {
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
    vi.mocked(isAndroid).mockReturnValue(false);
    vi.mocked(relaunchApp).mockResolvedValue(undefined);
  });

  it("explains that updates require the desktop app or Android APK", () => {
    vi.mocked(isUpdaterSupported).mockReturnValue(false);
    const { rerender } = render(<UpdateSettings currentVersion="0.1.3" />);
    expect(screen.getByText(/available in the installed desktop app/i)).toBeInTheDocument();

    vi.mocked(isAndroid).mockReturnValue(true);
    rerender(<UpdateSettings currentVersion="0.1.3" />);
    expect(screen.getByText(/not available on Android yet/i)).toBeInTheDocument();
  });

  it("checks manually and installs the available version", async () => {
    const handle = makeUpdate();
    vi.mocked(checkForAppUpdate).mockResolvedValue(handle);
    render(<UpdateSettings currentVersion="0.1.3" />);

    await userEvent.click(screen.getByRole("button", { name: /Check for updates/i }));
    expect(await screen.findByText(/Version 0\.2\.0 is available/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Update to 0.2.0" }));
    await waitFor(() => expect(handle.downloadAndInstall).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(relaunchApp).toHaveBeenCalledTimes(1));
  });

  it("reports being up to date", async () => {
    vi.mocked(checkForAppUpdate).mockResolvedValue(null);
    render(<UpdateSettings currentVersion="0.1.3" />);

    await userEvent.click(screen.getByRole("button", { name: /Check for updates/i }));
    expect(await screen.findByText(/You're on the latest version \(0\.1\.3\)/i)).toBeInTheDocument();
  });

  it("shows a check error and allows retrying", async () => {
    vi.mocked(checkForAppUpdate).mockRejectedValueOnce(new Error("network down"));
    render(<UpdateSettings currentVersion="0.1.3" />);

    await userEvent.click(screen.getByRole("button", { name: /Check for updates/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("network down");

    vi.mocked(checkForAppUpdate).mockResolvedValueOnce(null);
    await userEvent.click(screen.getByRole("button", { name: /Check for updates/i }));
    expect(await screen.findByText(/You're on the latest version/i)).toBeInTheDocument();
  });
});
