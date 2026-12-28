export type NotificationLevel = "info" | "warning" | "critical";

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  level: NotificationLevel;
  link?: string;
  expiresAt?: string;
  createdAt?: string;
}

/**
 * Maintained by the "Send in-app notification" GitHub Actions workflow on a
 * dedicated branch, so broadcasts never need an app release.
 */
export const NOTIFICATIONS_URL =
  "https://raw.githubusercontent.com/Prince-Sahani137/Veyra/notifications/notifications.json";

const LEVELS: NotificationLevel[] = ["info", "warning", "critical"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function safeHttpLink(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : undefined;
}

/** Validates the remote manifest, dropping malformed, duplicate, or expired entries. */
export function parseNotifications(payload: unknown, now = new Date()): AppNotification[] {
  if (!isRecord(payload) || !Array.isArray(payload.notifications)) return [];

  const seen = new Set<string>();
  const notifications: AppNotification[] = [];

  for (const raw of payload.notifications) {
    if (!isRecord(raw)) continue;

    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    const message = typeof raw.message === "string" ? raw.message.trim() : "";
    if (!id || !title || !message || seen.has(id)) continue;

    const expiresAt = typeof raw.expiresAt === "string" ? raw.expiresAt.trim() : "";
    if (expiresAt) {
      const timestamp = Date.parse(expiresAt);
      if (Number.isNaN(timestamp) || timestamp <= now.getTime()) continue;
    }

    const rawLevel = raw.level;
    const level = LEVELS.includes(rawLevel as NotificationLevel)
      ? (rawLevel as NotificationLevel)
      : "info";
    const link = safeHttpLink(raw.link);
    const createdAt = typeof raw.createdAt === "string" ? raw.createdAt.trim() : "";

    notifications.push({
      id,
      title,
      message,
      level,
      ...(link ? { link } : {}),
      ...(expiresAt ? { expiresAt } : {}),
      ...(createdAt ? { createdAt } : {}),
    });
    seen.add(id);
  }

  return notifications;
}

export async function fetchNotifications(signal?: AbortSignal): Promise<AppNotification[]> {
  const response = await fetch(NOTIFICATIONS_URL, {
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal,
  });
  if (response.status === 404) return [];
  if (!response.ok) {
    throw new Error(`Notification feed returned HTTP ${response.status}`);
  }
  return parseNotifications(await response.json());
}
