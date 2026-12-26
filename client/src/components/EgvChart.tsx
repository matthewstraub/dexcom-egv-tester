import { useCallback, useId, useMemo, useRef, forwardRef } from "react";
import {
  ComposedChart,
  Customized,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  ReferenceArea,
} from "recharts";
import { CHART_RANGE_DEFAULT, type TimezoneMode } from "../../../shared/const";
import { formatTime, formatDateTime, formatDateTimeShort } from "@/lib/timezone";
import { GLUCOSE_LIMITS, getGlucoseColor, TREND_ARROWS } from "@/lib/glucose";
import { drawTimings, excursionGradientOffset, yAxisDomain, yAxisTicks, type ChartRange } from "@/lib/chartAxis";
import { useFinishableChart, type ChartHandle } from "@/hooks/useFinishableChart";
import { ActivityLane, LANE_PX, LaneTip, MarkLines, type LanePick, type LaneTipHandle } from "@/components/ActivityLane";
import type { Activity } from "@/lib/activity";

/** Excursion shading, in the colours of high and low readings. */
const HIGH_SHADE = { color: "oklch(0.75 0.15 60)", opacity: 0.35 };
const LOW_SHADE = { color: "oklch(0.65 0.25 25)", opacity: 0.45 };

interface EgvRecord {
  recordId: string;
  systemTime: string;
  displayTime: string;
  value: number | null;
  status: string | null;
  trend: string | null;
  trendRate: number | null;
  unit: string;
  rateUnit: string;
  displayDevice: string;
  transmitterGeneration: string;
  source?: "official" | "share";
}

interface EgvChartProps {
  records: EgvRecord[];
  timezone: TimezoneMode;
  /** Vertical range in mg/dL; widened automatically to fit any reading outside it. */
  yRange?: ChartRange;
  /** Alerts and logged events for the lane under the plot, oldest first. Without them there's no lane. */
  activity?: Activity;
}

