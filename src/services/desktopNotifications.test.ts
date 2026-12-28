import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { sendDesktopNotification } from "@/services/desktopNotifications";
import type { AppNotification } from "@/services/notifications";
import { isTauri } from "@/utils/env";

vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: vi.fn(),
  requestPermission: vi.fn(),
  sendNotification: vi.fn(),
}));

vi.mock("@/utils/env", () => ({
  isTauri: vi.fn(),
}));

const ITEM: AppNotification = {
  id: "maintenance",
  title: "Maintenance",
  message: "Tonight at 22:00 UTC",
  level: "info",
  createdAt: "2026-12-28T12:00:00Z",
};

describe("desktop notifications", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(isPermissionGranted).mockResolvedValue(true);
  });

  it("sends each broadcast version natively once", async () => {
    await expect(sendDesktopNotification(ITEM)).resolves.toBe(true);
    await expect(sendDesktopNotification(ITEM)).resolves.toBe(false);

    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification).toHaveBeenCalledWith({
      title: "Maintenance",
      body: "Tonight at 22:00 UTC",
      group: "veyra-broadcasts",
    });
  });

  it("sends a replacement broadcast with the same id and a new timestamp", async () => {
    await sendDesktopNotification(ITEM);
    await expect(
      sendDesktopNotification({ ...ITEM, message: "Postponed", createdAt: "2026-12-28T13:00:00Z" }),
    ).resolves.toBe(true);
    expect(sendNotification).toHaveBeenCalledTimes(2);
  });

  it("asks for permission when needed and skips when denied", async () => {
    vi.mocked(isPermissionGranted).mockResolvedValue(false);
    vi.mocked(requestPermission).mockResolvedValue("denied");

    await expect(sendDesktopNotification(ITEM)).resolves.toBe(false);
    expect(sendNotification).not.toHaveBeenCalled();

    vi.mocked(requestPermission).mockResolvedValue("granted");
    await expect(sendDesktopNotification(ITEM)).resolves.toBe(true);
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it("does nothing outside the native app", async () => {
    vi.mocked(isTauri).mockReturnValue(false);
    await expect(sendDesktopNotification(ITEM)).resolves.toBe(false);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
