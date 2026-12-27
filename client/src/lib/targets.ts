import { TARGET_LIMITS, type GlucoseTargets, type TargetRange, type TimezoneMode } from "../../../shared/const";
import { formatHour } from "./timezone";

/**
 * Which target applies at a given moment. The night's hours are on the clock of
 * the time zone they were set in, so a reading is judged the same wherever the
 * page is opened and whichever clock it shows.
 */

export interface Target extends TargetRange {
  isNight: boolean;
}

/** A stretch with one target throughout, between two times or two minutes of the day. */
export interface TargetSpan extends Target {
  from: number;
  to: number;
}

/** Every time zone's hours start on one of these. */
const QUARTER_MS = 15 * 60_000;
const DAY_MINUTES = 24 * 60;

/** Minutes after midnight on a time zone's clock, to the quarter hour. Each is worked out once, since asking is slow and there can be 8,640 readings. */
function clockOf(timeZone: string): (time: number) => number {
  const options = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-US", { ...options, timeZone });
  } catch {
    // An older browser may not know the name. Its own clock is the best guess.
    format = new Intl.DateTimeFormat("en-US", options);
  }
  const known = new Map<number, number>();
  return (time) => {
    const quarter = Math.floor(time / QUARTER_MS);
    let minute = known.get(quarter);
    if (minute === undefined) {
      const [hours, minutes] = format.format(quarter * QUARTER_MS).split(":").map(Number) as [number, number];
      known.set(quarter, (minute = hours * 60 + minutes));
    }
    return minute;
  };
}

/** Whether a minute of the day is between two hours, which may be either side of midnight. */
const isBetween = (minute: number, from: number, to: number) =>
  from < to ? minute >= from && minute < to : minute >= from || minute < to;

const finders = new WeakMap<GlucoseTargets, (time: number) => Target>();

/** Looks up the target in force at a time; the day's for a time that can't be read. */
export function targetFinder(targets: GlucoseTargets): (time: number) => Target {
  const made = finders.get(targets);
  if (made) return made;
  const { day, night } = targets;
  const byDay: Target = { ...day, isNight: false };
  let find = (_time: number) => byDay;
  if (night) {
    const atNight: Target = { low: night.low, high: night.high, isNight: true };
    const minuteAt = clockOf(night.timeZone);
    find = (time) => (Number.isFinite(time) && isBetween(minuteAt(time), night.from * 60, night.to * 60) ? atNight : byDay);
  }
  finders.set(targets, find);
  return find;
}

/** The targets in force from one time to another, in order. */
export function targetSpans(targets: GlucoseTargets, from: number, to: number): TargetSpan[] {
  const targetAt = targetFinder(targets);
  const spans: TargetSpan[] = [{ ...targetAt(from), from, to }];
  if (!targets.night) return spans;
  for (let time = Math.ceil(from / QUARTER_MS) * QUARTER_MS; time < to; time += QUARTER_MS) {
    const target = targetAt(time);
    const last = spans.at(-1)!;
    if (target.isNight === last.isNight) continue;
    last.to = time;
    spans.push({ ...target, from: time, to });
  }
  return spans;
}

/**
 * The targets over one day, in minutes after midnight on the clock being shown.
 * The night's hours can move on that clock during a range, as they do in UTC
 * when the clocks change; these are where they were at the newest reading.
 */
export function targetsOverDay({ day, night }: GlucoseTargets, timezone: TimezoneMode, readings: ReadonlyArray<{ time: number }>): TargetSpan[] {
  if (!night || readings.length === 0) return [{ ...day, isNight: false, from: 0, to: DAY_MINUTES }];
  const newest = readings.reduce((latest, { time }) => Math.max(latest, time), -Infinity);
  const quarter = Math.floor(newest / QUARTER_MS) * QUARTER_MS;
  const shown = new Date(quarter);
  const minute = timezone === "utc" ? shown.getUTCHours() * 60 + shown.getUTCMinutes() : shown.getHours() * 60 + shown.getMinutes();
  const ahead = minute - clockOf(night.timeZone)(quarter);
  const [from, to] = [night.from, night.to].map((hour) => (hour * 60 + ahead + 2 * DAY_MINUTES) % DAY_MINUTES) as [number, number];
  const cuts = [0, from, to, DAY_MINUTES].sort((a, b) => a - b);
  return cuts.slice(1).flatMap((end, i) => {
    const start = cuts[i]!;
    if (start === end) return [];
    const isNight = isBetween(start, from, to);
    const { low, high } = isNight ? night : day;
    return [{ low, high, isNight, from: start, to: end }];
  });
}

/** "10 PM–6 AM PST": hours on the clock they were set on, which the page may not be showing. */
export function describeHours(from: number, to: number, timeZone: string): string {
  const hours = `${formatHour(from, "local")}–${formatHour(to, "local")}`;
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" }).formatToParts(new Date());
    return `${hours} ${parts.find((p) => p.type === "timeZoneName")?.value ?? ""}`.trim();
  } catch {
    return hours;
  }
}

/** Why targets can't be saved, or null if they can. Mirrors the server's targetsSchema. */
export function targetsProblem({ day, night }: GlucoseTargets): string | null {
  for (const { low, high } of night ? [day, night] : [day]) {
    if (!Number.isInteger(low) || !Number.isInteger(high)) return "Use whole numbers.";
    if (low < TARGET_LIMITS.lowest || high > TARGET_LIMITS.highest) return `Keep targets within ${TARGET_LIMITS.lowest}–${TARGET_LIMITS.highest} mg/dL.`;
    if (high - low < TARGET_LIMITS.minSpan) return `The high limit must be at least ${TARGET_LIMITS.minSpan} above the low one.`;
  }
  return night && night.from === night.to ? "The night must start and end at different hours." : null;
}
