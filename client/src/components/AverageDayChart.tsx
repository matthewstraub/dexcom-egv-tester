import { forwardRef, useId, useMemo } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { TimezoneMode } from "../../../shared/const";
import { useNow } from "@/hooks/useNow";
import { bandGradientOffset, yAxisDomain, yAxisTicks, type ChartRange } from "@/lib/chartAxis";
import { averageDay, PROFILE_STEADY_DAYS, wallClock, type DayPoint } from "@/lib/dayProfile";
import { NOT_IN_PNG } from "@/lib/export";
import { BAND_COLORS, GLUCOSE_LIMITS as L, getGlucoseColor } from "@/lib/glucose";
import type { GlucoseRecord } from "@/lib/glucoseStats";
import { formatHour, formatTimeOfDay } from "@/lib/timezone";
import { useFinishableChart, type ChartHandle } from "@/hooks/useFinishableChart";

/** The timeline's teal while in range, and the colours of high and low readings beyond the limits. */
const FILL = { high: BAND_COLORS.high, inRange: "oklch(0.72 0.15 180)", low: BAND_COLORS.low } as const;
/** Near-white, so the median stands out from every shade it crosses. */
const MEDIAN = "oklch(0.88 0.01 264)";
const NOW = "oklch(0.75 0.02 264)";

const EVERY_THREE_HOURS = Array.from({ length: 9 }, (_, i) => i * 180);

/** A band's fill, changing colour sharply at the high and low limits. */
function LimitGradient({ id, ranges, opacity }: { id: string; ranges: Array<[number, number] | null>; opacity: number }) {
  let top = -Infinity;
  let bottom = Infinity;
  for (const range of ranges) {
    if (!range) continue;
    if (range[1] > top) top = range[1];
    if (range[0] < bottom) bottom = range[0];
  }
  const high = bandGradientOffset(top, bottom, L.high);
  const low = bandGradientOffset(top, bottom, L.low);
  return (
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset={0} stopColor={FILL.high} stopOpacity={opacity} />
      <stop offset={high} stopColor={FILL.high} stopOpacity={opacity} />
      <stop offset={high} stopColor={FILL.inRange} stopOpacity={opacity} />
      <stop offset={low} stopColor={FILL.inRange} stopOpacity={opacity} />
      <stop offset={low} stopColor={FILL.low} stopOpacity={opacity} />
      <stop offset={1} stopColor={FILL.low} stopOpacity={opacity} />
    </linearGradient>
  );
}

const LEGEND = [
  { label: "Middle half of readings", fill: FILL.inRange, opacity: 0.6 },
  { label: "9 in 10 readings", fill: FILL.inRange, opacity: 0.25 },
  { label: `Above ${L.high}`, fill: FILL.high, opacity: 0.5 },
  { label: `Below ${L.low}`, fill: FILL.low, opacity: 0.5 },
  { label: "Target range", fill: BAND_COLORS.inRange, opacity: 0.1 },
];

interface AverageDayChartProps {
  records: ReadonlyArray<GlucoseRecord>;
  timezone: TimezoneMode;
  /** Vertical range in mg/dL, the same as the timeline's; widened to fit the bands. */
  yRange: ChartRange;
  /** Length of the range in days, for the note about short ones. */
  days: number;
}

/**
 * Every day in the range laid over one 24-hour clock: what glucose is usually
 * like at each time of day, and how much it varies.
 */
