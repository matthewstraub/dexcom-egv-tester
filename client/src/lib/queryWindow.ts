/** The default EGV query: the last 24 hours, ending at the current minute. */
export const DEFAULT_WINDOW_HOURS = 24;

/** The most one EGV request may cover: Dexcom's limit, also checked on the server. */
export const MAX_WINDOW_DAYS = 30;

/** Quick ranges beside the date inputs, each ending now. */
export const RANGE_PRESETS = [
  { hours: 24, label: "24h" },
  { hours: 72, label: "3d" },
  { hours: 168, label: "7d" },
  { hours: 336, label: "14d" },
  { hours: MAX_WINDOW_DAYS * 24, label: "30d" },
] as const;

/**
 * The window of the last `hours` hours, ending at the start of the current
 * minute so the date inputs show round times. Readings newer than the end
 * still appear: a window that ends near when it's fetched stays open (see
 * mergeLiveReadings).
 */
export function lastHoursWindow(hours = DEFAULT_WINDOW_HOURS, now = Date.now()): { start: Date; end: Date } {
  const end = Math.floor(now / 60_000) * 60_000;
  return { start: new Date(end - hours * 3_600_000), end: new Date(end) };
}

/**
 * The `hours` up to `endMs` exactly. Sandbox data isn't live, so its windows
 * end at its newest reading instead of now.
 */
export function hoursBefore(endMs: number, hours: number): { start: Date; end: Date } {
  return { start: new Date(endMs - hours * 3_600_000), end: new Date(endMs) };
}
