/**
 * Highs and lows that come back at the same time of day, and the best day,
 * worked out in the browser from the readings already on the page.
 * patternWords.ts puts them into sentences.
 *
 * Days here are the ones on this computer's clock, even while the page shows
 * UTC: an evening is still an evening then, only its hours read differently.
 */
import type { GlucoseTargets } from "../../../shared/const";
import { quantile, wallClock } from "./dayProfile";
import { glucoseBand, parseUtc } from "./glucose";
import { READING_INTERVAL_MS, usableReadings, valueStats, type GlucoseRecord, type Reading, type ValueStats } from "./glucoseStats";
import { targetFinder } from "./targets";

export type Side = "low" | "high";

/** Days are compared with each other, and over fewer than this anything looks like a pattern. */
export const PATTERNS_MIN_DAYS = 7;

const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;

/** A high or low counts from 15 minutes, or three readings (international consensus). */
const MIN_READINGS = 3;
/** One that comes back within 15 minutes never really ended. The spare half interval is for timestamps that drift. */
const SAME_EPISODE_MS = 3.5 * READING_INTERVAL_MS;
/** A high this soon after a low is a rebound. */
const REBOUND_MS = 2 * 3_600_000;
/** With fewer of the expected readings than this there's no telling what happened. */
const MIN_COVERAGE = 0.7;
/** A range from 12:05 AM or to 11:55 PM still has the whole day. */
const FULL_DAY_SLACK_MS = 2 * READING_INTERVAL_MS;

/** Hours are looked at in half-hour steps, in stretches of 1 to 4 hours. */
const STEP = 30;
const STEPS = DAY_MINUTES / STEP;
const [SHORTEST, LONGEST] = [2, 8];

/** A pattern takes this many days with enough readings, and has to happen on this many of them. */
const MIN_DAYS = 5;
const MIN_TIMES = 3;
/**
 * And it has to stand out from the other hours by this much (see `surprise`).
 * Tried on made-up ranges of 14 and 30 days: highs at random times get past this
 * up to 1 time in 10, and an evening high on half the days is found 9 times in 10
 * or more when there are few others. Lows matter more, so they need less, and get
 * past by chance up to 1 time in 4.
 */
const MIN_SCORE: Record<Side, number> = { low: 3, high: 4 };
const MAX_PATTERNS = 3;
/** Anything this close to a pattern's hours is part of it, coming early or late: a few late dinners aren't a pattern of their own. */
const SAME_PATTERN_MS = 2 * 3_600_000;

/** Readings beyond the target for 15 minutes or more, oldest first. */
type Episode = Reading[];
const startOf = (e: Episode) => e[0]!.time;
const endOf = (e: Episode) => e.at(-1)!.time + READING_INTERVAL_MS;

/** One day's turn: the hours of a pattern, or a whole day. */
export interface Turn {
  /** Local midnight of the day it starts on. */
  day: number;
  from: number;
  to: number;
  /** Whether it was beyond the target for 15 minutes or more. Null when it wasn't, but too many readings are missing to be sure. */
  happened: boolean | null;
  /** False while it's still under way or to come, as this evening is this morning. */
  isOver: boolean;
  /** If it happened: how long that lasted, going by the readings, and how far it went. */
  ms: number;
  extreme: number;
}

export interface Pattern {
  /** In minutes after local midnight. `to` is past 1440 when the hours run into the next day. */
  from: number;
  to: number;
  /** How many days it happened on, of those with enough readings. */
  times: number;
  days: number;
  /** One for each day in the range. */
  turns: Turn[];
}

export interface Findings {
  side: Side;
  /** Strongest first. Empty when the highs or lows are at no particular time, or there are none. */
  patterns: Pattern[];
  /** Each day in the range as a whole. */
  wholeDays: Turn[];
  /** Share of all readings beyond the target, 0–1, as the summary has it. */
  share: number;
  /** The highest or lowest reading of all. */
  extreme: number;
}

export interface BestDay {
  day: number;
  /** Shares of readings in range, 0–1. */
  inRange: number;
  overall: number;
  mean: number;
  /** How many other days were in range just as much. */
  equals: number;
}

