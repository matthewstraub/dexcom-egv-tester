import { parseUtc } from "./glucose";
import { apiDateToInput, inputToApiDate } from "./timezone";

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

const HOUR_MS = 3_600_000;

/**
 * The period to compare a range with: as long, from the same time of day, so both
 * have every hour as often, and over by the time the range starts. `from` is the
 * day it starts on, or null for the latest that fits, which is just before the range.
 * If the clocks changed in between, that can take starting an hour sooner.
 *
 * Its days are the ones on this computer's clock, whichever one the page shows, so
 * it's the same period in either. The range and the result are in UTC, as the API takes them.
 */
export function earlierWindow(range: { start: string; end: string }, from: string | null): { start: string; end: string; date: string; latest: string } {
  const [start, end] = [parseUtc(range.start), parseUtc(range.end)];
  const [day, time] = apiDateToInput(range.start, "local").split("T") as [string, string];
  const latestDay = new Date(`${day}T00:00:00Z`);
  // The clocks can change in the range, which makes it an hour longer than its days.
  latestDay.setUTCDate(latestDay.getUTCDate() - Math.ceil((end - start - HOUR_MS) / (24 * HOUR_MS)));
  const latest = latestDay.toISOString().slice(0, 10);
  // A day picked for a shorter range can be too late for this one.
  const date = from !== null && from <= latest ? from : latest;
  const earlier = Math.min(parseUtc(inputToApiDate(`${date}T${time}`, "local")), start - (end - start));
  const api = (at: number) => new Date(at).toISOString().slice(0, 19);
  return { start: api(earlier), end: api(earlier + end - start), date, latest };
}
