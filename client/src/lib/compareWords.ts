/** The comparison in plain words. Every number in them can be checked against the page. */
import type { TimezoneMode } from "../../../shared/const";
import type { Change, Comparison, Hours, TimesChange } from "./compare";
import { wallClock } from "./dayProfile";
import { parseUtc } from "./glucose";
import { formatDuration, formatShare, GLUCOSE_GOALS } from "./glucoseStats";
import { formatHours, partOfDay } from "./patternWords";
import type { Side } from "./patterns";

export interface ComparisonWords {
  headline: string;
  /** Whole sentences. */
  details: string[];
  /** The hours they name, to frame on the chart. */
  frames: Frame[];
}

export interface Frame {
  kind: Side | "average";
  label: string;
  /** In minutes after midnight on the clock being shown, split where they run past it. */
  hours: Hours[];
}

const DAY_MS = 86_400_000;
const DAY_MINUTES = 24 * 60;
/** A clear difference in time in range is worth a mention from 2 percentage points, which is half an hour a day. One that isn't clear, from 5, the step that's linked to better health (international consensus). */
const [MIN_POINTS, MIN_POINTS_UNCLEAR] = [2, 5];
/** When the rest of the day changed at least half as much as the hours that changed the most, it's the whole day that changed. */
const ALL_DAY = 0.5;
/** Hours longer than this aren't an evening or a morning any more. */
const LONG_PART = 5 * 60;

/** From this far apart, two periods can have the same dates. */
const NEARLY_A_YEAR_MS = 300 * DAY_MS;

type Window = { start: string; end: string };

/**
 * What to call the periods: "Nov 30–Dec 14", or "Dec 14–28" within one month, with
 * the year when they're about a year apart. The days are local ones even while the
 * page shows UTC, as in the patterns card.
 */
export function periodNames(before: Window, now: Window): { before: string; now: string } {
  const hasYear = parseUtc(now.start) - parseUtc(before.start) > NEARLY_A_YEAR_MS;
  const name = ({ start, end }: Window) => {
    const [from, to] = [new Date(parseUtc(start)), new Date(parseUtc(end))];
    const month = (d: Date) => d.toLocaleDateString([], { month: "short" });
    return `${month(from)} ${from.getDate()}–${month(from) === month(to) ? "" : `${month(to)} `}${to.getDate()}${hasYear ? `, ${to.getFullYear()}` : ""}`;
  };
  return { before: name(before), now: name(now) };
}

/** How much more or less time a share of the day is: "2h 10m". */
export const timeADay = ({ before, now }: Change) => formatDuration(Math.abs(now - before) * DAY_MS);

/**
 * How many minutes the clock being shown is ahead of the local one, 0–1439. In UTC
 * that changes when the clocks do, so it's how it was at the newest reading, for
 * both periods: 7 PM is then the same time in either.
 */
export function clockAhead(timezone: TimezoneMode, newest: number): number {
  if (timezone === "local") return 0;
  return Math.round(wallClock(newest, "utc").minute - wallClock(newest, "local").minute + DAY_MINUTES) % DAY_MINUTES;
}

/** Local hours on the clock being shown. */
function hoursShown({ from, to }: Hours, timezone: TimezoneMode, newest: number): Hours {
  const start = (from + clockAhead(timezone, newest)) % DAY_MINUTES;
  return { from: start, to: start + to - from };
}

const isMoreOften = ({ before, now }: TimesChange) => now.times / now.days > before.times / before.days;

