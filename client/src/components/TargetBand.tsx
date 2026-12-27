import { Moon } from "lucide-react";
import { BAND_COLORS } from "@/lib/glucose";
import type { TargetSpan } from "@/lib/targets";

/** Room beyond the plot for the clipping shapes, so a line's thickness at the edge isn't cut. */
const SPARE_PX = 20;
const MOON_PX = 11;
/** Steps closer together than this blur into a fence, as in 30 days on a phone. Then both targets' limits go straight across. */
const MIN_STEP_PX = 8;

interface TargetBandProps {
  /** The targets along the chart's time axis, end to end. */
  spans: ReadonlyArray<TargetSpan>;
  /** Start of the clipping shapes' ids: `-high` covers everything above the target, `-low` below it and `-inRange` the target itself. */
  id: string;
  // Recharts adds these to anything drawn inside a chart.
  xAxisMap?: Record<string, { scale: (value: number) => number }>;
  yAxisMap?: Record<string, { scale: (value: number) => number }>;
  offset?: { left: number; top: number; width: number; height: number };
}

/**
 * The target range behind a chart's lines. Where the night has its own target
 * the night is shaded and the range steps to it. This also holds the shapes that
 * the chart's fills are clipped to, so they change colour exactly at the limits,
 * steps and all.
 */
export function TargetBand({ spans, id, xAxisMap, yAxisMap, offset }: TargetBandProps) {
  const { left, top, width, height } = offset!;
  const x = Object.values(xAxisMap!)[0]!.scale;
  const y = Object.values(yAxisMap!)[0]!.scale;
  const right = left + width;
  // From one edge of the plot to the other, even for a single reading, which has no width of its own.
  const ends = spans.map((s, i) => ({ ...s, left: i === 0 ? left : x(s.from), right: i === spans.length - 1 ? right : x(s.to) }));
  const points = (side: "low" | "high") => ends.flatMap((s) => [`${s.left} ${y(s[side])}`, `${s.right} ${y(s[side])}`]);
  const [low, high] = [points("low"), points("high")];
  const inRange = `M${high.join("L")}L${[...low].reverse().join("L")}Z`;
  const nights = ends.filter((s) => s.isNight).map((s) => ({ ...s, width: s.right - s.left }));
  const isCrowded = width / spans.length < MIN_STEP_PX;
  const across = (value: number) => `M${left} ${y(value)}H${right}`;
  const [day, night] = [spans.find((s) => !s.isNight), nights[0]];
  return (
    <g data-target="" clipPath={`url(#${id}-plot)`}>
      <defs>
        {/* A limit can be outside the chart's vertical range. The spare pixel keeps a line along its edge whole. */}
        <clipPath id={`${id}-plot`}><rect x={left} y={top - 1} width={width} height={height + 2} /></clipPath>
        <clipPath id={`${id}-high`}><path d={`M${left} ${top - SPARE_PX}L${high.join("L")}L${right} ${top - SPARE_PX}Z`} /></clipPath>
        <clipPath id={`${id}-inRange`}><path d={inRange} /></clipPath>
        <clipPath id={`${id}-low`}><path d={`M${left} ${top + height + SPARE_PX}L${low.join("L")}L${right} ${top + height + SPARE_PX}Z`} /></clipPath>
      </defs>
      {isCrowded && day && night ? (
        <>
          <path d={`M${left} ${y(day.high)}H${right}V${y(day.low)}H${left}Z`} fill={BAND_COLORS.inRange} fillOpacity={0.06} />
          {[day.low, day.high].map((value) => <path key={value} d={across(value)} stroke={BAND_COLORS.high} strokeDasharray="4 4" strokeOpacity={0.5} />)}
          {[night.low, night.high].map((value) => <path key={value} d={across(value)} stroke={BAND_COLORS.high} strokeDasharray="1 4" strokeOpacity={0.7} />)}
        </>
      ) : (
        <>
          {nights.map((n) => (
            <g key={n.from}>
              <rect x={n.left} y={top} width={n.width} height={height} fill="oklch(0.62 0.09 275)" fillOpacity={0.09} />
              {n.width >= 2 * MOON_PX && <Moon x={n.left + 4} y={top + 4} width={MOON_PX} height={MOON_PX} color="oklch(0.62 0.05 275)" />}
            </g>
          ))}
          <path d={inRange} fill={BAND_COLORS.inRange} fillOpacity={0.06} />
          {[low, high].map((side, i) => <path key={i} d={`M${side.join("L")}`} fill="none" stroke={BAND_COLORS.high} strokeDasharray="4 4" strokeOpacity={0.5} />)}
        </>
      )}
    </g>
  );
}
