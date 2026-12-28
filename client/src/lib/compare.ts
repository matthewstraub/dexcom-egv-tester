/**
 * Two periods of the same length, measured the same way: what changed, and
 * whether it's more than chance. Worked out in the browser from the readings of
 * both. compareWords.ts puts it into sentences.
 */
import type { GlucoseTargets } from "../../../shared/const";
import { wallClock } from "./dayProfile";
import { glucoseBand, parseUtc } from "./glucose";
import { READING_INTERVAL_MS, summarizeGlucose, usableReadings, type GlucoseRecord, type GlucoseSummary, type Reading } from "./glucoseStats";
import { countDays, findPatterns, surprise, type Pattern, type Side } from "./patterns";
import { targetFinder } from "./targets";

/** Over fewer days than this, two periods differ a lot whatever happens. */
export const COMPARE_MIN_DAYS = 7;

const DAY_MS = 86_400_000;
/** With fewer of the expected readings than this, a day's average isn't that day's. */
const MIN_COVERAGE = 0.7;
/** Both periods need this many days with enough readings at some hours for those to be compared. */
const MIN_DAYS = 5;

export interface Period {
  records: ReadonlyArray<GlucoseRecord>;
  window: { start: string; end: string };
}

/** One number in both periods. */
export interface Change {
  before: number;
  now: number;
  /** Whether it's more than the days' own ups and downs would usually give. */
  isClear: boolean;
}

/** Some hours of the day, in minutes after local midnight. `to` is past 1440 when they run into the next day. */
export interface Hours {
  from: number;
  to: number;
}

/** Hours at which highs or lows come more often than they did, or less: on how many days, of those with enough readings. */
export interface TimesChange extends Hours {
  before: { times: number; days: number };
  now: { times: number; days: number };
}

/** The hours whose average changed the most, in mg/dL, and the average over the rest of the day. */
export interface PartChange extends Hours {
  before: number;
  now: number;
  rest: { before: number; now: number };
}

export interface Comparison {
  before: GlucoseSummary;
  now: GlucoseSummary;
  /** Shares of readings, 0–1. Low includes very low, and high very high. */
  inRange: Change;
  low: Change;
  high: Change;
  /** mg/dL */
  mean: Change;
  /** % */
  cv: Change;
  /** %; null when the periods are too short for it. */
  gmi: Change | null;
  /** Readings that are there, as a % of those expected. */
  coverage: { before: number; now: number };
  /** Null when they don't clearly come more often, or less, at any time of day. */
  times: Record<Side, TimesChange | null>;
  /** Null when no part of the day clearly changed. */
  part: PartChange | null;
  /** The share in range on each full day of each period, 0–1. */
  days: { before: number[]; now: number[] };
}

/**
 * Whether a change is clear is tested by shuffling: deal the days of both
 * periods out again at random, many times, and see how often the two piles
 * differ by as much as the real periods do. Rarely enough, and it isn't chance.
 *
 * Shuffling takes each day to be separate, but a day is often like the one
 * before it, so luck gets further than it should. That's why the bar is 1 in 50:
 * on made-up periods of 14 days with no real change, time in range gets past it
 * about 1 time in 20. A real change of 18 points does 8 times in 10, and one of
 * 10 points 1 time in 3 (over 30 days, 7 times in 10).
 */
const SHUFFLES = 1000;
const UNLIKELY = 0.02;
/** How many shuffles can differ by as much before it could be chance. */
const ALLOWED = Math.floor(UNLIKELY * (SHUFFLES + 1)) - 1;

