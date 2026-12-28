import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AnnouncementNotifier } from "@/components/notifications/AnnouncementNotifier";
import { fetchNotifications } from "@/services/notifications";
import { useNotificationStore } from "@/stores/notificationStore";

vi.mock("@/services/notifications", () => ({
  fetchNotifications: vi.fn(),
}));

describe("AnnouncementNotifier", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useNotificationStore.setState({ notifications: [], dismissedIds: [] });
  });

  it("renders broadcasts with an optional link and dismisses them", async () => {
    vi.mocked(fetchNotifications).mockResolvedValue([
      {
        id: "release-party",
        title: "Listening party Friday",
        message: "Join us at 8pm.\nBring your favourite album.",
        level: "info",
        link: "https://github.com/Prince-Sahani137/Veyra/discussions",
      },
    ]);
    render(<AnnouncementNotifier />);

    expect(await screen.findByText("Listening party Friday")).toBeInTheDocument();
    expect(screen.getByText(/Join us at 8pm/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Open link/i });
    expect(link).toHaveAttribute(
      "href",
      "https://github.com/Prince-Sahani137/Veyra/discussions",
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Dismiss notification: Listening party Friday" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Listening party Friday")).not.toBeInTheDocument(),
    );
  });

  it("renders warning and critical broadcasts", async () => {
    vi.mocked(fetchNotifications).mockResolvedValue([
      { id: "warn", title: "Service notice", message: "Some provider limits", level: "warning" },
      { id: "critical", title: "Security fix", message: "Please update", level: "critical" },
    ]);
    render(<AnnouncementNotifier />);

    expect(await screen.findByText("Service notice")).toBeInTheDocument();
    expect(screen.getByText("Security fix")).toBeInTheDocument();
  });
});
