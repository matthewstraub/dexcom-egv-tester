/**
 * Where the charts have their time marks, and what they say. The timeline's are
 * at round times on the clock being shown: every 2 hours over a day, the start of
 * each day over a week or two, and over a month the start of each week, with a
 * small mark for each day between. The charts over one 24-hour clock have them
 * every 2 hours too.
 */
import type { TimezoneMode } from "../../../shared/const";
import { wallClock } from "./dayProfile";
import { formatHour, formatTimeOfDay } from "./timezone";

export interface TimeMark {
  /** When it is, as the chart's scale has it: a moment, or minutes after midnight on a 24-hour clock. */
  time: number;
  /** Where it is across the chart, in px. */
  x: number;
  /** One or two lines of text, and where the middle of them goes. Null for a small mark, which only helps counting. */
  label: { lines: string[]; x: number } | null;
}

/** What Recharts gives anything drawn inside a chart to place it in time: from a time to px, over the readings' first and last. */
export interface TimeScale {
  (time: number): number;
  domain(): number[];
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How many minutes apart the marks are, up to how long a range. A longer one has a mark a day. */
const STEPS = [{ upTo: 5 * MINUTE, step: 1 }, { upTo: 30 * MINUTE, step: 5 }, { upTo: 2 * HOUR, step: 15 }, { upTo: 8 * HOUR, step: 60 }, { upTo: 2 * DAY, step: 120 }];
/** How many minutes apart their labels can be. All of them divide a day, so it's the same hours each day. */
const LABEL_STEPS = [1, 5, 15, 30, 60, 120, 240, 360, 720, 1440];
/** Up to how long a range every day has a label, if there's room. With more they'd be a crowd at any width. */
const EVERY_DAY = 16 * DAY;

/** The labels' type. Every letter of it is as wide. */
export const LABEL_PX = 11;
const widthOf = (text: string) => text.length * LABEL_PX * 0.6;

/** A time of day on the date `time` is on, or some days after it. */
function timeOn(time: number, days: number, minute: number, timezone: TimezoneMode): number {
  const d = new Date(time);
  return timezone === "utc"
    ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days, 0, minute)
    : new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 0, minute).getTime();
}

/** Whether labels in a row can be told apart. Single letters and numbers can be closer together than words. */
function haveRoom(marks: TimeMark[]): boolean {
  const labels = marks.flatMap(({ label }) => label ?? []);
  return labels.every(({ lines, x }, i) => {
    const before = labels[i - 1];
    return lines.every((line, n) => {
      const other = before?.lines[n];
      return !other || x - widthOf(line) / 2 - (before.x + widthOf(other) / 2) >= (line.length > 2 ? 8 : 3);
    });
  });
}

/** Marks at these times on a chart that's `width` px wide, with the first of these wordings that it has room for. A wording gives a mark's lines of text, or null for a small one. */
function withRoom(times: number[], wordings: Array<(time: number) => string[] | null>, scale: TimeScale, width: number): TimeMark[] {
  let marks: TimeMark[] = [];
  for (const wording of wordings) {
    marks = times.map((time) => {
      const x = scale(time);
      const lines = wording(time);
      // The plot stops short of the chart's edge, but by less than half of most labels, so one there moves in to stay whole.
      return { time, x, label: lines && { lines, x: Math.min(x, width - Math.max(...lines.map(widthOf)) / 2) } };
    });
    if (haveRoom(marks)) break;
  }
  return marks;
}

/** The timeline's marks, with the most detailed labels it has room for. */
export function timeMarks(scale: TimeScale, width: number, timezone: TimezoneMode): TimeMark[] {
  const [from, to] = scale.domain() as [number, number];
  const step = STEPS.find(({ upTo }) => to - from <= upTo)?.step;
  const minuteOf = (time: number) => Math.floor(wallClock(time, timezone).minute);
  const dateOf = (time: number, how: Intl.DateTimeFormatOptions) => new Date(time).toLocaleDateString([], { ...how, timeZone: timezone === "utc" ? "UTC" : undefined });

  const times: number[] = [];
  for (let day = 0; timeOn(from, day, 0, timezone) <= to; day++) {
    for (let minute = 0; minute < 1440; minute += step ?? 1440) {
      const time = timeOn(from, day, minute, timezone);
      // On the night the clocks go forward, an hour of these don't exist.
      if (time >= from && time <= to && (!step || minuteOf(time) === minute)) times.push(time);
    }
  }
  // A reading on its own, or two within a minute.
  if (!times.length) times.push(from);

  const hours = (every: number) => (time: number) => {
    const minute = minuteOf(time);
    if (minute % every) return null;
    const hour = step! < 60 ? formatTimeOfDay(minute, timezone) : formatHour(minute / 60, timezone);
    return minute ? [hour] : [hour, dateOf(time, { month: "short", day: "numeric" })];
  };
  const days = (weekly: boolean, weekday: "short" | "narrow", month?: "short") => (time: number) =>
    // Weeks start on Sunday, as in the patterns and the row of days.
    weekly && wallClock(time, timezone).weekday ? null : [dateOf(time, { weekday }), dateOf(time, { month, day: "numeric" })];
  const wordings = step
    ? LABEL_STEPS.filter((every) => every >= step).map(hours)
    : [false, true].filter((weekly) => weekly || to - from <= EVERY_DAY).flatMap((weekly) => [days(weekly, "short", "short"), days(weekly, "short"), days(weekly, "narrow")]);
  return withRoom(times, wordings, scale, width);
}

/** The marks over one 24-hour clock: every 2 hours, from midnight to midnight. */
export function clockMarks(scale: TimeScale, width: number, timezone: TimezoneMode): TimeMark[] {
  const times = Array.from({ length: 13 }, (_, i) => i * 120);
  const hours = (every: number) => (minute: number) => (minute % every ? null : [formatHour(minute / 60, timezone)]);
  return withRoom(times, LABEL_STEPS.filter((every) => every >= 120).map(hours), scale, width);
}
