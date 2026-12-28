import { NOT_IN_PNG } from "@/lib/export";
import { BAND_COLORS } from "@/lib/glucose";
import type { Spotlight } from "@/lib/patternWords";

/** The same colours as the readings on the charts. */
export const PATTERN_COLORS: Record<Spotlight["kind"], string> = { low: BAND_COLORS.low, high: BAND_COLORS.high, best: BAND_COLORS.inRange };

/** Narrower than this, an outline is all there'd be, so it's left off and the colour is stronger. */
const MIN_OUTLINED_PX = 12;

interface SpotlightFramesProps {
  /** Both are left out when there's nothing to point at. */
  kind?: Spotlight["kind"];
  /** Instead of the kind's own. */
  color?: string;
  /** Stretches of what the chart runs along: minutes of a day, or times. */
  stretches?: Spotlight["hours"];
  // Recharts adds these to anything drawn inside a chart.
  xAxisMap?: Record<string, { scale: (value: number) => number }>;
  offset?: { left: number; top: number; width: number; height: number };
}

/**
 * Frames around what a pattern is about, behind a chart's lines.
 *
 * Keep this in the chart even with nothing to point at. Adding a part to a chart,
 * or taking one out, makes Recharts draw every line after it again from the start.
 */
export function SpotlightFrames({ kind, color: ownColor, stretches, xAxisMap, offset }: SpotlightFramesProps) {
  const color = ownColor ?? (kind && PATTERN_COLORS[kind]);
  if (!color || !stretches) return null;
  const { left, top, width, height } = offset!;
  const { scale } = Object.values(xAxisMap!)[0]!;
  const x = (value: number) => Math.min(Math.max(scale(value), left), left + width);
  return (
    <g className={NOT_IN_PNG} data-spotlight="">
      {stretches.map(({ from, to }) => {
        const px = x(to) - x(from);
        const isOutlined = px >= MIN_OUTLINED_PX;
        return <rect key={from} x={x(from)} y={top} width={px} height={height} fill={color} fillOpacity={isOutlined ? 0.12 : 0.3} stroke={isOutlined ? color : "none"} strokeOpacity={0.6} />;
      })}
    </g>
  );
}

/** What the frames are, for the chart's legend. */
export function SpotlightKey({ spotlight: { kind, label } }: { spotlight: Spotlight }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="h-3 w-3 shrink-0 border" style={{ borderColor: PATTERN_COLORS[kind], background: `color-mix(in oklab, ${PATTERN_COLORS[kind]} 15%, transparent)` }} />
      <span>{label}</span>
    </div>
  );
}