export interface Patterns {
  low: Findings;
  high: Findings;
  /** Of the lows, how many were followed by a high within 2 hours. */
  rebounds: { lows: number; followed: number };
  /** Null when there's no full day of readings. */
  best: BestDay | null;
  /** The share in range on each day of the range, or null for one without a full day of readings. */
  inRangeByDay: Array<{ day: number; inRange: number | null }>;
}

/** Local midnight on the day `days` after the one `time` is in. */
function midnight(time: number, days = 0): number {
  const d = new Date(time);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

/** A clock time on a day, which stays right when the clocks change. `minute` can be past 1440, for the day after. */
function onDay(day: number, minute: number): number {
  const d = new Date(day);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, minute).getTime();
}

/** What the clock says at a time, in minutes after midnight on a day, which it can be a day or more either side of. */
const minuteOn = (day: number, time: number) => Math.round((midnight(time) - day) / (DAY_MINUTES * MINUTE_MS)) * DAY_MINUTES + wallClock(time, "local").minute;

/** The readings from one time up to another, from ones that are oldest first. */
function between<T extends { time: number }>(readings: ReadonlyArray<T>, from: number, to: number): T[] {
  const firstAt = (time: number) => {
    let [lo, hi] = [0, readings.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (readings[mid]!.time < time) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return readings.slice(firstAt(from), firstAt(to));
}

function episodesOf(side: Side, readings: ReadonlyArray<Reading>, targets: GlucoseTargets): Episode[] {
  const targetAt = targetFinder(targets);
  const bands = side === "high" ? ["high", "veryHigh"] : ["low", "veryLow"];
  const episodes: Episode[] = [];
  for (const r of readings) {
    if (!bands.includes(glucoseBand(r.value, targetAt(r.time)))) continue;
    const last = episodes.at(-1);
    if (last && r.time - last.at(-1)!.time <= SAME_EPISODE_MS) last.push(r);
    else episodes.push([r]);
  }
  return episodes.filter((e) => e.length >= MIN_READINGS);
}

/** Counts readings by half hour, with the days end to end, and says how many there are from one half hour to another. */
function tally(days: number[], readings: ReadonlyArray<Reading>): (from: number, to: number) => number {
  const upTo = new Int32Array(days.length * STEPS + 1);
  let day = 0;
  for (const { time } of readings) {
    while (day + 1 < days.length && time >= days[day + 1]!) day++;
    const d = new Date(time);
    upTo[day * STEPS + Math.floor((d.getHours() * 60 + d.getMinutes()) / STEP) + 1]!++;
  }
  for (let i = 1; i < upTo.length; i++) upTo[i]! += upTo[i - 1]!;
  return (from, to) => upTo[to]! - upTo[from]!;
}

/** How surprising it is for something to happen this many times when it usually happens on this share of days (a log-likelihood ratio). */
export function surprise(times: number, days: number, usual: number): number {
  const part = (n: number, expected: number) => (n === 0 ? 0 : n * Math.log(n / expected));
  return part(times, days * usual) + part(days - times, days * (1 - usual));
}

/**
 * The hours that stand out the most, in minutes after midnight, or null when
 * none do. Every stretch from 1 to 4 hours is tried (a scan statistic). A longer
 * one catches more days by luck, so each is only compared with others its length.
 */
function busiestHours(side: Side, days: number[], readings: ReadonlyArray<Reading>, beyond: ReadonlyArray<Reading>): [number, number] | null {
  const [seenIn, beyondIn] = [tally(days, readings), tally(days, beyond)];
  let best: { hours: [number, number]; score: number; readings: number } | null = null;
  for (let length = SHORTEST; length <= LONGEST; length++) {
    const enough = MIN_COVERAGE * length * ((STEP * MINUTE_MS) / READING_INTERVAL_MS);
    const stretches = Array.from({ length: STEPS }, (_, start) => {
      const stretch = { start, times: 0, days: 0, readings: 0 };
      for (let at = start; at + length <= days.length * STEPS; at += STEPS) {
        if (seenIn(at, at + length) < enough) continue;
        const count = beyondIn(at, at + length);
        stretch.days++;
        stretch.readings += count;
        if (count >= MIN_READINGS) stretch.times++;
      }
      return stretch;
    });
    const usual = stretches.reduce((sum, s) => sum + s.times, 0) / Math.max(1, stretches.reduce((sum, s) => sum + s.days, 0));
    for (const s of stretches) {
      if (s.days < MIN_DAYS || s.times < MIN_TIMES || s.times <= usual * s.days) continue;
      const score = surprise(s.times, s.days, usual);
      // Between equals, the one with the most readings: a stretch that only catches the start of each is as good at counting days.
      if (score >= MIN_SCORE[side] && (!best || score > best.score || (score === best.score && s.readings > best.readings))) {
        best = { hours: [s.start * STEP, (s.start + length) * STEP], score, readings: s.readings };
      }
    }
  }
  return best?.hours ?? null;
}

const median = (values: number[]) => quantile([...values].sort((a, b) => a - b), 0.5);

function findSide(side: Side, days: number[], readings: ReadonlyArray<Reading>, targets: GlucoseTargets, overall: ValueStats, end: number): Findings {
  const isHigh = side === "high";
  const episodes = episodesOf(side, readings, targets);
  const beyond = episodes.flat();
  const turn = (day: number, from: number, to: number, happened: boolean, it: Reading[]): Turn => {
    const values = it.map((r) => r.value);
    // 2 to 3 AM doesn't exist on the night the clocks go forward, so there's nothing to know about it.
    const isKnown = to > from && between(readings, from, to).length * READING_INTERVAL_MS >= MIN_COVERAGE * (to - from);
    return { day, from, to, happened: happened || (isKnown ? false : null), isOver: to <= end, ms: values.length * READING_INTERVAL_MS, extreme: isHigh ? Math.max(...values) : Math.min(...values) };
  };
  const patternOn = (day: number, fromMinute: number, toMinute: number): Turn => {
    const [from, to] = [onDay(day, fromMinute), onDay(day, toMinute)];
    // All of each one that reaches into these hours, since it can peak outside them.
    const it = episodes.filter((e) => e[0]!.time < to && e.at(-1)!.time >= from).flat();
    return turn(day, from, to, between(beyond, from, to).length >= MIN_READINGS, it);
  };
  const wholeDay = (day: number): Turn => {
    const [from, to] = [day, midnight(day, 1)];
    const it = between(beyond, from, to);
    // One that starts just before midnight can be too short on either side of it. It counts on the day it starts.
    return turn(day, from, to, it.length >= MIN_READINGS || episodes.some((e) => startOf(e) >= from && startOf(e) < to), it);
  };

  const patterns: Pattern[] = [];
  let left = episodes;
  while (patterns.length < MAX_PATTERNS) {
    const core = busiestHours(side, days, readings, left.flat());
    if (!core) break;

    // These are often only the middle: a high after dinner can be there at 8 PM on
    // most days and last from 7 to 10. So go by when it usually starts and ends,
    // and keep only what else is needed to catch the ones at other times.
    const starts: number[] = [];
    const ends: number[] = [];
    for (const day of days) {
      const [from, to] = [onDay(day, core[0]), onDay(day, core[1])];
      const mine = left.filter((e) => startOf(e) < to && endOf(e) > from);
      if (!mine.length) continue;
      starts.push(minuteOn(day, startOf(mine[0]!)));
      ends.push(minuteOn(day, endOf(mine.at(-1)!)));
    }
    const usually = (minutes: number[]) => Math.round(median(minutes) / STEP) * STEP;
    const first = Math.max(core[0], Math.floor(Math.min(...starts) / STEP) * STEP);
    const last = Math.min(core[1], Math.ceil(Math.max(...ends) / STEP) * STEP);
    const start = Math.min(first, usually(starts));
    const length = Math.min(Math.max(last, usually(ends)) - start, DAY_MINUTES);
    // Highs that last for days can start several before the hours they were found at.
    const from = start + Math.max(0, Math.ceil(-start / DAY_MINUTES)) * DAY_MINUTES;
    const to = from + length;

    const turns = days.map((day) => patternOn(day, from, to));
    patterns.push({ from, to, turns, times: turns.filter((t) => t.happened).length, days: turns.filter((t) => t.happened !== null).length });
    // What these don't explain may hold another pattern, such as breakfast besides dinner. It's judged without them.
    left = left.filter((e) => !turns.some((t) => startOf(e) < t.to + SAME_PATTERN_MS && endOf(e) > t.from - SAME_PATTERN_MS));
  }
  const { bands, min, max } = overall;
  return { side, patterns, wholeDays: days.map(wholeDay), share: isHigh ? bands.high + bands.veryHigh : bands.low + bands.veryLow, extreme: isHigh ? max : min };
}

/** How many days it was high, or low, at some hours, of those with enough readings then: a pattern's count, for one found in another period. */
export function countDays(side: Side, { from, to }: { from: number; to: number }, records: ReadonlyArray<GlucoseRecord>, targets: GlucoseTargets): { times: number; days: number } {
  const readings = usableReadings(records).sort((a, b) => a.time - b.time);
  const beyond = episodesOf(side, readings, targets).flat();
  const count = { times: 0, days: 0 };
  if (!readings.length) return count;
  for (let day = midnight(readings[0]!.time, -1); day <= readings.at(-1)!.time; day = midnight(day, 1)) {
    const [start, end] = [onDay(day, from), onDay(day, to)];
    // Unlike a pattern's own count, not even one that happened: a day the period only covers in part would then count when it's high, but not when it isn't.
    if (end <= start || between(readings, start, end).length * READING_INTERVAL_MS < MIN_COVERAGE * (end - start)) continue;
    count.days++;
    if (between(beyond, start, end).length >= MIN_READINGS) count.times++;
  }
  return count;
}

/** Everything the patterns card says, or null when there are no readings. */
export function findPatterns(records: ReadonlyArray<GlucoseRecord>, window: { start: string; end: string }, targets: GlucoseTargets, now = Date.now()): Patterns | null {
  const readings = usableReadings(records).sort((a, b) => a.time - b.time);
  const overall = valueStats(readings, targets);
  if (!overall) return null;
  // Every day of the range, with or without readings, except any still to come. Live readings can be newer than its end.
  const from = Math.min(parseUtc(window.start), readings[0]!.time);
  const to = Math.max(Math.min(parseUtc(window.end), now), readings.at(-1)!.time + 1);
  const days: number[] = [];
  for (let day = midnight(from); day < to; day = midnight(day, 1)) days.push(day);

  const low = findSide("low", days, readings, targets, overall, to);
  const high = findSide("high", days, readings, targets, overall, to);
  const highs = episodesOf("high", readings, targets).map(startOf);
  const lows = episodesOf("low", readings, targets);
  const followed = lows.filter((l) => highs.some((h) => h >= startOf(l) && h <= endOf(l) + REBOUND_MS)).length;

  // Neither today nor a day the range only covers in part can be the best: the rest of it might not be as good.
  const stats = days.map((day) => {
    const next = midnight(day, 1);
    const mine = between(readings, day, next);
    const isFull = day >= from - FULL_DAY_SLACK_MS && next <= to + FULL_DAY_SLACK_MS && mine.length * READING_INTERVAL_MS >= MIN_COVERAGE * (next - day);
    return { day, stats: isFull ? valueStats(mine, targets) : null };
  });
  // Between equals, the steadiest.
  const full = stats.flatMap(({ day, stats }) => (stats ? [{ day, ...stats, inRange: stats.bands.inRange }] : []));
  const [top, ...rest] = full.sort((a, b) => b.inRange - a.inRange || a.sd - b.sd);
  return {
    low, high,
    rebounds: { lows: lows.length, followed },
    best: top ? { day: top.day, inRange: top.inRange, overall: overall.bands.inRange, mean: top.mean, equals: rest.filter((d) => d.inRange === top.inRange).length } : null,
    inRangeByDay: stats.map(({ day, stats }) => ({ day, inRange: stats && stats.bands.inRange })),
  };
}
