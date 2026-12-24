import { glucoseBand, parseUtc, type GlucoseBand } from "./glucose";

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

export interface GlucoseSummary {
  /** Readings with a value. */
  count: number;
  /** mg/dL */
  mean: number;
  /** Population standard deviation, mg/dL. */
  sd: number;
  /** Coefficient of variation, %. */
  cv: number;
  /** Glucose Management Indicator (an estimated A1C), %; null when the window is under GMI_MIN_DAYS. */
  gmi: number | null;
  /** Share of readings in each band, 0–1. */
  bands: Record<GlucoseBand, number>;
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
}

/** GMI (%) from mean glucose in mg/dL (Bergenstal et al., 2018). */
export function gmiFromMean(mean: number): number {
  return 3.31 + 0.02392 * mean;
}

export function summarizeGlucose(
  records: ReadonlyArray<{ systemTime: string; value: number | null }>,
  window: { start: string; end: string }
): GlucoseSummary | null {
  const values: number[] = [];
  const times: number[] = [];
  for (const r of records) {
    const v = r.value;
    const t = parseUtc(r.systemTime);
    if (typeof v !== "number" || !Number.isFinite(v) || !Number.isFinite(t)) continue;
    values.push(v);
    times.push(t);
  }
  const n = values.length;
  if (n === 0) return null;

  let sum = 0;
  for (const v of values) sum += v;
  const mean = sum / n;
  let squares = 0;
  for (const v of values) squares += (v - mean) ** 2;
  const sd = Math.sqrt(squares / n);

  const counts: Record<GlucoseBand, number> = { veryLow: 0, low: 0, inRange: 0, high: 0, veryHigh: 0 };
  for (const v of values) counts[glucoseBand(v)]++;
  const bands = Object.fromEntries(
    Object.entries(counts).map(([band, c]) => [band, c / n])
  ) as Record<GlucoseBand, number>;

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
    count: n,
    mean,
    sd,
    cv: mean > 0 ? (sd / mean) * 100 : 0,
    gmi: windowMs >= GMI_MIN_DAYS * DAY_MS ? gmiFromMean(mean) : null,
    bands,
    activePct,
    longestGapMs,
    windowMs,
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
