/**
 * Every day in the range as a line of its own over one 24-hour clock, worked out
 * in the browser from the readings already on the page.
 *
 * Days are the ones on this computer's clock, even while the page shows UTC, so a
 * day here is the same one the patterns card names. In UTC its readings are at
 * their UTC time, so its line runs off the right edge and goes on from the left.
 */
import type { GlucoseTargets, TimezoneMode } from "../../../shared/const";
import { wallClock } from "./dayProfile";
import { READING_INTERVAL_MS, usableReadings, valueStats, type GlucoseRecord, type Reading, type ValueStats } from "./glucoseStats";

/** A line stops where readings are missing for longer than this, rather than guess what happened. */
const GAP_MS = 3.5 * READING_INTERVAL_MS;
/** With fewer of a day's readings than this, its numbers are only about part of it. */
const MIN_COVERAGE = 0.7;
/** A range from 12:05 AM or to 11:55 PM still has the whole day. */
const WHOLE_DAY_SLACK_MS = 2 * READING_INTERVAL_MS;

/** A reading, with its time of day. */
export interface ClockReading extends Reading {
  /** Minutes after midnight on the clock being shown. */
  minute: number;
}

export interface DayLine {
  /** Local midnight. */
  day: number;
  isWeekend: boolean;
  /** Stretches of readings without a gap, oldest first. */
  runs: ClockReading[][];
  stats: ValueStats;
  /** Whether the numbers are about the whole day: not for today, a first or last day that the range only covers in part, or one with many readings missing. */
  isWhole: boolean;
}

/** Local midnight on the day a time is in, or some days after it. */
function midnight(time: number, days = 0): number {
  const d = new Date(time);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

/** The days that have readings, oldest first. */
export function eachDay(records: ReadonlyArray<GlucoseRecord>, timezone: TimezoneMode, targets: GlucoseTargets): DayLine[] {
  const days = new Map<number, Reading[]>();
  const all = usableReadings(records).sort((a, b) => a.time - b.time);
  for (const reading of all) {
    const day = midnight(reading.time);
    if (!days.has(day)) days.set(day, []);
    days.get(day)!.push(reading);
  }
  return Array.from(days, ([day, readings]) => {
    const runs: ClockReading[][] = [];
    let last: ClockReading | null = null;
    for (const reading of readings) {
      const next: ClockReading = { ...reading, minute: wallClock(reading.time, timezone).minute };
      // The clock can also jump back: past midnight in UTC, and on the night the clocks change.
      if (!last || next.time - last.time > GAP_MS || next.minute < last.minute) runs.push([]);
      runs.at(-1)!.push(next);
      last = next;
    }
    const next = midnight(day, 1);
    // By where the range starts and ends, not the day's own readings: a gap at midnight doesn't make it any shorter.
    const isWhole = all[0]!.time - day <= WHOLE_DAY_SLACK_MS && next - all.at(-1)!.time <= WHOLE_DAY_SLACK_MS && readings.length * READING_INTERVAL_MS >= MIN_COVERAGE * (next - day);
    return { day, isWeekend: [0, 6].includes(new Date(day).getDay()), runs, stats: valueStats(readings, targets)!, isWhole };
  });
}

/** Every date from the first of some days to the last, with its line where it has one. */
export function everyDate(days: ReadonlyArray<DayLine>): Array<{ day: number; line: DayLine | null }> {
  const dates: Array<{ day: number; line: DayLine | null }> = [];
  const last = days.at(-1)?.day ?? -Infinity;
  for (let day = days[0]?.day ?? 0; day <= last; day = midnight(day, 1)) dates.push({ day, line: days.find((d) => d.day === day) ?? null });
  return dates;
}

/** The share in range and the average of some days taken together. */
export function together(days: ReadonlyArray<DayLine>): { inRange: number; mean: number } {
  const count = days.reduce((sum, { stats }) => sum + stats.count, 0);
  const over = (value: (stats: ValueStats) => number) => days.reduce((sum, { stats }) => sum + value(stats) * stats.count, 0) / count;
  return { inRange: over((s) => s.bands.inRange), mean: over((s) => s.mean) };
}

export type Group = "all" | "weekdays" | "weekends";
export const isIn = (group: Group, { isWeekend }: Pick<DayLine, "isWeekend">) => group === "all" || isWeekend === (group === "weekends");

/** A day that's picked out, and the time of a reading on it if it was picked by its line. */
export interface PickedDay {
  day: number;
  time?: number;
}

/** Presses on one line this close together are on the same spot. */
const SAME_SPOT_MS = 3 * READING_INTERVAL_MS;

/** What's picked after pressing something. The same bar or the same spot again lets go of the day, and another spot on its line moves the reading. */
export function afterPress(now: PickedDay | null, next: PickedDay | null): PickedDay | null {
  if (!now || !next || now.day !== next.day) return next;
  const isSameSpot = next.time === undefined || (now.time !== undefined && Math.abs(next.time - now.time) <= SAME_SPOT_MS);
  return isSameSpot ? null : next;
}

/** The days that can be stepped through: the group's, and the one that's picked. */
export const choices = (days: ReadonlyArray<DayLine>, group: Group, picked: number | null) => days.filter((d) => isIn(group, d) || d.day === picked);

/** The day a key goes to: undefined for a key that does nothing here, and null for none. At either end the arrows stay where they are. */
export function afterKey(key: string, days: ReadonlyArray<DayLine>, group: Group, picked: number | null): number | null | undefined {
  if (key === "Escape") return null;
  const some = choices(days, group, picked);
  const at = some.findIndex((d) => d.day === picked);
  const last = some.length - 1;
  const back = at === -1 ? last : Math.max(0, at - 1);
  const on = Math.min(last, at + 1);
  const to = { ArrowLeft: back, ArrowDown: back, ArrowRight: on, ArrowUp: on, Home: 0, End: last }[key];
  return to === undefined ? undefined : some[to]?.day;
}

/** The day whose line has the reading closest to a point, and that reading. Null when there's none within `reach`. All in px. */
export function closestDay(
  days: ReadonlyArray<DayLine>,
  at: { x: number; y: number },
  scale: { x: (minute: number) => number; y: (value: number) => number },
  reach: number
): { day: number; reading: ClockReading } | null {
  let closest: { day: number; reading: ClockReading } | null = null;
  let distance = reach;
  for (const { day, runs } of days) {
    for (const reading of runs.flat()) {
      const away = Math.hypot(scale.x(reading.minute) - at.x, scale.y(reading.value) - at.y);
      if (away <= distance) [closest, distance] = [{ day, reading }, away];
    }
  }
  return closest;
}
