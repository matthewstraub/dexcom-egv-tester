import type { GlucoseTargets } from "../../../shared/const";
import { glucoseBand, parseUtc, type GlucoseBand } from "./glucose";
import { targetFinder } from "./targets";

/**
 * Summary statistics for a range of readings, as Dexcom Clarity and the
 * standard AGP report show them. Computed in the browser from the records
 * already on the page; nothing extra is fetched.
 */

/** A Dexcom sensor reads every 5 minutes. */
export const READING_INTERVAL_MS = 5 * 60_000;

/** GMI needs at least this many days of data to mean anything (international consensus). */
export const GMI_MIN_DAYS = 14;

/** Consensus goals, shown beside each number. The CV goal is "at or below". */
export const GLUCOSE_GOALS = { meanBelow: 154, gmiBelow: 7, cvAtMost: 36, activeAtLeast: 70 } as const;

const DAY_MS = 86_400_000;

/** The parts of a reading the statistics use. */
export interface GlucoseRecord {
  systemTime: string;
  value: number | null;
}

/** Statistics for any group of readings: a whole range, or one hour or weekday of it. */
export interface ValueStats {
  /** Readings with a value. */
  count: number;
  /** mg/dL */
  mean: number;
  /** Population standard deviation, mg/dL. */
  sd: number;
  min: number;
  max: number;
  /** Share of readings in each band, 0–1, each judged by the target in force at its time. */
  bands: Record<GlucoseBand, number>;
}

export interface GlucoseSummary extends ValueStats {
  /** Coefficient of variation, %. */
  cv: number;
  /** Glucose Management Indicator (an estimated A1C), %; null when the window is under GMI_MIN_DAYS. */
  gmi: number | null;
  /**
   * Readings received as a % of those expected every 5 minutes, from the
   * window start to the newest reading. Time after the newest reading isn't
   * counted: those readings may simply not have synced yet.
   */
  activePct: number;
  /** The longest stretch without a reading, from the window start to the newest reading. */
  longestGapMs: number;
  /** The window's length. */
  windowMs: number;
  /** The readings from each target's hours on their own, when the night has its own. Null inside for one without any. */
  dayAndNight: { day: ValueStats | null; night: ValueStats | null } | null;
}

/** A reading with both a time and a value. */
export interface Reading {
  time: number;
  value: number;
}

/** GMI (%) from mean glucose in mg/dL (Bergenstal et al., 2018). */
export function gmiFromMean(mean: number): number {
  return 3.31 + 0.02392 * mean;
}

/** The readings that have both a time and a value. */
export function usableReadings(records: ReadonlyArray<GlucoseRecord>): Reading[] {
  const readings: Reading[] = [];
  for (const { systemTime, value } of records) {
    const time = parseUtc(systemTime);
    if (typeof value === "number" && Number.isFinite(value) && Number.isFinite(time)) readings.push({ time, value });
  }
  return readings;
}

/** Statistics for a group of readings; null when there are none. */
export function valueStats(readings: ReadonlyArray<Reading>, targets: GlucoseTargets): ValueStats | null {
  const n = readings.length;
  if (n === 0) return null;
  const targetAt = targetFinder(targets);

  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  const counts: Record<GlucoseBand, number> = { veryLow: 0, low: 0, inRange: 0, high: 0, veryHigh: 0 };
  for (const { time, value: v } of readings) {
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
    counts[glucoseBand(v, targetAt(time))]++;
  }
  const mean = sum / n;
  let squares = 0;
  for (const { value } of readings) squares += (value - mean) ** 2;
  const bands = Object.fromEntries(
    Object.entries(counts).map(([band, c]) => [band, c / n])
  ) as Record<GlucoseBand, number>;

  return { count: n, mean, sd: Math.sqrt(squares / n), min, max, bands };
}