/** Deals `count` of the numbers under `size` into the front of the list it returns, differently each time. It's repeatable, so the same readings always give the same answer. */
function dealer(size: number, count: number): () => Int32Array {
  const order = Int32Array.from({ length: size }, (_, i) => i);
  let seed = size * 1009 + count;
  /** From 0 up to 1 (mulberry32). */
  const roll = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => {
    for (let i = 0; i < count; i++) {
      const j = i + Math.floor(roll() * (size - i));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    return order;
  };
}

/** What the whole-day numbers are made of, for some of the readings. */
type Tally = [count: number, sum: number, squares: number, low: number, inRange: number, high: number];

const add = (tallies: ReadonlyArray<Tally>) => tallies.reduce<Tally>((sum, t) => sum.map((n, i) => n + t[i]!) as Tally, [0, 0, 0, 0, 0, 0]);

/** A tally for each 24 hours of a period. Counted from its start rather than from midnight, so each has every hour of the day once. */
function talliesByDay(readings: ReadonlyArray<Reading>, start: number, end: number, targets: GlucoseTargets): Tally[] {
  const targetAt = targetFinder(targets);
  const days = Array.from({ length: Math.max(1, Math.round((end - start) / DAY_MS)) }, (): Tally => [0, 0, 0, 0, 0, 0]);
  for (const { time, value } of readings) {
    // Live readings can be a little past the end.
    const day = days[Math.min(days.length - 1, Math.max(0, Math.floor((time - start) / DAY_MS)))]!;
    const band = glucoseBand(value, targetAt(time));
    day[0]++;
    day[1] += value;
    day[2] += value * value;
    day[band === "inRange" ? 4 : band === "low" || band === "veryLow" ? 3 : 5]++;
  }
  return days.filter(([count]) => count > 0);
}

/** The shares in range, low and high, the average and the CV. */
function measures([count, sum, squares, low, inRange, high]: Tally): number[] {
  const mean = sum / count;
  return [inRange / count, low / count, high / count, mean, (100 * Math.sqrt(Math.max(0, squares / count - mean * mean))) / mean];
}

/** Each measure in both periods. */
function changes(before: Tally[], now: Tally[]): Change[] {
  const all = [...before, ...now];
  const total = add(all);
  const apart = (part: Tally) => {
    const rest = measures(total.map((n, i) => n - part[i]!) as Tally);
    return measures(part).map((value, i) => Math.abs(value - rest[i]!));
  };
  const [old, recent] = [measures(add(before)), measures(add(now))];
  const real = apart(add(now));
  const reached = real.map(() => 0);
  const deal = dealer(all.length, now.length);
  for (let i = 0; i < SHUFFLES; i++) {
    const order = deal();
    apart(add(Array.from(now, (_, k) => all[order[k]!]!))).forEach((difference, n) => {
      if (difference >= real[n]! - 1e-9) reached[n]!++;
    });
  }
  return old.map((value, n) => ({ before: value, now: recent[n]!, isClear: reached[n]! <= ALLOWED }));
}

/** Parts of the day are looked at in half-hour steps, in stretches of 2 to 8 hours. */
const STEP = 30;
const STEPS = 48;
const [SHORTEST, LONGEST] = [4, 16];
const PARTS = Array.from({ length: LONGEST - SHORTEST + 1 }, (_, i) => SHORTEST + i).flatMap((length) => Array.from({ length: STEPS }, (_, start) => ({ start, length })));

/** Readings by half hour, with running totals from midnight on. */
class HalfHours {
  readonly counts = new Float64Array(STEPS);
  readonly sums = new Float64Array(STEPS);
  add(time: number, value: number) {
    const step = Math.floor(wallClock(time, "local").minute / STEP);
    this.counts[step]!++;
    this.sums[step]! += value;
  }
}

/** Each day's average over every part of the day, a row for each day, with NaN where too many readings are missing. */
function averagesByPart(readings: ReadonlyArray<Reading>): Float64Array[] {
  const midnight = (time: number, days = 0) => {
    const d = new Date(time);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
  };
  const days = new Map<number, HalfHours>();
  for (const { time, value } of readings) {
    const day = midnight(time);
    if (!days.has(day)) days.set(day, new HalfHours());
    days.get(day)!.add(time, value);
  }
  return Array.from(days, ([day, today]) => {
    const tomorrow = days.get(midnight(day, 1));
    const [counts, sums] = [new Float64Array(2 * STEPS + 1), new Float64Array(2 * STEPS + 1)];
    for (let i = 0; i < 2 * STEPS; i++) {
      const from = i < STEPS ? today : tomorrow;
      counts[i + 1] = counts[i]! + (from?.counts[i % STEPS] ?? 0);
      sums[i + 1] = sums[i]! + (from?.sums[i % STEPS] ?? 0);
    }
    return Float64Array.from(PARTS, ({ start, length }) => {
      const count = counts[start + length]! - counts[start]!;
      return count * READING_INTERVAL_MS >= MIN_COVERAGE * length * STEP * 60_000 ? (sums[start + length]! - sums[start]!) / count : NaN;
    });
  });
}

/**
 * The part of the day that changed the most, of those that changed by more than
 * chance would seldom do. Each is judged by how far apart the periods' averages
 * are for how much they vary from day to day anyway (an F statistic). Every
 * shuffle gets to put its own best part forward, so having looked at hundreds
 * doesn't make luck look like more.
 */
function mostChangedPart(before: ReadonlyArray<Reading>, now: ReadonlyArray<Reading>): Hours | null {
  const recent = averagesByPart(now);
  const rows = [...recent, ...averagesByPart(before)];
  // How many days have each part, the sum of their averages and of the squares of those: over both periods, then over the days dealt to the later one.
  const [counts, sums, squares, dealtCounts, dealtSums, scores] = Array.from({ length: 6 }, () => new Float64Array(PARTS.length)) as [Float64Array, Float64Array, Float64Array, Float64Array, Float64Array, Float64Array];
  const has = rows.map((row) => row.map((value) => (Number.isNaN(value) ? 0 : 1)));
  rows.forEach((row, r) => row.forEach((value, p) => {
    if (!has[r]![p]) return void (row[p] = 0);
    counts[p]!++;
    sums[p]! += value;
    squares[p]! += value * value;
  }));
  /** Scores every part with these days as the later period, and says what the best one gets. */
  const best = (order: ArrayLike<number>) => {
    dealtCounts.fill(0);
    dealtSums.fill(0);
    for (let k = 0; k < recent.length; k++) {
      const [row, there] = [rows[order[k]!]!, has[order[k]!]!];
      for (let p = 0; p < PARTS.length; p++) {
        dealtCounts[p]! += there[p]!;
        dealtSums[p]! += row[p]!;
      }
    }
    let top = 0;
    for (let p = 0; p < PARTS.length; p++) {
      const [all, a] = [counts[p]!, dealtCounts[p]!];
      const b = all - a;
      scores[p] = 0;
      if (a < MIN_DAYS || b < MIN_DAYS) continue;
      const between = (gapOf(p) ** 2 * a * b) / all;
      const within = squares[p]! - sums[p]! ** 2 / all - between;
      scores[p] = (between * (all - 2)) / Math.max(within, 1e-9);
      if (scores[p]! > top) top = scores[p]!;
    }
    return top;
  };
  const gapOf = (p: number) => dealtSums[p]! / dealtCounts[p]! - (sums[p]! - dealtSums[p]!) / (counts[p]! - dealtCounts[p]!);

  const top = best(rows.map((_, i) => i));
  if (top === 0) return null;
  const real = PARTS.map((part, p) => ({ ...part, score: scores[p]!, gap: gapOf(p) }));
  const deal = dealer(rows.length, recent.length);
  const lucky: number[] = [];
  for (let i = 0, reached = 0; i < SHUFFLES; i++) {
    const score = best(deal());
    if (score >= top && ++reached > ALLOWED) return null;
    lucky.push(score);
  }
  const bar = lucky.sort((a, b) => b - a)[ALLOWED]!;
  const clear = real.filter(({ score }) => score === top || score > bar);
  return aroundTheWidest(before, now, clear.reduce((most, part) => (Math.abs(part.gap) > Math.abs(most.gap) ? part : most)));
}

/** From where the periods are furthest apart in a part of the day, as far each way as they stay at least half as far apart: the bulge you see on the chart. */
function aroundTheWidest(before: ReadonlyArray<Reading>, now: ReadonlyArray<Reading>, { start, length, gap }: { start: number; length: number; gap: number }): Hours {
  const [was, is] = [before, now].map((readings) => {
    const all = new HalfHours();
    for (const { time, value } of readings) all.add(time, value);
    return (step: number) => all.sums[step]! / all.counts[step]!;
  }) as [(step: number) => number, (step: number) => number];
  /** How far apart they are in one half hour, the way this part went. */
  const apart = (step: number) => {
    const at = (step + STEPS) % STEPS;
    return (is(at) - was(at)) * Math.sign(gap) || 0;
  };
  let first = Array.from({ length }, (_, i) => start + i).reduce((most, step) => (apart(step) > apart(most) ? step : most));
  let last = first;
  const enough = apart(first) / 2;
  while (last - first + 1 < LONGEST && Math.max(apart(first - 1), apart(last + 1)) >= enough) {
    if (apart(first - 1) > apart(last + 1)) first--;
    else last++;
  }
  const from = ((first + STEPS) % STEPS) * STEP;
  return { from, to: from + (last - first + 1) * STEP };
}

/** The averages of the readings at some hours, and of the rest. */
function averagesInside(readings: ReadonlyArray<Reading>, { from, to }: Hours): { inside: number; rest: number } {
  const [inside, rest] = [{ sum: 0, count: 0 }, { sum: 0, count: 0 }];
  for (const { time, value } of readings) {
    const { minute } = wallClock(time, "local");
    const group = (minute >= from && minute < to) || minute + 1440 < to ? inside : rest;
    group.sum += value;
    group.count++;
  }
  return { inside: inside.sum / inside.count, rest: rest.sum / rest.count };
}

/**
 * How far apart two counts of days have to be (see `surprise`): 4 of 14 evenings
 * against 11, for example. On made-up periods with no real change, highs get past
 * this about 1 time in 20, and so do lows.
 */
const MIN_SCORE = 3.5;

/**
 * The hours of a pattern in either period that comes on clearly more or fewer
 * days in the other. The averages can miss these: a low is short, so even one on
 * most nights hardly moves them.
 */
function changedTimes(side: Side, patterns: ReadonlyArray<Pattern>, before: Period, now: Period, targets: GlucoseTargets): TimesChange | null {
  let most: { change: TimesChange; score: number } | null = null;
  for (const { from, to } of patterns) {
    const [was, is] = [before, now].map(({ records }) => countDays(side, { from, to }, records, targets)) as [TimesChange["before"], TimesChange["now"]];
    if (was.days < MIN_DAYS || is.days < MIN_DAYS) continue;
    const usual = (was.times + is.times) / (was.days + is.days);
    const score = surprise(was.times, was.days, usual) + surprise(is.times, is.days, usual);
    if (score >= MIN_SCORE && score > (most?.score ?? 0)) most = { change: { from, to, before: was, now: is }, score };
  }
  return most?.change ?? null;
}

/** The readings of the earlier period that are there, as a % of those expected. Its summary leaves out the time after the newest one, as that may still come, but here it never will. */
function coverageWhenOver({ activePct }: GlucoseSummary, readings: ReadonlyArray<Reading>, end: number): number {
  const newest = readings.reduce((latest, { time }) => Math.max(latest, time), -Infinity);
  const missing = Math.max(0, Math.round((end - newest) / READING_INTERVAL_MS) - 1);
  return (100 * readings.length) / ((100 * readings.length) / activePct + missing);
}

/** What changed from one period to the other, or null when either has no readings. */
export function comparePeriods(before: Period, now: Period, targets: GlucoseTargets): Comparison | null {
  const measure = ({ records, window }: Period) => {
    const [start, end] = [parseUtc(window.start), parseUtc(window.end)];
    const readings = usableReadings(records);
    return { end, readings, summary: summarizeGlucose(records, window, targets), days: talliesByDay(readings, start, end, targets), patterns: findPatterns(records, window, targets, end) };
  };
  const [a, b] = [measure(before), measure(now)];
  if (!a.summary || !b.summary || !a.patterns || !b.patterns) return null;

  const [inRange, low, high, mean, cv] = changes(a.days, b.days) as [Change, Change, Change, Change, Change];
  const times = (side: Side) => changedTimes(side, [...b.patterns![side].patterns, ...a.patterns![side].patterns], before, now, targets);
  const hours = mostChangedPart(a.readings, b.readings);
  const [was, is] = hours ? [averagesInside(a.readings, hours), averagesInside(b.readings, hours)] : [];
  const fullDays = ({ inRangeByDay }: NonNullable<typeof a.patterns>) => inRangeByDay.flatMap((day) => (day.inRange === null ? [] : [day.inRange]));
  return {
    before: a.summary, now: b.summary, inRange, low, high, mean, cv,
    gmi: a.summary.gmi === null || b.summary.gmi === null ? null : { before: a.summary.gmi, now: b.summary.gmi, isClear: mean.isClear },
    coverage: { before: coverageWhenOver(a.summary, a.readings, a.end), now: b.summary.activePct },
    times: { low: times("low"), high: times("high") },
    part: hours && { ...hours, before: was!.inside, now: is!.inside, rest: { before: was!.rest, now: is!.rest } },
    days: { before: fullDays(a.patterns), now: fullDays(b.patterns) },
  };
}
