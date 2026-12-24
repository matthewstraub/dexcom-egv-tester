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

/**
 * The limits, in mg/dL, everywhere a reading is classed: its colour, the
 * chart's lines and shading, and the time-in-range bands. One set, so a
 * reading's colour always matches the band it's counted in.
 */
export const GLUCOSE_LIMITS = { veryLow: 54, low: 80, high: 180, veryHigh: 250 } as const;

export type GlucoseBand = "veryLow" | "low" | "inRange" | "high" | "veryHigh";

/** Below 54, 54–79, 80–180, 181–250, above 250. */
export function glucoseBand(value: number): GlucoseBand {
  if (value < GLUCOSE_LIMITS.veryLow) return "veryLow";
  if (value < GLUCOSE_LIMITS.low) return "low";
  if (value <= GLUCOSE_LIMITS.high) return "inRange";
  if (value <= GLUCOSE_LIMITS.veryHigh) return "high";
  return "veryHigh";
}

/** Every band with its name and limits, lowest first. */
export const GLUCOSE_BANDS: ReadonlyArray<{ band: GlucoseBand; label: string; range: string }> = [
  { band: "veryLow", label: "Very low", range: `<${GLUCOSE_LIMITS.veryLow}` },
  { band: "low", label: "Low", range: `${GLUCOSE_LIMITS.veryLow}–${GLUCOSE_LIMITS.low - 1}` },
  { band: "inRange", label: "In range", range: `${GLUCOSE_LIMITS.low}–${GLUCOSE_LIMITS.high}` },
  { band: "high", label: "High", range: `${GLUCOSE_LIMITS.high + 1}–${GLUCOSE_LIMITS.veryHigh}` },
  { band: "veryHigh", label: "Very high", range: `>${GLUCOSE_LIMITS.veryHigh}` },
];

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

/**
 * Colour bands for a reading: red below 80 mg/dL (low and urgent low alike, as
 * on the average), green 80–180, amber 181–250, red above 250.
 */
export function getGlucoseColor(value: number | null): string {
  if (value === null) return "oklch(0.58 0.02 264)";
  if (value < GLUCOSE_LIMITS.low) return RED; // low or urgent low
  if (value <= GLUCOSE_LIMITS.high) return GREEN; // in range
  if (value <= GLUCOSE_LIMITS.veryHigh) return AMBER; // high
  return RED; // very high
}

/**
 * Parse a timestamp as UTC. The official API's systemTime ends in "Z", but the
 * query window built from the date inputs does not ("2026-10-12T17:40:00"),
 * and JavaScript would read that as local time.
 */
export function parseUtc(value: string): number {
  return Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`);
}