export function summarizeGlucose(
  records: ReadonlyArray<GlucoseRecord>,
  window: { start: string; end: string },
  targets: GlucoseTargets
): GlucoseSummary | null {
  const readings = usableReadings(records);
  const stats = valueStats(readings, targets);
  if (!stats) return null;
  const { count: n, mean, sd } = stats;
  const times = readings.map((r) => r.time);

  const startMs = parseUtc(window.start);
  const endMs = parseUtc(window.end);
  const windowMs = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : 0;

  // Expected readings are counted gap by gap rather than from the overall
  // span, so timestamps that drift a few seconds off 5 minutes don't add up
  // to "missing" readings over a long window.
  times.sort((a, b) => a - b);
  const from = Number.isFinite(startMs) ? Math.min(startMs, times[0]!) : times[0]!;
  let longestGapMs = times[0]! - from;
  let expected = 1 + Math.floor(longestGapMs / READING_INTERVAL_MS);
  for (let i = 1; i < n; i++) {
    const gap = times[i]! - times[i - 1]!;
    if (gap > longestGapMs) longestGapMs = gap;
    expected += Math.max(1, Math.round(gap / READING_INTERVAL_MS));
  }
  const activePct = Math.min(100, (n / expected) * 100);

  return {
    ...stats,
    cv: mean > 0 ? (sd / mean) * 100 : 0,
    gmi: windowMs >= GMI_MIN_DAYS * DAY_MS ? gmiFromMean(mean) : null,
    activePct,
    longestGapMs,
    windowMs,
    dayAndNight: targets.night && {
      day: valueStats(readings.filter((r) => !targetFinder(targets)(r.time).isNight), targets),
      night: valueStats(readings.filter((r) => targetFinder(targets)(r.time).isNight), targets),
    },
  };
}

/** "25 min", "2h 10m", "3d 4h". */
export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? `${h}h ${m}m` : `${h}h`;
  }
  const hours = Math.round(minutes / 60);
  const d = Math.floor(hours / 24);
  const h = hours % 24;
  return h ? `${d}d ${h}h` : `${d}d`;
}

/**
 * CGM active: "100%" only when nothing is missing, otherwise rounded down to
 * one decimal, so a single missed reading never shows as 100%.
 */
export function formatActivePct(pct: number): string {
  return pct >= 100 ? "100%" : `${(Math.floor(pct * 10) / 10).toFixed(1)}%`;
}

/** A share as a whole percentage, with "<1%" for anything above zero that rounds away. */
export function formatShare(fraction: number): string {
  const pct = fraction * 100;
  if (pct === 0) return "0%";
  if (pct < 1) return "<1%";
  return `${Math.round(pct)}%`;
}

/**
 * How long a band's share of readings amounts to: per day for windows of a
 * day or more, otherwise within the window itself.
 */
export function bandTime(fraction: number, windowMs: number): { ms: number; perDay: boolean } {
  const perDay = windowMs >= DAY_MS;
  return { ms: fraction * (perDay ? DAY_MS : windowMs), perDay };
}

/** "24 hours", "3 days", "2.5 days". */
export function describeWindow(ms: number): string {
  const hours = ms / 3_600_000;
  if (hours < 48) return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} hours`;
  const days = hours / 24;
  return `${Number.isInteger(days) ? days : days.toFixed(1)} days`;
}

/** One of the summary's numbers as it's shown, with up to two notes. */
export interface SummaryStat {
  label: string;
  value?: string;
  unit?: string;
  notes: string[];
}

/** The summary's five numbers. Without one, they have no value yet. */
export function summaryStats(s: GlucoseSummary | null): SummaryStat[] {
  return [
    { label: "Average", value: s ? String(Math.round(s.mean)) : undefined, unit: "mg/dL", notes: [`goal <${GLUCOSE_GOALS.meanBelow}`] },
    { label: "GMI · est. A1C", value: s ? (s.gmi === null ? "N/A" : `${s.gmi.toFixed(1)}%`) : undefined, notes: [s?.gmi === null ? `needs ${GMI_MIN_DAYS}+ days` : `goal <${GLUCOSE_GOALS.gmiBelow}%`] },
    { label: "Std deviation", value: s ? String(Math.round(s.sd)) : undefined, unit: "mg/dL", notes: [] },
    { label: "CV · variability", value: s ? `${s.cv.toFixed(1)}%` : undefined, notes: [`goal ≤${GLUCOSE_GOALS.cvAtMost}%`] },
    {
      label: "CGM active", value: s ? formatActivePct(s.activePct) : undefined,
      notes: [`goal ≥${GLUCOSE_GOALS.activeAtLeast}%`, s && s.longestGapMs > 1.5 * READING_INTERVAL_MS ? `longest gap ${formatDuration(s.longestGapMs)}` : "no gaps"],
    },
  ];
}