/** The headline, about time in range, and what else clearly changed. `newest` is the time of the newest reading, and `names` what to call the periods. */
export function describeComparison(c: Comparison, timezone: TimezoneMode, newest: number, names: { before: string; now: string }): ComparisonWords {
  const { inRange, low, high, mean, times, part, coverage, days } = c;
  const inWords = (hours: Hours) => formatHours(hoursShown(hours, timezone, newest), timezone);
  const averages = (some: { before: number; now: number }) => `${Math.round(some.now)} on average, ${Math.round(some.before)} before`;
  const isAllDay = part !== null && mean.isClear && (part.rest.now - part.rest.before) / (part.now - part.before) >= ALL_DAY;

  /** How much of the time it's high or low, and on how many evenings or nights. Null when neither clearly changed. */
  const about = (side: Side, share: Change): string | null => {
    const name = side === "high" ? "Highs" : "Lows";
    const [was, is] = [formatShare(share.before), formatShare(share.now)];
    const said: string[] = [];
    if (share.isClear && was !== is) said.push(`${name} ${share.now > share.before ? "rose" : "fell"} from ${was} to ${is} of the time.`);
    const change = times[side];
    if (change) {
      const { before, now } = change;
      said.push(`${said.length ? "They" : name} came on ${now.times} of ${now.days} ${partOfDay(change)}s, ${inWords(change)}, ${isMoreOften(change) ? "up" : "down"} from ${before.times} of ${before.days}.`);
    }
    return said.length ? said.join(" ") : null;
  };
  const [highs, lows] = [about("high", high), about("low", low)];
  const isWorse = (side: Side, share: Change) => (share.isClear || !times[side] ? share.now > share.before : isMoreOften(times[side]));

  const details: string[] = [];
  const [was, is] = [formatShare(inRange.before), formatShare(inRange.now)];
  const points = Math.abs(Math.round(inRange.now * 100) - Math.round(inRange.before * 100));
  const isMore = inRange.now > inRange.before;
  let headline: string;
  if (points < (inRange.isClear ? MIN_POINTS : MIN_POINTS_UNCLEAR)) {
    headline = `About the same: in range ${is} of the time, ${was === is ? "as before" : `${was} before`}`;
  } else if (inRange.isClear) {
    headline = `In range ${isMore ? "more" : "less"} of the time: ${is}, ${isMore ? "up" : "down"} from ${was}`;
    details.push(`That's ${timeADay(inRange)} ${isMore ? "more" : "less"} a day.`);
  } else if (highs || lows) {
    headline = `In range ${is} of the time, ${was} before`;
  } else {
    headline = `In range ${is} of the time, ${was} before: it could be chance`;
    const all = [...days.before, ...days.now];
    if (all.length) details.push(`Single days went from ${formatShare(Math.min(...all))} to ${formatShare(Math.max(...all))}, so ${points} points can come from a few good or bad days.`);
  }

  if (highs && lows) {
    // Fewer highs at the price of more lows, or the other way round: the bad news goes last, where it isn't missed.
    const [first, last] = isWorse("high", high) && !isWorse("low", low) ? [lows, highs] : [highs, lows];
    details.push(first, isWorse("high", high) !== isWorse("low", low) ? `But ${last[0]!.toLowerCase()}${last.slice(1)}` : last);
  } else if (highs || lows) {
    details.push((highs ?? lows)!, `${highs ? "Lows" : "Highs"} didn't clearly change.`);
  }

  if (isAllDay) {
    details.push(`Glucose is ${mean.now > mean.before ? "higher" : "lower"} all day: ${averages(mean)}.`);
  } else if (part && !times.high && !times.low) {
    const name = partOfDay(part);
    const when = name === "night" ? "at night, " : `in the ${name}, `;
    details.push(`The biggest change is ${part.to - part.from > LONG_PART ? "" : when}${inWords(part)}: ${averages(part)}.`);
  } else if (!highs && !lows) {
    details.push(inRange.isClear || mean.isClear ? "Neither highs nor lows clearly changed on their own." : "Highs, lows and times of day didn't clearly change either.");
  }

  const thin = (["before", "now"] as const).filter((side) => coverage[side] < GLUCOSE_GOALS.activeAtLeast);
  if (thin.length) details.push(`Only ${thin.map((side) => `${Math.floor(coverage[side])}% of the readings from ${names[side]}`).join(" and ")} are there, so take this with care.`);

  const frame = (kind: Frame["kind"], what: string, hours: Hours): Frame => {
    const { from, to } = hoursShown(hours, timezone, newest);
    return { kind, label: `${what}, ${inWords(hours)}`, hours: to <= DAY_MINUTES ? [{ from, to }] : [{ from, to: DAY_MINUTES }, { from: 0, to: to - DAY_MINUTES }] };
  };
  const frames = (["high", "low"] as const).flatMap((side) => {
    const change = times[side];
    return change ? [frame(side, `${isMoreOften(change) ? "More" : "Fewer"} ${side}s`, change)] : [];
  });
  if (!frames.length && part && !isAllDay) frames.push(frame("average", "Changed most", part));
  return { headline, details, frames };
}

/** What to call the later period: a range that's over isn't "now". */
export const laterName = (now: Window) => (Date.now() - parseUtc(now.end) < DAY_MS ? "Now" : "After");

/** One number of both periods, as it's shown. */
export interface ChangeRow {
  label: string;
  unit?: string;
  band?: "inRange" | "high" | "low";
  change: Change;
  format: (value: number) => string;
  /** How far apart they are, or null when they're shown as the same. */
  apart: string | null;
  /** Which way is better, if either is. */
  better?: "more" | "less";
}

export function changeRows({ inRange, low, high, mean, cv, gmi }: Comparison): ChangeRow[] {
  const share = (label: string, band: ChangeRow["band"], change: Change, better: ChangeRow["better"]): ChangeRow => ({ label, band, change, better, format: formatShare, apart: change.now === change.before ? null : `${timeADay(change)} a day` });
  /** The difference between the numbers as they're shown, so it adds up. */
  const number = (label: string, change: Change, digits: number, rest: Partial<ChangeRow>): ChangeRow => {
    const apart = Math.abs(Number(change.now.toFixed(digits)) - Number(change.before.toFixed(digits))).toFixed(digits);
    return { label, change, format: (value) => value.toFixed(digits), apart: Number(apart) ? apart : null, ...rest };
  };
  const percent = (value: number) => `${value.toFixed(1)}%`;
  return [
    share("In range", "inRange", inRange, "more"),
    share("High", "high", high, "less"),
    share("Low", "low", low, "less"),
    // Lower isn't always better for these two: it can come from lows.
    number("Average", mean, 0, { unit: "mg/dL" }),
    ...(gmi ? [number("GMI", gmi, 1, { format: percent })] : []),
    number("CV", cv, 1, { format: percent, better: "less" }),
  ];
}
