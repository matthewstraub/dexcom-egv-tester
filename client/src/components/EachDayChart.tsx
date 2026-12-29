import { createContext, forwardRef, memo, useCallback, useContext, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { ComposedChart, Customized, Line, ResponsiveContainer } from "recharts";
import type { GlucoseTargets, TimezoneMode } from "../../../shared/const";
import { CLOCK_MARGIN, clockAxes, clockGrid, MEDIAN, nowLine, veryLowLine, ZONE_COLORS } from "@/components/clockParts";
import { EmptyView } from "@/components/EmptyView";
import { SegmentedControl } from "@/components/SegmentedControl";
import { SpotlightFrames, SpotlightKey } from "@/components/SpotlightFrames";
import { TargetBand } from "@/components/TargetBand";
import { useNow } from "@/hooks/useNow";
import { useFinishableChart, type ChartHandle } from "@/hooks/useFinishableChart";
import { yAxisDomain, yAxisTicks, type ChartRange } from "@/lib/chartAxis";
import { averageDay, wallClock, type DayPoint } from "@/lib/dayProfile";
import { afterKey, afterPress, choices, closestDay, eachDay, everyDate, isIn, together, type ClockReading, type DayLine, type Group, type PickedDay } from "@/lib/eachDay";
import { DOT, NOT_IN_PNG } from "@/lib/export";
import { BAND_COLORS, getGlucoseColor, GLUCOSE_BANDS } from "@/lib/glucose";
import { formatShare, usableReadings, type GlucoseRecord } from "@/lib/glucoseStats";
import type { Spotlight } from "@/lib/patternWords";
import { targetFinder, targetsOverDay } from "@/lib/targets";
import { formatDayLabel, formatTimeOfDay } from "@/lib/timezone";
import { cn } from "@/lib/utils";

/** The card's own colour, which separates a line from what it crosses. Not a CSS variable: the PNG couldn't read one. */
const CARD = "oklch(0.19 0.016 264)";
/** How close to a line a mouse has to be to pick it out, in px, and a finger, which is less exact. */
const REACH_PX = { mouse: 14, finger: 28 };
/** The chart's height, and what's around its plot: the margins, the 60px that Recharts gives the numbers up the side, and the hours along the bottom. */
const [CHART_PX, AXIS_PX, HOURS_PX] = [320, 60, 30];
const PLOT_PX = CHART_PX - CLOCK_MARGIN.top - HOURS_PX;
/** The height of the box that names a reading, and how far it stays from it. */
const [TIP_PX, TIP_GAP_PX] = [62, 12];

const GROUPS: ReadonlyArray<{ value: Group; label: string; short?: string }> = [
  { value: "all", label: "All days", short: "All" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekends", label: "Weekends" },
];

const dayName = (day: number, width: "long" | "short", year?: "numeric") => new Date(day).toLocaleDateString([], { weekday: width, month: width, day: "numeric", year });

interface PickContext {
  /** The day that's picked out, and the reading. */
  picked: DayLine | null;
  reading: ClockReading | null;
  group: Group;
  /** A mouse over the chart, or gone from it. */
  onPoint: (pick: PickedDay | null) => void;
  onPress: (pick: PickedDay | null) => void;
}
/** Around the chart instead of in its props, so that picking a day only redraws the lines, not all of the chart. */
export const Picked = createContext<PickContext>({ picked: null, reading: null, group: "all", onPoint: () => {}, onPress: () => {} });

type Scale = (value: number) => number;
/** Some stretches of a line as an SVG path. One with a single point goes nowhere, which its round ends turn into a dot. */
export function outline(runs: ReadonlyArray<ReadonlyArray<{ minute: number; value: number }>>, x: Scale, y: Scale): string {
  return runs.map((run) => `M${run.map(({ minute, value }) => `${x(minute).toFixed(1)} ${y(value).toFixed(1)}`).join("L")}${run.length === 1 ? "h0" : ""}`).join("");
}
/** One outline in all three colours, each clipped to where it applies. */
function ZoneLine({ d, id, width, opacity }: { d: string; id: string; width: number; opacity: number }) {
  return (["high", "inRange", "low"] as const).map((zone) => (
    <path key={zone} d={d} clipPath={`url(#${id}-${zone})`} fill="none" stroke={ZONE_COLORS[zone]} strokeWidth={width} strokeOpacity={opacity} strokeLinejoin="round" strokeLinecap="round" />
  ));
}
const QuietLines = memo(function QuietLines({ outlines, id, opacity }: { outlines: string[]; id: string; opacity: number }) {
  return outlines.map((d, i) => <ZoneLine key={i} d={d} id={id} width={1.25} opacity={opacity} />);
});

interface DayLinesProps {
  days: DayLine[];
  /** The average day, for its median. */
  points: DayPoint[];
  /** The start of the ids of `TargetBand`'s clipping shapes. */
  id: string;
  // Recharts adds these to anything drawn inside a chart.
  xAxisMap?: Record<string, { scale: Scale }>;
  yAxisMap?: Record<string, { scale: Scale }>;
  offset?: { left: number; top: number; width: number; height: number };
}

/** The days' lines, quiet enough to see through, with the one that's picked over them. */
export function DayLines({ days, points, id, xAxisMap, yAxisMap, offset }: DayLinesProps) {
  const { picked, reading, group, onPoint, onPress } = useContext(Picked);
  const { left, top, width, height } = offset!;
  const x = Object.values(xAxisMap!)[0]!.scale;
  const y = Object.values(yAxisMap!)[0]!.scale;
  // The scales are made again each time, so it's what they give that says whether they changed.
  const place = [left, top, width, height, y(0), y(100)];
  const outlines = useMemo(() => new Map(days.map((d) => [d.day, outline(d.runs, x, y)])), [days, ...place]);
  const [mine, others] = useMemo(() => [true, false].map((want) => days.filter((d) => isIn(group, d) === want).map((d) => outlines.get(d.day)!)) as [string[], string[]], [outlines, group]);
  const median = useMemo(() => {
    const runs: Array<Array<{ minute: number; value: number }>> = [[]];
    for (const { minute, median: value } of points) value === null ? runs.push([]) : runs.at(-1)!.push({ minute, value });
    return outline(runs.filter((run) => run.length > 0), x, y);
  }, [points, ...place]);
  const line = picked && outlines.get(picked.day);

  const find = (e: MouseEvent<SVGRectElement>, reach: number): PickedDay | null => {
    const box = e.currentTarget.getBoundingClientRect();
    const closest = closestDay(days.filter((d) => isIn(group, d)), { x: left + e.clientX - box.left, y: top + e.clientY - box.top }, { x, y }, reach);
    return closest && { day: closest.day, time: closest.reading.time };
  };
  return (
    <g data-days="">
      <g style={{ opacity: picked ? 0.3 : 1, transition: "opacity 150ms" }}>
        <QuietLines outlines={others} id={id} opacity={0.1} />
        {/* The fewer there are, the stronger each can be. */}
        <QuietLines outlines={mine} id={id} opacity={Math.min(0.75, Math.max(0.35, 6 / mine.length))} />
      </g>
      <path data-median="" d={median} fill="none" stroke={MEDIAN} strokeWidth={picked ? 1.5 : 2} strokeDasharray={picked ? "5 4" : undefined} strokeOpacity={picked ? 0.7 : 1} strokeLinejoin="round" />
      {line && (
        <g data-picked="">
          <path d={line} fill="none" stroke={CARD} strokeWidth={6} strokeOpacity={0.8} strokeLinejoin="round" strokeLinecap="round" />
          <ZoneLine d={line} id={id} width={2.75} opacity={1} />
          {reading && <circle className={NOT_IN_PNG} cx={x(reading.minute)} cy={y(reading.value)} r={4.5} fill={MEDIAN} stroke={CARD} strokeWidth={2} />}
        </g>
      )}
      <rect
        x={left} y={top} width={width} height={height} fill="transparent" style={{ cursor: "crosshair" }}
        onPointerMove={(e) => e.pointerType === "mouse" && onPoint(find(e, REACH_PX.mouse))}
        onPointerLeave={(e) => e.pointerType === "mouse" && onPoint(null)}
        // A click, not a touch: a finger that scrolls the page over the chart shouldn't pick anything.
        onClick={(e) => onPress(find(e, matchMedia("(pointer: coarse)").matches ? REACH_PX.finger : REACH_PX.mouse))}
      />
    </g>
  );
}

/** A bar for each day, with its time low, in range and high from the bottom up, to pick one with: point, press, slide a finger along them, or use the arrow keys. */
export function DayBars({ days, group, picked, onPoint, onPress, onGoTo }: {
  days: DayLine[];
  group: Group;
  picked: number | null;
  onPoint: (day: number | null) => void;
  onPress: (day: number | null) => void;
  /** Pick a day whether or not it's the one already picked. */
  onGoTo: (day: number | null) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  /** Where a finger came down, and whether it's sliding along the days. One that goes up or down is scrolling the page, and picks nothing. */
  const finger = useRef<{ x: number; y: number; isSliding: boolean } | null>(null);
  const dates = useMemo(() => everyDate(days), [days]);
  const index = days.findIndex((d) => d.day === picked);
  /** The day under a pointer, or null where there are no readings. */
  const under = (e: PointerEvent) => {
    const at = Array.from(row.current!.children, (bar) => bar.getBoundingClientRect()).findIndex((bar) => e.clientX < bar.right);
    return dates.at(at)!.line?.day ?? null;
  };
  const step = (e: KeyboardEvent) => {
    const day = afterKey(e.key, days, group, picked);
    if (day === undefined) return;
    e.preventDefault();
    onGoTo(day);
  };
  return (
    <div
      role="slider" tabIndex={0} aria-label="Day" aria-valuemin={0} aria-valuemax={days.length} aria-valuenow={index + 1}
      aria-valuetext={index === -1 ? "All days" : `${dayName(days[index]!.day, "long")}, ${formatShare(days[index]!.stats.bands.inRange)} in range`}
      className="touch-pan-y select-none rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      onKeyDown={step}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse") e.button === 0 && onPress(under(e));
        else finger.current = { x: e.clientX, y: e.clientY, isSliding: false };
      }}
      onPointerMove={(e) => {
        if (e.pointerType === "mouse") return onPoint(under(e));
        const from = finger.current;
        if (!from) return;
        from.isSliding ||= Math.abs(e.clientX - from.x) > Math.max(6, Math.abs(e.clientY - from.y));
        if (from.isSliding && under(e) !== null) onGoTo(under(e));
      }}
      onPointerUp={(e) => {
        if (finger.current && !finger.current.isSliding) onPress(under(e));
        finger.current = null;
      }}
      onPointerCancel={() => { finger.current = null; }}
      onPointerLeave={(e) => e.pointerType === "mouse" && onPoint(null)}
    >
      <div ref={row} className="flex cursor-pointer gap-0.5">
        {dates.map(({ day, line }, i) => {
          const d = new Date(day);
          const isPicked = day === picked;
          const isSunday = d.getDay() === 0;
          return (
            <div key={day} className={cn("min-w-0 flex-1 pt-1 text-center font-mono text-[10px] leading-3", i > 0 && isSunday && "ml-1", line && !isIn(group, line) && "opacity-30")}>
              {line ? (
                <div className={cn("flex h-9 flex-col-reverse overflow-hidden rounded-[2px] transition-opacity", isPicked ? "ring-2 ring-foreground" : picked === null ? "opacity-75" : "opacity-40")}>
                  {GLUCOSE_BANDS.map(({ band }) => line.stats.bands[band] > 0 && <div key={band} style={{ height: `${line.stats.bands[band] * 100}%`, background: BAND_COLORS[band] }} />)}
                </div>
              ) : <div className="h-9 rounded-[2px] border border-dashed border-muted-foreground/40" />}
              <div className={cn("mt-1", isPicked ? "font-semibold text-foreground" : [0, 6].includes(d.getDay()) ? "text-foreground/80" : "text-muted-foreground")}>{d.toLocaleDateString([], { weekday: "narrow" })}</div>
              {/* A month on a phone only has room for the Sundays'. */}
              <div className={cn("whitespace-nowrap", isPicked ? "font-semibold text-foreground" : "text-muted-foreground", dates.length > 16 && !isPicked && !isSunday && "max-sm:invisible")}>{d.getDate()}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Step({ to, Icon, label, onPress }: { to: DayLine | undefined; Icon: LucideIcon; label: string; onPress: (day: number) => void }) {
  return (
    <button type="button" aria-label={label} disabled={!to} onClick={() => to && onPress(to.day)} className="rounded-md border border-border p-1.5 text-muted-foreground hover:text-foreground disabled:opacity-30">
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}

/** What the picked day was like, or the weekends against the weekdays, or how to pick a day. */
export function DayFacts({ days, group, picked, reading, usual, timezone, onGoTo }: {
  days: DayLine[];
  group: Group;
  picked: DayLine | null;
  reading: ClockReading | null;
  /** The median at the time of the reading. */
  usual: number | null;
  timezone: TimezoneMode;
  onGoTo: (day: number | null) => void;
}) {
  const text = "text-[13px] leading-5";
  if (!picked && group === "all") return <p className={cn("py-1.5 text-muted-foreground", text)}>Each line is one day. Pick a line, or slide along the days, to see one stand out.</p>;
  if (!picked) {
    const [mine, others] = [true, false].map((want) => together(days.filter((d) => isIn(group, d) === want))) as [ReturnType<typeof together>, ReturnType<typeof together>];
    const [name, other] = group === "weekends" ? ["Weekends", "weekdays"] : ["Weekdays", "weekends"];
    return (
      <p className={cn("py-1.5 text-secondary-foreground", text)}>
        <span className="font-semibold text-foreground">{name}:</span> in range {formatShare(mine.inRange)}, {Math.round(mine.mean)} on average, against {formatShare(others.inRange)} and {Math.round(others.mean)} on {other}.
      </p>
    );
  }
  const { stats, isWhole } = picked;
  const some = choices(days, group, picked.day);
  const at = some.indexOf(picked);
  const isToday = picked.day === new Date().setHours(0, 0, 0, 0);
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1", text)}>
      <div className="flex items-center gap-2">
        <Step to={some[at - 1]} Icon={ChevronLeft} label="The day before" onPress={onGoTo} />
        <span className="min-w-46 text-center font-semibold">{dayName(picked.day, "long")}</span>
        <Step to={some[at + 1]} Icon={ChevronRight} label="The day after" onPress={onGoTo} />
      </div>
      <span className="text-secondary-foreground">
        {isWhole ? "In range" : `${isToday ? "So far" : "Part of the day"}: in range`} {formatShare(stats.bands.inRange)}, {Math.round(stats.mean)} on average, from {stats.min} to {stats.max}.{" "}
        {/* On a phone, where a box on the chart would cover too much of it. */}
        {reading && <span className="sm:hidden">At {formatTimeOfDay(reading.minute, timezone)} it was {reading.value}{usual !== null && `, usually ${Math.round(usual)}`}. </span>}
        <button type="button" onClick={() => onGoTo(null)} className="rounded-sm text-primary underline-offset-2 hover:underline">Show all</button>
      </span>
    </div>
  );
}

/** The reading that's picked, and the usual one at that time. Over it, where it hides the least of the line, or under one near the top. */
export function Tip({ reading, usual, timezone, targets, yRange: [lo, hi] }: { reading: ClockReading; usual: number | null; timezone: TimezoneMode; targets: GlucoseTargets; yRange: [number, number] }) {
  const y = CLOCK_MARGIN.top + (PLOT_PX * (hi - reading.value)) / (hi - lo);
  const above = y - TIP_GAP_PX - TIP_PX;
  return (
    <div
      className="pointer-events-none absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-lg border border-border bg-[oklch(0.19_0.016_264)] px-3 py-2 font-mono text-xs shadow-lg max-sm:hidden"
      style={{ top: above >= 0 ? above : y + TIP_GAP_PX, left: `clamp(100px, ${AXIS_PX}px + (100% - ${AXIS_PX + CLOCK_MARGIN.right}px) * ${reading.minute / 1440}, 100% - 100px)` }}
    >
      <div className="text-muted-foreground">{formatDayLabel(reading.time, timezone)}, {formatTimeOfDay(reading.minute, timezone)}</div>
      <div className="flex items-baseline gap-2">
        <span className="text-lg font-bold" style={{ color: getGlucoseColor(reading.value, targetFinder(targets)(reading.time)) }}>{reading.value}</span>
        <span className="text-muted-foreground">mg/dL{usual !== null && `, usually ${Math.round(usual)}`}</span>
      </div>
    </div>
  );
}

/** What stands out in a picture of the chart, as the legend isn't in it. On white paper, what's light here is dark. */
export const standsOut = (picked: DayLine | null, group: Group, isPaper = false) =>
  [picked && `Thick: ${dayName(picked.day, "short", "numeric")}`, group !== "all" && `${isPaper ? "Darker" : "Bright"}: ${group}`, `${picked ? "Dashed" : isPaper ? "Black" : "White"}: median of all days`].filter(Boolean).join(DOT);

/** The same for the PNG's header, the menu that saves it, and paper. */
export const inWords = (picked: DayLine | null, group: Group) => ({
  note: standsOut(picked, group), extra: picked ? "with the day you picked" : undefined, caption: `One line for each day${DOT}${standsOut(picked, group, true)}`,
});

/** Room for everything under the chart, for its loading placeholder. */
export const BELOW_EACH_DAY = "min-h-63 sm:min-h-48 lg:min-h-36";

interface EachDayChartProps {
  records: ReadonlyArray<GlucoseRecord>;
  timezone: TimezoneMode;
  targets: GlucoseTargets;
  /** Vertical range in mg/dL, the same as the timeline's; widened to fit every reading. */
  yRange: ChartRange;
  /** A pattern to point at. */
  spotlight?: Spotlight | null;
}

/** Every day in the range as a line of its own over one 24-hour clock, and any one of them picked out. */
export const EachDayChart = forwardRef<ChartHandle, EachDayChartProps>(function EachDayChart({ records, timezone, targets, yRange, spotlight }, ref) {
  const days = useMemo(() => eachDay(records, timezone, targets), [records, timezone, targets]);
  const points = useMemo(() => averageDay(records, timezone), [records, timezone]);
  const [group, setGroup] = useState<Group>("all");
  /** What was pressed, and what the mouse is over, which goes first. */
  const [pressed, setPressed] = useState<PickedDay | null>(null);
  const [pointed, setPointed] = useState<PickedDay | null>(null);
  const onPress = useCallback((next: PickedDay | null) => setPressed((now) => afterPress(now, next)), []);
  // Looked up each time, as live readings, the targets or the clock being shown can change while a day stays picked.
  const pick = pointed ?? pressed;
  const picked = days.find((d) => d.day === pick?.day) ?? null;
  const reading = picked?.runs.flat().find((r) => r.time === pick?.time) ?? null;
  const usual = reading && points[Math.round(reading.minute / 15)]!.median;

  const [lo, hi] = yAxisDomain(yRange, days.flatMap(({ stats }) => [stats.min, stats.max]));
  const spans = useMemo(() => targetsOverDay(targets, timezone, usableReadings(records)), [records, timezone, targets]);
  const now = wallClock(useNow(30_000), timezone).minute;
  // Plain characters only, so url(#id) also resolves in the exported PNG.
  const id = "each" + useId().replace(/[^A-Za-z0-9_-]/g, "");
  const { box, fit } = useFinishableChart(ref, points, inWords(picked, group));

  const chart = useMemo(() => (
    <ResponsiveContainer {...fit}>
      <ComposedChart data={points} margin={CLOCK_MARGIN}>
        {clockGrid()}
        <Customized component={TargetBand} spans={spans} id={id} />
        <Customized component={SpotlightFrames} kind={spotlight?.kind} stretches={spotlight?.hours} />
        {veryLowLine()}
        {clockAxes(timezone, { domain: [lo, hi], ticks: yAxisTicks(lo, hi) })}
        {/* Nothing to see: Recharts makes no axes for a chart without a line of its own. */}
        <Line dataKey="median" stroke="none" dot={false} activeDot={false} isAnimationActive={false} />
        {nowLine(now, timezone)}
        <Customized component={DayLines} days={days} points={points} id={id} />
      </ComposedChart>
    </ResponsiveContainer>
  ), [points, days, spans, lo, hi, timezone, now, id, spotlight, fit.width]);
  const context = useMemo(() => ({ picked, reading, group, onPoint: setPointed, onPress }), [picked, reading, group, onPress]);

  if (!days.length) return <EmptyView>No EGV data to display</EmptyView>;
  const only = (day: number | null) => (day === null ? null : { day });
  const goTo = (day: number | null) => { setPointed(null); setPressed(only(day)); };
  return (
    <div>
      <div className="relative h-80 w-full" ref={box}>
        <Picked.Provider value={context}>{chart}</Picked.Provider>
        {reading && <Tip reading={reading} usual={usual} timezone={timezone} targets={targets} yRange={[lo, hi]} />}
      </div>
      <div className="mt-3 space-y-2">
        <DayBars days={days} group={group} picked={picked?.day ?? null} onPoint={(day) => setPointed(only(day))} onPress={(day) => { setPointed(null); onPress(only(day)); }} onGoTo={goTo} />
        {/* Room for the longest text at each width, so nothing under it moves while days are picked. */}
        <div className="flex min-h-23 items-start sm:min-h-14 lg:min-h-8 lg:items-center">
          <DayFacts days={days} group={group} picked={picked} reading={reading} usual={usual} timezone={timezone} onGoTo={goTo} />
        </div>
      </div>
      <div className="mt-2 flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2 font-mono text-xs text-muted-foreground">
        {new Set(days.map((d) => d.isWeekend)).size === 2 && <SegmentedControl label="Days" value={group} options={GROUPS} onChange={(next) => { setGroup(next); goTo(null); }} />}
        <div className="flex items-center gap-1.5"><div className={cn("w-4 shrink-0 border-t-2", picked && "border-dashed")} style={{ borderColor: MEDIAN }} /><span>Median of all days</span></div>
        {([["inRange", "In target"], ["high", targets.night ? "Above target" : `Above ${targets.day.high}`], ["low", targets.night ? "Below target" : `Below ${targets.day.low}`]] as const).map(([zone, label]) => (
          <div key={zone} className="flex items-center gap-1.5"><div className="h-0.5 w-4 shrink-0" style={{ background: ZONE_COLORS[zone] }} /><span>{label}</span></div>
        ))}
        {spotlight && spotlight.hours.length > 0 && <SpotlightKey spotlight={spotlight} />}
      </div>
    </div>
  );
});
