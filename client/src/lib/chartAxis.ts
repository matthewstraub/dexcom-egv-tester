/**
 * Layout helpers for the EGV chart: its vertical range and tick labels, the
 * shading of excursions, and how its series animate in.
 */

export interface ChartRange {
  min: number;
  max: number;
}

/**
 * The configured range, widened to fit any reading outside it. A reading is
 * never clipped just because an admin chose a tight range.
 */
export function yAxisDomain(range: ChartRange, values: number[]): [number, number] {
  let lo = range.min;
  let hi = range.max;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return [lo, hi];
}

/** Round-number ticks inside [lo, hi]: every 25, 50 or 100 mg/dL depending on the span. */
export function yAxisTicks(lo: number, hi: number): number[] {
  const span = hi - lo;
  const step = span <= 150 ? 25 : span <= 400 ? 50 : 100;
  const ticks: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) ticks.push(t);
  return ticks;
}

/**
 * Where an excursion area's fill should switch on or off, as a fraction of the
 * area's height from its top (0) to its bottom (1).
 *
 * The area runs between the line and the threshold, so its box spans from the
 * higher of the top reading and the threshold down to the lower of the bottom
 * reading and the threshold. A gradient with a hard stop at this offset fills
 * exactly the part beyond the threshold, following the line's own curve.
 */
export function excursionGradientOffset(values: number[], threshold: number): number {
  let top = threshold;
  let bottom = threshold;
  for (const v of values) {
    if (v > top) top = v;
    if (v < bottom) bottom = v;
  }
  return top === bottom ? 0 : (top - threshold) / (top - bottom);
}

/**
 * Where a filled band should change colour at a limit, as a fraction of the
 * band's height from its top (0) to its bottom (1). Like the excursion fill,
 * but the band floats: it needn't touch the limit, so a limit above or below
 * the whole band lands on its edge.
 */
export function bandGradientOffset(top: number, bottom: number, limit: number): number {
  if (top === bottom) return top > limit ? 1 : 0;
  return Math.min(1, Math.max(0, (top - limit) / (top - bottom)));
}

/** How long the chart takes to draw in, end to end. */
export const DRAW_MS = 1500;

/** The excursion shading sweeps in once the line has drawn, over this long. */
export const SHADE_MS = 500;

export interface SeriesAnimation {
  begin: number;
  duration: number;
  easing: "ease" | "linear";
}

/**
 * Animate the solid official line and the dashed live tail as one stroke,
 * left to right. Recharts animates each series along its own path at the same
 * time, so left alone the short live tail at the right edge finishes drawing
 * while the official line is still crossing the chart. Instead the official
 * line takes its share of the time, and the live tail starts where it ends.
 * The excursion shading follows once the whole line is drawn.
 */
export function drawTimings(
  points: Array<{ time: number; value: number | null; liveValue: number | null }>
): { official: SeriesAnimation; live: SeriesAnimation; shading: SeriesAnimation } {
  const whole: SeriesAnimation = { begin: 0, duration: DRAW_MS, easing: "ease" };
  const shading: SeriesAnimation = { begin: DRAW_MS, duration: SHADE_MS, easing: "ease" };
  const official = points.filter((p) => p.value !== null);
  const live = points.filter((p) => p.liveValue !== null);
  if (official.length === 0 || live.length === 0) return { official: whole, live: whole, shading };

  const first = points[0]!.time;
  const span = points[points.length - 1]!.time - first;
  const share = span > 0 ? (official[official.length - 1]!.time - first) / span : 1;
  const officialMs = Math.min(DRAW_MS - 150, Math.max(300, Math.round(DRAW_MS * share)));
  return {
    official: { begin: 0, duration: officialMs, easing: "linear" },
    live: { begin: officialMs, duration: DRAW_MS - officialMs, easing: "linear" },
    shading,
  };
}
