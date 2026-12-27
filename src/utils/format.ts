/** Parses ISO timestamps and Unix epoch strings (seconds or ms) into milliseconds. */
export function parseTimestampMs(value: string | number | null | undefined): number {
  if (value == null) return Number.NaN;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return Number.NaN;
    return Math.abs(value) < 1e12 ? value * 1000 : value;
  }
  const trimmed = value.trim();
  if (!trimmed) return Number.NaN;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const numeric = Number(trimmed);
    return Math.abs(numeric) < 1e12 ? numeric * 1000 : numeric;
  }
  return Date.parse(trimmed);
}

/** Formats milliseconds as `m:ss`, or `h:mm:ss` past an hour. */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Formats large counts with thousands separators. */
export function formatCount(value: number): string {
  return new Intl.NumberFormat("en-US").format(Math.max(0, Math.trunc(value)));
}

/** Time-of-day greeting used on the home screen. */
export function greeting(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour < 5) return "Good night";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** Long-form date for the home header, e.g. "Friday, 28 November". */
export function longDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(date);
}

/** "48 min", "1 hr 12 min" — totals for albums and playlists. */
export function formatTotalDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`;
}

/** Compact play counts, e.g. 1.2M. */
export function formatPlays(value: number): string {
  return new Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(Math.max(0, value));
}

/** Home heading greeting; the small hours read as "Up late". */
export function homeGreeting(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour >= 22 || hour < 5) return "Up late";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** Short date for the Home subtitle, e.g. "Sunday, Dec 6". */
export function shortDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric" }).format(date);
}
