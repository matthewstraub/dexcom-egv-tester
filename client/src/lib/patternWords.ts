/** The patterns in plain words. Every number in them can be checked against the chart. */
import type { GlucoseTargets, TimezoneMode } from "../../../shared/const";
import { quantile, wallClock } from "./dayProfile";
import { GLUCOSE_LIMITS } from "./glucose";
import { formatDuration, formatShare } from "./glucoseStats";
import { surprise, type Findings, type Pattern, type Patterns, type Side, type Turn } from "./patterns";
import { targetFinder } from "./targets";
import { formatHour, formatTimeOfDay } from "./timezone";

/** One line of the card. */
export interface Finding {
  kind: Side | "best";
  headline: string;
  /** Whole sentences. */
  details: string[];
  /** One for each day in the range, oldest first. */
  days: Array<{ day: number; state: "yes" | "no" | "unknown"; /** For the best day's row, 0–1. */ inRange?: number; note: string }>;
  /** What to point at on the chart, or null when there's nothing in particular. */
  spotlight: Spotlight | null;
}

export interface Spotlight {
  kind: Side | "best";
  label: string;
  /** Stretches of the day, in minutes after midnight on the clock being shown. Empty for the best day. */
  hours: Array<{ from: number; to: number }>;
  /** Stretches of the timeline: each time it happened, or the best day. */
  spans: Array<{ from: number; to: number }>;
}

const DAY_MINUTES = 24 * 60;
/** A run of days this unlikely to be luck is worth a mention. */
const UNLIKELY_RUN = 0.1;
/** Weekends and weekdays have to differ by this much, so a chance difference isn't mentioned (see `surprise`). */
const WEEKEND_SCORE = 4;
/** Rebounds are mentioned from this many, and a third of the lows. */
const MIN_REBOUNDS = 3;

