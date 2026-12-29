import { forwardRef, useId, useMemo } from "react";
import { Area, ComposedChart, Customized, Line, ResponsiveContainer, Tooltip } from "recharts";
import type { GlucoseTargets, TimezoneMode } from "../../../shared/const";
import { CLOCK_MARGIN, clockAxes, clockGrid, MEDIAN, nowLine, veryLowLine, ZONE_COLORS as FILL } from "@/components/clockParts";
import { SpotlightFrames, SpotlightKey } from "@/components/SpotlightFrames";
import { TargetBand } from "@/components/TargetBand";
import { useNow } from "@/hooks/useNow";
import { yAxisDomain, yAxisTicks, type ChartRange } from "@/lib/chartAxis";
import { averageDay, PROFILE_STEADY_DAYS, wallClock, type DayPoint } from "@/lib/dayProfile";
import { DOT } from "@/lib/export";
import { BAND_COLORS, getGlucoseColor } from "@/lib/glucose";
import { usableReadings, type GlucoseRecord } from "@/lib/glucoseStats";
import type { Spotlight } from "@/lib/patternWords";
import { targetsOverDay } from "@/lib/targets";
import { formatTimeOfDay } from "@/lib/timezone";
import { useFinishableChart, type ChartHandle } from "@/hooks/useFinishableChart";

/** Both bands, drawn once for each colour and clipped to where it applies: above, in or below the target. */
const SHADES = ([["nineInTen", 0.2], ["middleHalf", 0.45]] as const).flatMap(([band, opacity]) => (["high", "inRange", "low"] as const).map((zone) => ({ band, zone, opacity })));

const legend = ({ day, night }: GlucoseTargets) => [
  { label: "Middle half of readings", fill: FILL.inRange, opacity: 0.6 },
  { label: "9 in 10 readings", fill: FILL.inRange, opacity: 0.25 },
  { label: night ? "Above target" : `Above ${day.high}`, fill: FILL.high, opacity: 0.5 },
  { label: night ? "Below target" : `Below ${day.low}`, fill: FILL.low, opacity: 0.5 },
  { label: "Target range", fill: BAND_COLORS.inRange, opacity: 0.1 },
];

interface AverageDayChartProps {
  records: ReadonlyArray<GlucoseRecord>;
  timezone: TimezoneMode;
  targets: GlucoseTargets;
  /** Vertical range in mg/dL, the same as the timeline's; widened to fit the bands. */
  yRange: ChartRange;
  /** Length of the range in days, for the note about short ones. */
  days: number;
  /** A pattern to point at. */
  spotlight?: Spotlight | null;
}

/**
 * Every day in the range laid over one 24-hour clock: what glucose is usually
 * like at each time of day, and how much it varies.
 */
export const AverageDayChart = forwardRef<ChartHandle, AverageDayChartProps>(function AverageDayChart(
  { records, timezone, targets, yRange, days, spotlight },
  ref
) {
  const points = useMemo(() => averageDay(records, timezone), [records, timezone]);
  const yAxis = useMemo(() => {
    const [lo, hi] = yAxisDomain(yRange, points.flatMap((p) => p.nineInTen ?? []));
    return { domain: [lo, hi] as [number, number], ticks: yAxisTicks(lo, hi) };
  }, [points, yRange.min, yRange.max]);
  const spans = useMemo(() => targetsOverDay(targets, timezone, usableReadings(records)), [records, timezone, targets]);
  /** The current time of day, in minutes after midnight on the clock being shown. */
  const now = wallClock(useNow(30_000), timezone).minute;
  // Plain characters only, so url(#id) also resolves in the exported PNG.
  const bandId = "day" + useId().replace(/[^A-Za-z0-9_-]/g, "");
  const { box, animate, fit } = useFinishableChart(ref, points, { caption: ["Line: the median", "Darker band: the middle half of the readings", "Lighter band: 9 in 10 readings"].join(DOT) });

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
        <ResponsiveContainer {...fit}>
          <ComposedChart data={points} margin={CLOCK_MARGIN}>
            {clockGrid()}
            <Customized component={TargetBand} spans={spans} id={bandId} />
            <Customized component={SpotlightFrames} kind={spotlight?.kind} stretches={spotlight?.hours} />
            {veryLowLine()}
            {clockAxes(timezone, yAxis)}
            <Tooltip
              content={({ active, payload }) => {
                const p = payload?.[0]?.payload as DayPoint | undefined;
                if (!active || !p || p.median === null) return null;
                const median = Math.round(p.median);
                return (
                  <div className="bg-[oklch(0.19_0.016_264)] border border-border rounded-lg px-3 py-2 shadow-lg font-mono text-xs">
                    <div className="mb-1 text-muted-foreground">Around {formatTimeOfDay(p.minute, timezone)}</div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-lg font-bold" style={{ color: getGlucoseColor(median, spans.find((s) => p.minute < s.to) ?? spans[0]!) }}>{median}</span>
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
            {SHADES.map(({ band, zone, opacity }) => (
              <Area
                key={band + zone}
                type="monotone"
                dataKey={band}
                clipPath={`url(#${bandId}-${zone})`}
                stroke="none"
                fill={FILL[zone]}
                fillOpacity={opacity}
                dot={false}
                activeDot={false}
                isAnimationActive={animate}
                animationDuration={700}
              />
            ))}
            {nowLine(now, timezone)}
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
        {legend(targets).map(({ label, fill, opacity }) => (
          <div key={label} className="flex items-center gap-1.5">
            <div className="w-3 h-3 shrink-0 rounded-sm" style={{ background: fill, opacity }} />
            <span>{label}</span>
          </div>
        ))}
        {spotlight && spotlight.hours.length > 0 && <SpotlightKey spotlight={spotlight} />}
      </div>
      {/* Two lines on a phone even when one would do, so the loading placeholder always matches. */}
      <p className="mt-2 text-[10px] font-mono text-muted-foreground max-sm:min-h-7.5">
        Every day in the range on one 24-hour clock.
        {days < PROFILE_STEADY_DAYS && ` ${PROFILE_STEADY_DAYS} days or more gives a steadier picture.`}
      </p>
    </div>
  );
});
