import type { GlucoseTargets, TimezoneMode } from "../../../shared/const";
import { usableReadings, valueStats, type GlucoseRecord, type Reading, type ValueStats } from "./glucoseStats";

/**
 * Readings grouped by time of day or by weekday, for the average-day chart and
 * the statistics table. Both follow the page's timezone setting. Computed in
 * the browser from the records already on the page.
 */

const DAY_MINUTES = 24 * 60;

/** The average-day chart has a point every 15 minutes… */
const STEP_MINUTES = 15;
/** …each from the readings up to half an hour either side, which smooths it. */
const REACH_MINUTES = 30;

/** These views compare days with each other, so they need at least this many. */
export const PROFILE_MIN_DAYS = 3;

/** With fewer days than this, a few unusual ones can still shape the average day (international consensus). */
export const PROFILE_STEADY_DAYS = 14;

/** Glucose around one time of day, across every day in the range. Null where there are no readings. */
export interface DayPoint {
  /** Minutes after midnight, 0–1440. */
  minute: number;
  count: number;
  mean: number | null;
  median: number | null;
  /** 25th to 75th percentile. */
  middleHalf: [number, number] | null;
  /** 5th to 95th percentile. */
  nineInTen: [number, number] | null;
}

/** Minutes after midnight and weekday (0 = Sunday) on the clock being shown. */
export function wallClock(time: number, timezone: TimezoneMode): { minute: number; weekday: number } {
  const d = new Date(time);
  return timezone === "utc"
    ? { minute: d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60, weekday: d.getUTCDay() }
    : { minute: d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60, weekday: d.getDay() };
}

/** The value a fraction `q` of the way through ascending values, interpolating between neighbours. */
export function quantile(sorted: readonly number[], q: number): number {
  const at = (sorted.length - 1) * q;
  const below = Math.floor(at);
  const above = Math.min(below + 1, sorted.length - 1);
  return sorted[below]! + (sorted[above]! - sorted[below]!) * (at - below);
}

/**
 * Every day in the range laid over one 24-hour clock. The clock wraps, so
 * 11:50 PM counts towards midnight, and the closing point at 1440 repeats the
 * one at 0.
 */
export function averageDay(records: ReadonlyArray<GlucoseRecord>, timezone: TimezoneMode): DayPoint[] {
  const readings = usableReadings(records).map((r) => ({ minute: wallClock(r.time, timezone).minute, value: r.value }));
  const points: DayPoint[] = [];
  for (let minute = 0; minute <= DAY_MINUTES; minute += STEP_MINUTES) {
    const from = minute - REACH_MINUTES;
    const values: number[] = [];
    for (const r of readings) {
      if ((r.minute - from + DAY_MINUTES) % DAY_MINUTES < 2 * REACH_MINUTES) values.push(r.value);
    }
    if (values.length === 0) {
      points.push({ minute, count: 0, mean: null, median: null, middleHalf: null, nineInTen: null });
      continue;
    }
    values.sort((a, b) => a - b);
    points.push({
      minute,
      count: values.length,
      mean: values.reduce((sum, v) => sum + v, 0) / values.length,
      median: quantile(values, 0.5),
      middleHalf: [quantile(values, 0.25), quantile(values, 0.75)],
      nineInTen: [quantile(values, 0.05), quantile(values, 0.95)],
    });
  }
  return points;
}

function statsBy(
  records: ReadonlyArray<GlucoseRecord>,
  targets: GlucoseTargets,
  groups: number,
  groupOf: (time: number) => number
): Array<ValueStats | null> {
  const readings: Reading[][] = Array.from({ length: groups }, () => []);
  for (const r of usableReadings(records)) readings[groupOf(r.time)]!.push(r);
  return readings.map((group) => valueStats(group, targets));
}

/** Statistics for each hour of the day, from midnight; null for an hour with no readings. */
export function statsByHour(records: ReadonlyArray<GlucoseRecord>, timezone: TimezoneMode, targets: GlucoseTargets): Array<ValueStats | null> {
  return statsBy(records, targets, 24, (time) => Math.floor(wallClock(time, timezone).minute / 60));
}

/** Statistics for each weekday, from Sunday; null for a weekday with no readings. */
export function statsByWeekday(records: ReadonlyArray<GlucoseRecord>, timezone: TimezoneMode, targets: GlucoseTargets): Array<ValueStats | null> {
  return statsBy(records, targets, 7, (time) => wallClock(time, timezone).weekday);
}