export const EgvChart = forwardRef<ChartHandle, EgvChartProps>(function EgvChart({ records, timezone, yRange = CHART_RANGE_DEFAULT, activity }, ref) {
  // Official and live readings are drawn as separate series: `value` (solid)
  // and `liveValue` (dashed). The last official point carries both, so the
  // dashed line picks up exactly where the solid one ends.
  const chartData = useMemo(() => {
    const points = records
      .filter(r => r.value !== null)
      .map(r => {
        const live = r.source === "share";
        return {
          time: new Date(r.systemTime).getTime(),
          glucose: r.value,
          value: live ? null : r.value,
          liveValue: live ? r.value : (null as number | null),
          source: live ? ("share" as const) : ("official" as const),
          trend: r.trend,
          trendRate: r.trendRate,
          systemTime: r.systemTime,
          displayTime: r.displayTime,
        };
      })
      .sort((a, b) => a.time - b.time);
    const firstLive = points.findIndex(p => p.source === "share");
    if (firstLive > 0 && points[firstLive - 1]!.source === "official") {
      points[firstLive - 1]!.liveValue = points[firstLive - 1]!.value;
    }
    return points;
  }, [records]);

  // Determine if the data spans multiple days
  const isMultiDay = useMemo(() => {
    if (chartData.length < 2) return false;
    const firstTime = chartData[0].time;
    const lastTime = chartData[chartData.length - 1].time;
    const diffMs = lastTime - firstTime;
    return diffMs > 24 * 60 * 60 * 1000; // more than 24 hours
  }, [chartData]);

  const yAxis = useMemo(() => {
    const values = chartData.map(p => p.glucose).filter((v): v is number => typeof v === "number");
    const [lo, hi] = yAxisDomain(yRange, values);
    return { domain: [lo, hi] as [number, number], ticks: yAxisTicks(lo, hi) };
  }, [chartData, yRange.min, yRange.max]);

  const draw = useMemo(() => drawTimings(chartData), [chartData]);

  // Excursions are shaded by two areas between the line and each threshold.
  // Each is filled by a gradient with a hard stop at its threshold, so only the
  // part beyond it shows, following the line's own curve.
  const shade = useMemo(() => {
    const values = chartData.map(p => p.glucose).filter((v): v is number => typeof v === "number");
    return {
      high: excursionGradientOffset(values, GLUCOSE_LIMITS.high),
      low: excursionGradientOffset(values, GLUCOSE_LIMITS.low),
    };
  }, [chartData]);
  // Plain characters only, so url(#id) also resolves in the exported PNG.
  const gradientId = "egv" + useId().replace(/[^A-Za-z0-9_-]/g, "");
  // The shading sweeps in once, after the line has drawn. Later updates (a
  // new live reading) follow the line at once rather than replaying that
  // delay. A ref, not state: flipping it mustn't re-render 8,000 points.
  const shadingDrawn = useRef(false);
  const { box, animate } = useFinishableChart(ref, chartData);

  const lanePx = activity ? LANE_PX : 0;
  const tip = useRef<LaneTipHandle>(null);
  const showTip = useCallback((pick: LanePick | null) => tip.current?.show(pick), []);
  /** Alerts come with the official readings, so they reach as far as those do. */
  const officialEnd = useMemo(() => chartData.findLast(p => p.source === "official")?.time ?? 0, [chartData]);

  if (chartData.length === 0) {
    return (
      <div className="flex items-center justify-center h-64 text-muted-foreground font-mono text-sm">
        No EGV data to display
      </div>
    );
  }

  return (
    <div className="relative w-full" style={{ height: 320 + lanePx }} ref={box}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={`${gradientId}-high`} x1="0" y1="0" x2="0" y2="1">
              <stop offset={0} stopColor={HIGH_SHADE.color} stopOpacity={HIGH_SHADE.opacity} />
              <stop offset={shade.high} stopColor={HIGH_SHADE.color} stopOpacity={HIGH_SHADE.opacity} />
              <stop offset={shade.high} stopColor={HIGH_SHADE.color} stopOpacity={0} />
            </linearGradient>
            <linearGradient id={`${gradientId}-low`} x1="0" y1="0" x2="0" y2="1">
              <stop offset={shade.low} stopColor={LOW_SHADE.color} stopOpacity={0} />
              <stop offset={shade.low} stopColor={LOW_SHADE.color} stopOpacity={LOW_SHADE.opacity} />
              <stop offset={1} stopColor={LOW_SHADE.color} stopOpacity={LOW_SHADE.opacity} />
            </linearGradient>
          </defs>
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="oklch(0.25 0.02 264)"
            strokeOpacity={0.5}
          />
          {/* Target range background */}
          <ReferenceArea
            y1={GLUCOSE_LIMITS.low}
            y2={GLUCOSE_LIMITS.high}
            fill="oklch(0.72 0.15 145)"
            fillOpacity={0.06}
          />
          {/* Low threshold */}
          <ReferenceLine
            y={GLUCOSE_LIMITS.low}
            stroke="oklch(0.75 0.15 60)"
            strokeDasharray="4 4"
            strokeOpacity={0.5}
          />
          {/* High threshold */}
          <ReferenceLine
            y={GLUCOSE_LIMITS.high}
            stroke="oklch(0.75 0.15 60)"
            strokeDasharray="4 4"
            strokeOpacity={0.5}
          />
          {/* Urgent low */}
          <ReferenceLine
            y={GLUCOSE_LIMITS.veryLow}
            stroke="oklch(0.65 0.25 25)"
            strokeDasharray="4 4"
            strokeOpacity={0.4}
          />
          <XAxis
            dataKey="time"
            type="number"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(val) => isMultiDay ? formatDateTimeShort(val, timezone) : formatTime(val, timezone)}
            stroke="oklch(0.45 0.02 264)"
            tick={{ fontSize: isMultiDay ? 10 : 11, fontFamily: "Fira Code" }}
            angle={isMultiDay ? -25 : 0}
            textAnchor={isMultiDay ? "end" : "middle"}
            // The lane sits between the plot and its time labels.
            height={(isMultiDay ? 50 : 30) + lanePx}
            tickSize={6 + lanePx}
            {...(activity && { tickLine: { stroke: "oklch(0.3 0.02 264)" } })}
          />
          <YAxis
            domain={yAxis.domain}
            ticks={yAxis.ticks}
            stroke="oklch(0.45 0.02 264)"
            tick={{ fontSize: 11, fontFamily: "Fira Code" }}
            tickFormatter={(val) => `${val}`}
          />
          <Tooltip
            content={({ active, payload, viewBox }) => {
              if (!active || !payload?.length) return null;
              const d = payload[0].payload;
              // Whatever happened around this reading, or on a long range, within a pixel or so of it.
              const span = chartData[chartData.length - 1].time - chartData[0].time;
              const reach = Math.max(7.5 * 60_000, (1.5 * span) / (viewBox?.width || 1));
              const near = activity?.marks.filter(m => Math.abs(m.time - d.time) <= reach) ?? [];
              const trendArrow = TREND_ARROWS[d.trend] || "";
              return (
                <div className="bg-[oklch(0.19_0.016_264)] border border-border rounded-lg px-3 py-2 shadow-lg">
                  <div className="font-mono text-xs text-muted-foreground mb-1">
                    {formatDateTime(d.systemTime, timezone)}
                    {d.source === "share" && <span className="ml-2 text-primary">Live · Dexcom Share</span>}
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span
                      className="font-mono text-lg font-bold"
                      style={{ color: getGlucoseColor(d.glucose) }}
                    >
                      {d.glucose}
                    </span>
                    <span className="text-xs text-muted-foreground">mg/dL</span>
                    {trendArrow && (
                      <span className="text-sm">{trendArrow}</span>
                    )}
                  </div>
                  {d.trendRate !== null && (
                    <div className="font-mono text-xs text-muted-foreground mt-0.5">
                      Rate: {d.trendRate.toFixed(1)} mg/dL/min
                    </div>
                  )}
                  {near.length > 0 && (
                    <div className="mt-2 border-t border-border pt-2">
                      <MarkLines marks={near} timezone={timezone} />
                    </div>
                  )}
                </div>
              );
            }}
          />
          {(["high", "low"] as const).map(side => (
            <Area
              key={side}
              type="monotone"
              dataKey="glucose"
              baseValue={side === "high" ? GLUCOSE_LIMITS.high : GLUCOSE_LIMITS.low}
              stroke="none"
              fill={`url(#${gradientId}-${side})`}
              fillOpacity={1}
              dot={false}
              activeDot={false}
              tooltipType="none"
              legendType="none"
              isAnimationActive={animate}
              animationBegin={shadingDrawn.current ? 0 : draw.shading.begin}
              animationDuration={draw.shading.duration}
              animationEasing={draw.shading.easing}
              onAnimationEnd={() => { shadingDrawn.current = true; }}
            />
          ))}
          <Line
            type="monotone"
            dataKey="value"
            stroke="oklch(0.72 0.15 180)"
            strokeWidth={2}
            dot={false}
            isAnimationActive={animate}
            animationBegin={draw.official.begin}
            animationDuration={draw.official.duration}
            animationEasing={draw.official.easing}
            activeDot={{
              r: 4,
              fill: "oklch(0.72 0.15 180)",
              stroke: "oklch(0.16 0.014 264)",
              strokeWidth: 2,
            }}
          />
          <Line
            type="monotone"
            dataKey="liveValue"
            name="Live (Dexcom Share)"
            stroke="oklch(0.72 0.15 180)"
            strokeWidth={2}
            strokeDasharray="5 4"
            dot={false}
            isAnimationActive={animate}
            animationBegin={draw.live.begin}
            animationDuration={draw.live.duration}
            animationEasing={draw.live.easing}
            activeDot={{
              r: 4,
              fill: "oklch(0.72 0.15 180)",
              stroke: "oklch(0.16 0.014 264)",
              strokeWidth: 2,
            }}
          />
          {activity && <Customized component={ActivityLane} activity={activity} coveredTo={officialEnd} onPick={showTip} />}
        </ComposedChart>
      </ResponsiveContainer>
      {activity && <LaneTip ref={tip} timezone={timezone} glucoseAt={activity.glucoseAt} bottom={lanePx + (isMultiDay ? 50 : 30) + 6} />}
    </div>
  );
});