export const AverageDayChart = forwardRef<ChartHandle, AverageDayChartProps>(function AverageDayChart(
  { records, timezone, yRange, days },
  ref
) {
  const points = useMemo(() => averageDay(records, timezone), [records, timezone]);
  const yAxis = useMemo(() => {
    const [lo, hi] = yAxisDomain(yRange, points.flatMap((p) => p.nineInTen ?? []));
    return { domain: [lo, hi] as [number, number], ticks: yAxisTicks(lo, hi) };
  }, [points, yRange.min, yRange.max]);
  /** The current time of day, in minutes after midnight on the clock being shown. */
  const now = wallClock(useNow(30_000), timezone).minute;
  // Plain characters only, so url(#id) also resolves in the exported PNG.
  const gradientId = "day" + useId().replace(/[^A-Za-z0-9_-]/g, "");
  const { box, animate } = useFinishableChart(ref, points);

  if (points.every((p) => p.count === 0)) {
    return (
      <div className="flex items-center justify-center h-64 text-muted-foreground font-mono text-sm">
        No EGV data to display
      </div>
    );
  }

  return (
    <div>
      <div className="w-full h-80" ref={box}>
        <ResponsiveContainer width="100%" height="100%">
          {/* The top margin holds the "Now" label. The right one fits half of the closing "12 AM"; without it, Recharts drops most of the labels. */}
          <ComposedChart data={points} margin={{ top: 20, right: 22, left: 0, bottom: 0 }}>
            <defs>
              <LimitGradient id={`${gradientId}-outer`} ranges={points.map((p) => p.nineInTen)} opacity={0.2} />
              <LimitGradient id={`${gradientId}-inner`} ranges={points.map((p) => p.middleHalf)} opacity={0.45} />
            </defs>
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="oklch(0.25 0.02 264)"
              strokeOpacity={0.5}
              // Left to itself, Recharts spaces these by the labels' width in another font, so they can miss the hours shown.
              verticalCoordinatesGenerator={({ offset }) => EVERY_THREE_HOURS.map((minute) => offset.left! + (offset.width! * minute) / 1440)}
            />
            <ReferenceArea y1={L.low} y2={L.high} fill={BAND_COLORS.inRange} fillOpacity={0.06} />
            <ReferenceLine y={L.low} stroke={BAND_COLORS.high} strokeDasharray="4 4" strokeOpacity={0.5} />
            <ReferenceLine y={L.high} stroke={BAND_COLORS.high} strokeDasharray="4 4" strokeOpacity={0.5} />
            <ReferenceLine y={L.veryLow} stroke={BAND_COLORS.low} strokeDasharray="4 4" strokeOpacity={0.4} />
            <XAxis
              dataKey="minute"
              type="number"
              domain={[0, 1440]}
              ticks={EVERY_THREE_HOURS}
              interval="equidistantPreserveStart"
              tickFormatter={(minute) => formatHour(minute / 60, timezone)}
              stroke="oklch(0.45 0.02 264)"
              tick={{ fontSize: 11, fontFamily: "Fira Code" }}
              height={30}
            />
            <YAxis
              domain={yAxis.domain}
              ticks={yAxis.ticks}
              stroke="oklch(0.45 0.02 264)"
              tick={{ fontSize: 11, fontFamily: "Fira Code" }}
            />
            <Tooltip
              content={({ active, payload }) => {
                const p = payload?.[0]?.payload as DayPoint | undefined;
                if (!active || !p || p.median === null) return null;
                const median = Math.round(p.median);
                return (
                  <div className="bg-[oklch(0.19_0.016_264)] border border-border rounded-lg px-3 py-2 shadow-lg font-mono text-xs">
                    <div className="mb-1 text-muted-foreground">Around {formatTimeOfDay(p.minute, timezone)}</div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-lg font-bold" style={{ color: getGlucoseColor(median) }}>{median}</span>
                      <span className="text-muted-foreground">mg/dL median</span>
                    </div>
                    {([["Middle half", p.middleHalf!], ["9 in 10", p.nineInTen!]] as const).map(([label, [lo, hi]]) => (
                      <div key={label} className="mt-0.5 flex justify-between gap-4">
                        <span className="text-muted-foreground">{label}</span>
                        <span className="tabular-nums">{Math.round(lo)}–{Math.round(hi)}</span>
                      </div>
                    ))}
                    <div className="mt-0.5 flex justify-between gap-4 text-muted-foreground">
                      <span>Readings</span>
                      <span className="tabular-nums">{p.count.toLocaleString()}</span>
                    </div>
                  </div>
                );
              }}
            />
            {/* Keep these directly inside the chart: Recharts 2 doesn't see into a fragment under React 19, and draws nothing. */}
            <Area
              type="monotone"
              dataKey="nineInTen"
              stroke="none"
              fill={`url(#${gradientId}-outer)`}
              fillOpacity={1}
              dot={false}
              activeDot={false}
              isAnimationActive={animate}
              animationDuration={700}
            />
            <Area
              type="monotone"
              dataKey="middleHalf"
              stroke="none"
              fill={`url(#${gradientId}-inner)`}
              fillOpacity={1}
              dot={false}
              activeDot={false}
              isAnimationActive={animate}
              animationDuration={700}
            />
            <ReferenceLine
              x={now}
              stroke={NOW}
              strokeDasharray="4 4"
              className={NOT_IN_PNG}
              label={({ viewBox }) => (
                // Centred over the line, except where a phone has no room for that beside the axis numbers or the right edge.
                <text
                  x={viewBox.x}
                  y={viewBox.y - 6}
                  textAnchor={now < 360 ? "start" : now > 1260 ? "end" : "middle"}
                  fill={NOW}
                  fontSize={11}
                  fontFamily="Fira Code"
                >
                  Now {formatTimeOfDay(now, timezone)}
                </text>
              )}
            />
            <Line
              type="monotone"
              dataKey="median"
              stroke={MEDIAN}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, fill: MEDIAN, stroke: "oklch(0.16 0.014 264)", strokeWidth: 2 }}
              isAnimationActive={animate}
              animationDuration={700}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-4 text-xs font-mono text-muted-foreground">
        <div className="flex items-center gap-1.5"><div className="w-4 h-0.5 shrink-0" style={{ background: MEDIAN }} /><span>Median</span></div>
        {LEGEND.map(({ label, fill, opacity }) => (
          <div key={label} className="flex items-center gap-1.5">
            <div className="w-3 h-3 shrink-0 rounded-sm" style={{ background: fill, opacity }} />
            <span>{label}</span>
          </div>
        ))}
      </div>
      {/* Two lines on a phone even when one would do, so the loading placeholder always matches. */}
      <p className="mt-2 text-[10px] font-mono text-muted-foreground max-sm:min-h-7.5">
        Every day in the range on one 24-hour clock.
        {days < PROFILE_STEADY_DAYS && ` ${PROFILE_STEADY_DAYS} days or more gives a steadier picture.`}
      </p>
    </div>
  );
});
