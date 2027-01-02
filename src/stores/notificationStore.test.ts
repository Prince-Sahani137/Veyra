import { beforeEach, describe, expect, it, vi } from "vitest";

import { fetchNotifications, type AppNotification } from "@/services/notifications";
import { useNotificationStore } from "@/stores/notificationStore";

vi.mock("@/services/notifications", () => ({
  fetchNotifications: vi.fn(),
}));

const ITEM: AppNotification = {
  id: "maintenance",
  title: "Maintenance",
  message: "Tonight at 22:00 UTC",
  level: "info",
};

describe("notification store", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useNotificationStore.setState({ notifications: [], dismissedIds: [] });
  });

  it("loads announcements from the manifest", async () => {
    vi.mocked(fetchNotifications).mockResolvedValue([ITEM]);
    await useNotificationStore.getState().refresh();
    expect(useNotificationStore.getState().notifications).toEqual([ITEM]);
  });

  it("keeps existing announcements when a refresh fails", async () => {
    useNotificationStore.setState({ notifications: [ITEM] });
    vi.mocked(fetchNotifications).mockRejectedValue(new Error("offline"));
    await useNotificationStore.getState().refresh();
    expect(useNotificationStore.getState().notifications).toEqual([ITEM]);
  });

  it("persists dismissals so the same broadcast is not shown again", async () => {
    vi.mocked(fetchNotifications).mockResolvedValue([ITEM]);
    await useNotificationStore.getState().refresh();
    useNotificationStore.getState().dismiss("maintenance");

    expect(useNotificationStore.getState().notifications).toEqual([]);
    expect(localStorage.getItem("veyra.notifications.dismissed")).toContain("maintenance");

    await useNotificationStore.getState().refresh();
    expect(useNotificationStore.getState().notifications).toEqual([]);
  });

  it("hides broadcasts published before the app was installed", async () => {
    const old = { ...ITEM, id: "old", createdAt: "2020-01-01T00:00:00Z" };
    const fresh = { ...ITEM, id: "fresh", createdAt: "2099-01-01T00:00:00Z" };
    vi.mocked(fetchNotifications).mockResolvedValue([old, fresh]);
    await useNotificationStore.getState().refresh();
    expect(useNotificationStore.getState().notifications).toEqual([fresh]);
  });
});
