import { create } from "zustand";

import { fetchNotifications, type AppNotification } from "@/services/notifications";

const DISMISSED_KEY = "veyra.notifications.dismissed";
const MAX_DISMISSED = 200;
const INSTALLED_KEY = "veyra.notifications.installedAt";

let sessionInstalledAt: number | undefined;

/** When this install first checked for broadcasts. Older ones are not for it. */
function installedAt(): number {
  try {
    const saved = Number(localStorage.getItem(INSTALLED_KEY));
    if (saved > 0) return saved;
    sessionInstalledAt ??= Date.now();
    localStorage.setItem(INSTALLED_KEY, String(sessionInstalledAt));
  } catch {
    sessionInstalledAt ??= Date.now();
  }
  return sessionInstalledAt;
}

function loadDismissed(): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string")
      : [];
  } catch {
    return [];
  }
}

function saveDismissed(ids: string[]) {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(ids.slice(-MAX_DISMISSED)));
  } catch {
    // Storage can be unavailable or full; dismissals still work for this session.
  }
}

interface NotificationState {
  notifications: AppNotification[];
  dismissedIds: string[];
  refresh: () => Promise<void>;
  dismiss: (id: string) => void;
}

/**
 * Custom announcements fetched from the repository's notifications branch.
 * Dismissed IDs are persisted locally so each broadcast is shown once.
 */
export const useNotificationStore = create<NotificationState>()((set, get) => ({
  notifications: [],
  dismissedIds: loadDismissed(),

  refresh: async () => {
    try {
      // Read before fetching, so a broadcast published meanwhile still shows.
      const since = installedAt();
      const items = await fetchNotifications();
      const dismissed = new Set(get().dismissedIds);
      set({
        notifications: items.filter(
          (item) => !dismissed.has(item.id) && !(Date.parse(item.createdAt ?? "") < since),
        ),
      });
    } catch {
      // Broadcasts are best-effort: an offline launch must not show an error.
    }
  },

  dismiss: (id) => {
    const dismissedIds = Array.from(new Set([...get().dismissedIds, id])).slice(-MAX_DISMISSED);
    saveDismissed(dismissedIds);
    set((state) => ({
      dismissedIds,
      notifications: state.notifications.filter((item) => item.id !== id),
    }));
  },
}));