const plural = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${n} ${one}s`);
const timesInWords = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const median = (values: number[]) => quantile([...values].sort((a, b) => a - b), 0.5);

/** The part of the day a pattern's middle is in, or just "day" when it lasts for much of one. */
export function partOfDay({ from, to }: { from: number; to: number }): string {
  const hour = (((from + to) / 2) % DAY_MINUTES) / 60;
  const isNight = hour < 6 || hour >= 22;
  if (to - from > (isNight ? 12 : 8) * 60) return "day";
  return isNight ? "night" : hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
}

/** "on most evenings", "every night". */
function howOften({ times, days }: Pattern, part: string): string {
  const share = times / days;
  if (share === 1) return `every ${part}`;
  if (share >= 0.8) return `almost every ${part}`;
  return `on ${share > 0.5 ? "most" : share >= 0.4 ? "many" : share >= 0.2 ? "some" : "a few"} ${part}s`;
}

/** A pattern's hours on the clock being shown. In UTC they move when the clocks change, so there it's the last time they came round in full, which they don't on the night of the change. */
function hoursShown({ from, to, turns }: Pattern, timezone: TimezoneMode): { from: number; to: number } {
  if (timezone === "local") return { from, to };
  const last = turns.findLast((t) => t.to - t.from === (to - from) * 60_000) ?? turns.at(-1)!;
  const [start, end] = [wallClock(last.from, "utc").minute, wallClock(last.to, "utc").minute];
  return { from: start, to: end > start ? end : end + DAY_MINUTES };
}

/** "7–10 PM", "10:30 PM–1 AM", or "03:00–06:00 UTC". */
export function formatHours({ from, to }: { from: number; to: number }, timezone: TimezoneMode): string {
  if (to - from >= DAY_MINUTES) return "all day";
  const name = (minute: number) => {
    const text = minute % 60 ? formatTimeOfDay(minute % DAY_MINUTES, timezone) : formatHour((minute % DAY_MINUTES) / 60, timezone);
    return text === "12 AM" ? "midnight" : text === "12 PM" ? "noon" : text;
  };
  const half = /\s?[AP]M$/i;
  const [start, end] = [name(from), name(to)];
  const isSameHalf = half.test(start) && start.match(half)![0] === end.match(half)?.[0];
  return `${isSameHalf ? start.replace(half, "") : start}–${end}${timezone === "utc" ? " UTC" : ""}`;
}

const dayName = (day: number, long = false) =>
  new Date(day).toLocaleDateString([], { weekday: long ? "long" : "short", month: long ? "long" : "short", day: "numeric" });

/** "Above 180", or "Above target" where the hours have more than one. */
function beyond(side: Side, targets: GlucoseTargets, turns: Turn[]): string {
  const targetAt = targetFinder(targets);
  const limits = new Set<number>();
  for (const { from, to } of turns) for (let time = from; time < to; time += 15 * 60_000) limits.add(targetAt(time)[side]);
  return `${side === "high" ? "Above" : "Below"} ${limits.size === 1 ? Array.from(limits)[0] : "target"}`;
}

/** Whether it has stopped lately, or keeps happening. A day with too few readings ends the run: nothing is known about it. */
function lately(turns: Turn[], unit: string): string | null {
  const known = turns.filter((t) => t.happened !== null);
  const share = known.filter((t) => t.happened).length / known.length;
  const soFar = turns.filter((t) => t.isOver || t.happened).map((t) => t.happened);
  const now = soFar.at(-1) ?? null;
  if (now === null) return null;
  const run = soFar.length - 1 - soFar.findLastIndex((h) => h !== now);
  if (share === 0 || share === 1 || run < 3 || (now ? share : 1 - share) ** run > UNLIKELY_RUN) return null;
  return now ? `It happened on each of the last ${run} ${unit}s.` : `None in the last ${run} ${unit}s.`;
}

/** Whether it's a weekend thing or a weekday one, and how many days of each kind it happened on. */
function byWeekend(turns: Turn[]): { days: "weekends" | "weekdays"; count: string; others: "weekends" | "weekdays"; othersCount: string } | null {
  const known = turns.filter((t) => t.happened !== null);
  const isWeekend = ({ day }: Turn) => [0, 6].includes(new Date(day).getDay());
  const [weekends, weekdays] = [known.filter(isWeekend), known.filter((t) => !isWeekend(t))];
  if (weekends.length < 4 || weekdays.length < 4) return null;
  const times = (some: Turn[]) => some.filter((t) => t.happened).length;
  const usual = times(known) / known.length;
  if (surprise(times(weekends), weekends.length, usual) + surprise(times(weekdays), weekdays.length, usual) < WEEKEND_SCORE) return null;
  const [onEnds, onDays] = [weekends, weekdays].map((some) => `${times(some)} of ${some.length}`) as [string, string];
  return times(weekends) / weekends.length > usual
    ? { days: "weekends", count: onEnds, others: "weekdays", othersCount: onDays }
    : { days: "weekdays", count: onDays, others: "weekends", othersCount: onEnds };
}

/** What a day's square says when it's pointed at. */
function noteFor(side: Side, { day, happened, ms, extreme }: Turn, words: string): string {
  const said = words.toLowerCase();
  const note = happened ? `${said} for ${formatDuration(ms)}, ${side === "high" ? "up" : "down"} to ${extreme}` : happened === null ? "not enough readings" : `not ${said} for 15 minutes`;
  return `${dayName(day)}: ${note}`;
}

/** At this share of all readings, the time of day is no longer the point. */
const MUCH_OF_THE_DAY = 0.5;

function describeSide(f: Findings, rebounds: Patterns["rebounds"], targets: GlucoseTargets, timezone: TimezoneMode): Finding {
  const { side, patterns, wholeDays, share, extreme } = f;
  const isHigh = side === "high";
  const [name, Name] = isHigh ? ["highs", "High"] : ["lows", "Low"];
  const isMostOfDay = share >= MUCH_OF_THE_DAY;
  const main = isMostOfDay ? undefined : patterns[0];
  const turns = main?.turns ?? wholeDays;
  const words = beyond(side, targets, turns);
  const inHours = (p: Pattern) => formatHours(hoursShown(p, timezone), timezone);
  const on = wholeDays.filter((t) => t.happened);
  const weekend = byWeekend(turns);
  /** The other times of day it keeps happening at. */
  const others = main ? patterns.slice(1).map((p) => `${howOften(p, partOfDay(p))}, ${inHours(p)} (${p.times} of ${p.days})`) : [];
  let headline: string;
  const details: string[] = [];

  if (main) {
    const part = partOfDay(main);
    const extremes = main.turns.flatMap((t) => (t.happened ? [t.extreme] : []));
    const outer = extremes.filter((v) => (isHigh ? v > GLUCOSE_LIMITS.veryHigh : v < GLUCOSE_LIMITS.veryLow)).length;
    const outerWords = `, ${outer === main.times ? "each time" : timesInWords(outer)} ${isHigh ? `above ${GLUCOSE_LIMITS.veryHigh}` : `below ${GLUCOSE_LIMITS.veryLow}`}`;
    headline = `${Name} ${howOften(main, part)}, ${inHours(main)}`;
    details.push(
      `${words} on ${main.times} of ${main.days} ${part}s${outer ? outerWords : ""}.`,
      isHigh ? `It usually peaks near ${Math.round(median(extremes))}.` : `The lowest was ${Math.min(...extremes)}.`
    );
  } else if (isMostOfDay) {
    headline = `${Name} for much of the day`;
    const special = patterns[0] && inHours(patterns[0]);
    details.push(`${words} for ${formatShare(share)} of readings, ${special && special !== "all day" ? `especially ${special}` : "at all hours"}.`);
  } else if (on.length === 0) {
    headline = `No ${name}`;
    details.push(`Never ${words.toLowerCase()} for 15 minutes or more.`);
  } else if (on.length <= 2) {
    headline = `Hardly any ${name}`;
    details.push(`${words} only on ${on.map((t) => dayName(t.day)).join(" and ")}.`);
  } else if (weekend) {
    headline = `${Name} mostly on ${weekend.days}`;
    details.push(`${words} on ${weekend.count} ${weekend.days}, against ${weekend.othersCount} ${weekend.others}.`.replace(/weekends/, "weekend days"));
  } else {
    headline = `No pattern to the ${name}`;
    details.push(`${words} on ${plural(on.length, "day")}, at different times.`);
  }
  if (!main) details.push(`The ${isHigh ? "highest" : "lowest"} was ${extreme}.`);

  const isRebound = !isHigh && rebounds.followed >= MIN_REBOUNDS && rebounds.followed * 3 >= rebounds.lows;
  const remarks = [
    others.length > 0 && `Also ${others.join(", and ")}.`,
    // Not both: with highs on the two days of a weekend, the last few days can look like a run.
    weekend ? main && `Mostly on ${weekend.days}: ${weekend.count}, against ${weekend.othersCount} on ${weekend.others}.` : lately(turns, main ? partOfDay(main) : "day"),
    isRebound && `After ${rebounds.followed} of ${plural(rebounds.lows, "low")}, glucose went high within 2 hours.`,
  ].filter((remark) => typeof remark === "string");
  // Two at most, or one that already has two other times in it, to keep it short.
  details.push(...remarks.slice(0, others.length > 1 ? 1 : 2));

  return {
    kind: side, headline, details,
    days: turns.map((t) => ({ day: t.day, state: t.happened ? "yes" : t.happened === null ? "unknown" : "no", note: noteFor(side, t, words) })),
    spotlight: patterns.length === 0 ? null : {
      kind: side, label: patterns.length === 1 && main ? headline : `${Name}: ${new Intl.ListFormat("en").format(patterns.map(inHours))}`,
      hours: patterns.flatMap((p) => {
        const { from, to } = hoursShown(p, timezone);
        return to <= DAY_MINUTES ? [{ from, to }] : [{ from, to: DAY_MINUTES }, { from: 0, to: to - DAY_MINUTES }];
      }),
      spans: patterns.flatMap((p) => p.turns.filter((t) => t.happened).map(({ from, to }) => ({ from, to }))),
    },
  };
}

function describeBest({ best, inRangeByDay }: Patterns): Finding {
  const days = inRangeByDay.map(({ day, inRange }) => ({
    day, state: inRange === null ? ("unknown" as const) : day === best?.day ? ("yes" as const) : ("no" as const),
    inRange: inRange ?? undefined, note: `${dayName(day)}: ${inRange === null ? "not a full day of readings" : `${formatShare(inRange)} in range`}`,
  }));
  if (!best) return { kind: "best", headline: "No best day yet", details: ["There isn't a full day of readings to compare."], days, spotlight: null };
  if (best.inRange === 0) return { kind: "best", headline: "No best day", details: ["No day had any readings in range."], days: days.map((d) => ({ ...d, state: d.state === "yes" ? "no" : d.state })), spotlight: null };
  const d = new Date(best.day);
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  const headline = `Best day: ${dayName(best.day, true)}`;
  const isPerfect = best.inRange === 1;
  return {
    kind: "best", headline, days,
    details: [
      isPerfect
        ? `In range all day${best.equals ? `, the ${best.equals === 1 ? "steadier" : "steadiest"} of ${best.equals + 1} such days` : ""}.`
        : `In range for ${best.inRange > 0.99 ? "over 99%" : formatShare(best.inRange)} of the day, against ${formatShare(best.overall)} overall.`,
      `It averaged ${Math.round(best.mean)}.`,
    ],
    spotlight: { kind: "best", label: headline, hours: [], spans: [{ from: best.day, to: next }] },
  };
}

/** The card's three lines, always the same three: lows, highs and the best day. */
export function describePatterns(patterns: Patterns, targets: GlucoseTargets, timezone: TimezoneMode): Finding[] {
  return [
    describeSide(patterns.low, patterns.rebounds, targets, timezone),
    describeSide(patterns.high, patterns.rebounds, targets, timezone),
    describeBest(patterns),
  ];
}
