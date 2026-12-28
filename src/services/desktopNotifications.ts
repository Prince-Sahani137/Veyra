import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";

import type { AppNotification } from "@/services/notifications";
import { isTauri } from "@/utils/env";

const SHOWN_KEY = "veyra.notifications.nativeShown";
const MAX_SHOWN = 200;
const inFlight = new Set<string>();

function dispatchKey(item: AppNotification): string {
  return `${item.id}:${item.createdAt ?? ""}`;
}

function loadShown(): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string")
      : [];
  } catch {
    return [];
  }
}

function rememberShown(key: string) {
  try {
    const shown = loadShown().filter((value) => value !== key);
    shown.push(key);
    localStorage.setItem(SHOWN_KEY, JSON.stringify(shown.slice(-MAX_SHOWN)));
  } catch {
    // Storage can be unavailable; the in-app card still carries the message.
  }
}

/**
 * Mirrors one broadcast to the operating system notification center.
 * Each broadcast version is sent at most once; the in-app card remains the
 * durable place for the full message and its link.
 */
export async function sendDesktopNotification(item: AppNotification): Promise<boolean> {
  if (!isTauri()) return false;

  const key = dispatchKey(item);
  if (inFlight.has(key) || loadShown().includes(key)) return false;

  inFlight.add(key);
  try {
    let granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === "granted";
    if (!granted) return false;

    sendNotification({
      title: item.title,
      body: item.message,
      group: "veyra-broadcasts",
    });
    rememberShown(key);
    return true;
  } catch {
    return false;
  } finally {
    inFlight.delete(key);
  }
}
