import { afterEach, describe, expect, it, vi } from "vitest";

import {
  NOTIFICATIONS_URL,
  fetchNotifications,
  parseNotifications,
} from "@/services/notifications";

describe("notifications service", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses valid entries and drops malformed, duplicate, and expired ones", () => {
    const items = parseNotifications(
      {
        notifications: [
          {
            id: "maintenance",
            title: "Maintenance tonight",
            message: "Expect a short outage.",
            level: "warning",
            link: "https://status.example.com",
          },
          { id: "maintenance", title: "Duplicate", message: "Duplicate" },
          { id: "bad-link", title: "Bad link", message: "Ignored", link: "javascript:alert(1)" },
          { id: "unknown-level", title: "Hello", message: "World", level: "loud" },
          { id: "expired", title: "Old", message: "Old", expiresAt: "2020-01-01T00:00:00Z" },
          { id: "bad-expiry", title: "Bad", message: "Bad", expiresAt: "not-a-date" },
          { id: "future", title: "Future", message: "Still active", expiresAt: "2099-01-01T00:00:00Z" },
          { title: "No id", message: "Ignored" },
          { id: "no-message", title: "Ignored" },
          "not an object",
        ],
      },
      new Date("2026-12-28T00:00:00Z"),
    );

    expect(items).toEqual([
      {
        id: "maintenance",
        title: "Maintenance tonight",
        message: "Expect a short outage.",
        level: "warning",
        link: "https://status.example.com",
      },
      { id: "bad-link", title: "Bad link", message: "Ignored", level: "info" },
      { id: "unknown-level", title: "Hello", message: "World", level: "info" },
      { id: "future", title: "Future", message: "Still active", level: "info", expiresAt: "2099-01-01T00:00:00Z" },
    ]);
  });

  it("returns an empty list for an invalid manifest", () => {
    expect(parseNotifications(null)).toEqual([]);
    expect(parseNotifications({ notifications: "nope" })).toEqual([]);
  });

  it("fetches the manifest without cache and tolerates a missing branch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ notifications: [{ id: "a", title: "Hi", message: "There" }] }), {
        status: 200,
      }),
    );
    await expect(fetchNotifications()).resolves.toEqual([
      { id: "a", title: "Hi", message: "There", level: "info" },
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      NOTIFICATIONS_URL,
      expect.objectContaining({ cache: "no-store" }),
    );

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(fetchNotifications()).resolves.toEqual([]);

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    await expect(fetchNotifications()).rejects.toThrow("HTTP 500");
  });
});
