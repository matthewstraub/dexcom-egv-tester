import type { GlucoseTargets, TargetRange } from "../../../shared/const";

/** Shared glucose display helpers, used by the chart, the summary and the live card. */

export const TREND_ARROWS: Record<string, string> = {
  doubleUp: "⬆⬆",
  singleUp: "⬆",
  fortyFiveUp: "↗",
  flat: "→",
  fortyFiveDown: "↘",
  singleDown: "⬇",
  doubleDown: "⬇⬇",
  none: "",
  notComputable: "?",
  rateOutOfRange: "!",
};

/** The outer limits, in mg/dL, which are fixed. The ones for low and high are the target's, which an admin can set. */
export const GLUCOSE_LIMITS = { veryLow: 54, veryHigh: 250 } as const;

export type GlucoseBand = "veryLow" | "low" | "inRange" | "high" | "veryHigh";

/**
 * The band a reading is in, given the target in force at the time. Everything
 * that classes a reading asks here, so its colour always matches the band it's
 * counted in.
 */
export function glucoseBand(value: number, target: TargetRange): GlucoseBand {
  if (value < GLUCOSE_LIMITS.veryLow) return "veryLow";
  if (value < target.low) return "low";
  if (value <= target.high) return "inRange";
  if (value <= GLUCOSE_LIMITS.veryHigh) return "high";
  return "veryHigh";
}

/** Every band with its name, lowest first. */
export const GLUCOSE_BANDS: ReadonlyArray<{ band: GlucoseBand; label: string }> = [
  { band: "veryLow", label: "Very low" },
  { band: "low", label: "Low" },
  { band: "inRange", label: "In range" },
  { band: "high", label: "High" },
  { band: "veryHigh", label: "Very high" },
];

/** A band's limits, such as "54–79", or null where they differ between day and night. */
export function bandRange(band: GlucoseBand, { day, night }: GlucoseTargets): string | null {
  if (band === "veryLow") return `<${GLUCOSE_LIMITS.veryLow}`;
  if (band === "veryHigh") return `>${GLUCOSE_LIMITS.veryHigh}`;
  if (night) return null;
  if (band === "low") return `${GLUCOSE_LIMITS.veryLow}–${day.low - 1}`;
  return band === "high" ? `${day.high + 1}–${GLUCOSE_LIMITS.veryHigh}` : `${day.low}–${day.high}`;
}

const RED = "oklch(0.65 0.25 25)";
const GREEN = "oklch(0.72 0.15 145)";
const AMBER = "oklch(0.75 0.15 60)";

/**
 * Each band's colour, as its readings are coloured. Very low gets a darker
 * red so it stands apart from low in the time-in-range bar.
 */
export const BAND_COLORS: Record<GlucoseBand, string> = {
  veryLow: "oklch(0.5 0.21 25)",
  low: RED,
  inRange: GREEN,
  high: AMBER,
  veryHigh: RED,
};

/** A reading's colour: green in the target, amber above it, and red below it (low and very low alike) or above 250. */
export function getGlucoseColor(value: number | null, target: TargetRange): string {
  if (value === null) return "oklch(0.58 0.02 264)";
  const band = glucoseBand(value, target);
  return band === "veryLow" ? RED : BAND_COLORS[band];
}

/**
 * Parse a timestamp as UTC. The official API's systemTime ends in "Z", but the
 * query window built from the date inputs does not ("2026-10-12T17:40:00"),
 * and JavaScript would read that as local time.
 */
export function parseUtc(value: string): number {
  return Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`);
}
