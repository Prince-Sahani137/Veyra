/** True only inside the native Tauri webview. */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Browser demo data requires this explicit build-time opt-in; tests use their own adapter. */
export function isDemoEnabled(): boolean {
  return !isTauri() && import.meta.env.VITE_DEMO_MODE === "true";
}

/**
 * True inside the Android webview. Desktop-only chrome (window controls, drag
 * regions, keyboard shortcuts, folder picker) checks this so it never touches
 * window APIs that do not exist on a phone.
 */
export function isAndroid(): boolean {
  return typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
}
