import { forwardRef, useEffect, useId, useMemo, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Area, CartesianGrid, ComposedChart, Customized, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { GlucoseTargets, TimezoneMode } from "../../../shared/const";
import { BandBar } from "@/components/GlucoseSummaryCard";
import { PATTERN_COLORS, SpotlightFrames } from "@/components/SpotlightFrames";
import { TargetBand } from "@/components/TargetBand";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { yAxisDomain, yAxisTicks, type ChartRange } from "@/lib/chartAxis";
import type { Change, Comparison } from "@/lib/compare";
import { clockAhead, describeComparison, periodNames, timeADay, type Frame } from "@/lib/compareWords";
import { averageDay } from "@/lib/dayProfile";
import { BAND_COLORS, GLUCOSE_LIMITS as L, getGlucoseColor, parseUtc } from "@/lib/glucose";
import { formatActivePct, formatShare, GMI_MIN_DAYS, usableReadings, type GlucoseRecord, type GlucoseSummary } from "@/lib/glucoseStats";
import { targetsOverDay } from "@/lib/targets";
import { formatHour, formatTimeOfDay } from "@/lib/timezone";
import { cn } from "@/lib/utils";
import { useFinishableChart, type ChartHandle } from "@/hooks/useFinishableChart";

/** Near-white for the range on the page, like the average day's line, and a quieter dashed one for the period before it. */
const NOW = "oklch(0.88 0.01 264)";
const BEFORE = "oklch(0.66 0.03 264)";
/** Between the lines: which way it went. */
const GAPS = [
  { way: "lower", label: "Lower than before", color: "oklch(0.72 0.15 180)" },
  { way: "higher", label: "Higher than before", color: BAND_COLORS.high },
] as const;
/** Highs and lows as in the patterns card. */
const FRAME_COLORS: Record<Frame["kind"], string> = { high: PATTERN_COLORS.high, low: PATTERN_COLORS.low, average: "oklch(0.75 0.02 264)" };

/** The legend wraps to more rows on smaller screens. Its placeholder has the same room. */
const LEGEND = "mt-4 min-h-20.5 sm:min-h-9.5";
const EVERY_THREE_HOURS = Array.from({ length: 9 }, (_, i) => i * 180);

type Records = ReadonlyArray<GlucoseRecord>;
const newestOf = (records: Records) => usableReadings(records).reduce((newest, { time }) => Math.max(newest, time), 0);
type Names = { before: string; now: string };

interface Point {
  minute: number;
  before: number | null;
  now: number | null;
  /** From one line to the other where it's lower now, or higher. No height where it isn't. */
  lower: [number, number] | null;
  higher: [number, number] | null;
}

interface CompareChartProps {
  before: Records;
  now: Records;
  /** Two at most. */
  frames: Frame[];
  names: Names;
  timezone: TimezoneMode;
  targets: GlucoseTargets;
  yRange: ChartRange;
}

/** Both periods' average at each time of day, on one 24-hour clock. Averages rather than medians: their gaps add up to the change in the average. */
export const CompareChart = forwardRef<ChartHandle, CompareChartProps>(function CompareChart({ before, now, frames, names, timezone, targets, yRange }, ref) {
  const points = useMemo(() => {
    // Both by local time of day, then moved to the clock being shown. Laid over UTC
    // each on its own, they'd be an hour apart when the clocks changed in between.
    const [earlier, later] = [averageDay(before, "local"), averageDay(now, "local")];
    const ahead = clockAhead(timezone, newestOf(now));
    return later.map(({ minute }): Point => {
      const local = (minute - ahead + 1440) % 1440;
      const [was, is] = [earlier, later].map((day) => day.find((p) => p.minute === local)!.mean) as [number | null, number | null];
      const isBoth = is !== null && was !== null;
      return { minute, before: was, now: is, lower: isBoth ? [Math.min(is, was), was] : null, higher: isBoth ? [was, Math.max(is, was)] : null };
    });
  }, [before, now, timezone]);
  const [lo, hi] = yAxisDomain(yRange, points.flatMap((p) => [p.before, p.now].filter((v) => v !== null)));
  const spans = useMemo(() => targetsOverDay(targets, timezone, usableReadings(now)), [now, timezone, targets]);
  // Plain characters only, so url(#id) also resolves in the exported PNG.
  const bandId = "compare" + useId().replace(/[^A-Za-z0-9_-]/g, "");
  const { box, animate } = useFinishableChart(ref, points);

  return (
    <div>
      <div className="h-80 w-full" ref={box}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 8, right: 22, left: 0, bottom: 0 }}>
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="oklch(0.25 0.02 264)"
              strokeOpacity={0.5}
              verticalCoordinatesGenerator={({ offset }) => EVERY_THREE_HOURS.map((minute) => offset.left! + (offset.width! * minute) / 1440)}
            />
            <Customized component={TargetBand} spans={spans} id={bandId} />
            {/* Always two, even with nothing to frame (see SpotlightFrames). */}
            {[frames[0], frames[1]].map((frame, i) => <Customized key={i} component={SpotlightFrames} color={frame && FRAME_COLORS[frame.kind]} stretches={frame?.hours} />)}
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
            <YAxis domain={[lo, hi]} ticks={yAxisTicks(lo, hi)} stroke="oklch(0.45 0.02 264)" tick={{ fontSize: 11, fontFamily: "Fira Code" }} />
            <Tooltip
              content={({ active, payload }) => {
                const p = payload?.[0]?.payload as Point | undefined;
                if (!active || !p || (p.now === null && p.before === null)) return null;
                const [is, was] = [p.now, p.before].map((v) => (v === null ? null : Math.round(v))) as [number | null, number | null];
                const target = spans.find((s) => p.minute < s.to) ?? spans[0]!;
                return (
                  <div className="rounded-lg border border-border bg-[oklch(0.19_0.016_264)] px-3 py-2 font-mono text-xs shadow-lg">
                    <div className="mb-1 text-muted-foreground">Around {formatTimeOfDay(p.minute, timezone)}</div>
                    {([[names.now, is, "text-lg font-bold"], [names.before, was, "text-sm"]] as const).map(([name, value, size]) => (
                      <div key={name} className="flex items-baseline justify-between gap-4">
                        <span className="text-muted-foreground">{name}</span>
                        {value === null ? <span className="text-muted-foreground">no readings</span> : <span className={cn("tabular-nums", size)} style={{ color: getGlucoseColor(value, target) }}>{value}</span>}
                      </div>
                    ))}
                    {is !== null && was !== null && <div className="mt-0.5 text-right">{is === was ? "the same" : `${Math.abs(is - was)} ${is < was ? "lower" : "higher"}`}</div>}
                  </div>
                );
              }}
            />
            {GAPS.map(({ way, color }) => (
              <Area key={way} type="linear" dataKey={way} stroke="none" fill={color} fillOpacity={0.3} dot={false} activeDot={false} isAnimationActive={animate} animationDuration={700} />
            ))}
            <Line type="linear" dataKey="before" stroke={BEFORE} strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={{ r: 3, fill: BEFORE, stroke: "none" }} isAnimationActive={animate} animationDuration={700} />
            <Line type="linear" dataKey="now" stroke={NOW} strokeWidth={2} dot={false} activeDot={{ r: 4, fill: NOW, stroke: "oklch(0.16 0.014 264)", strokeWidth: 2 }} isAnimationActive={animate} animationDuration={700} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className={cn(LEGEND, "flex flex-wrap content-start items-center gap-x-4 gap-y-1.5 font-mono text-xs text-muted-foreground")}>
        <div className="flex items-center gap-1.5"><div className="h-0.5 w-4 shrink-0" style={{ background: NOW }} /><span>{names.now}</span></div>
        <div className="flex items-center gap-1.5"><div className="w-4 shrink-0 border-t-2 border-dashed" style={{ borderColor: BEFORE }} /><span>{names.before}</span></div>
        {GAPS.map(({ label, color }) => (
          <div key={label} className="flex items-center gap-1.5"><div className="h-3 w-3 shrink-0 rounded-sm opacity-50" style={{ background: color }} /><span>{label}</span></div>
        ))}
        <div className="flex items-center gap-1.5"><div className="h-3 w-3 shrink-0 rounded-sm opacity-10" style={{ background: BAND_COLORS.inRange }} /><span>Target range</span></div>
        {frames.map(({ kind, label }) => (
          <div key={kind} className="flex items-center gap-1.5"><div className="h-3 w-3 shrink-0 border" style={{ borderColor: FRAME_COLORS[kind], background: `color-mix(in oklab, ${FRAME_COLORS[kind]} 15%, transparent)` }} /><span>{label}</span></div>
        ))}
      </div>
    </div>
  );
});

/** A period's time in range as one bar. */
function PeriodBar({ name, dates, summary }: { name: string; dates: string; summary: GlucoseSummary | null }) {
  return (
    <div className="contents">
      <div className="flex flex-col gap-0.5"><span>{name}</span><span className="text-[10px] text-muted-foreground">{dates}</span></div>
      {summary ? <BandBar bands={summary.bands} className="h-3" label={`Time in range, ${dates}`} /> : <Skeleton className="h-3 w-full rounded-full" />}
      <span className="min-w-9 text-right text-sm font-semibold tabular-nums">{summary && formatShare(summary.bands.inRange)}</span>
    </div>
  );
}

interface Row {
  label: string;
  unit?: string;
  color?: string;
  change: Change;
  format: (value: number) => string;
  /** How far apart they are, or null when they're shown as the same. */
  apart: string | null;
  /** Which way is better, if either is. */
  better?: "more" | "less";
}

function rowsOf({ inRange, low, high, mean, cv, gmi }: Comparison): Row[] {
  const share = (label: string, band: "inRange" | "high" | "low", change: Change, better: Row["better"]): Row => ({ label, color: BAND_COLORS[band], change, better, format: formatShare, apart: change.now === change.before ? null : `${timeADay(change)} a day` });
  /** The difference between the numbers as they're shown, so it adds up. */
  const number = (label: string, change: Change, digits: number, rest: Partial<Row>): Row => {
    const apart = Math.abs(Number(change.now.toFixed(digits)) - Number(change.before.toFixed(digits))).toFixed(digits);
    return { label, change, format: (value) => value.toFixed(digits), apart: Number(apart) ? apart : null, ...rest };
  };
  const percent = (value: number) => `${value.toFixed(1)}%`;
  return [
    share("In range", "inRange", inRange, "more"),
    share("High", "high", high, "less"),
    share("Low", "low", low, "less"),
    // Lower isn't always better for these two: it can come from lows.
    number("Average", mean, 0, { unit: "mg/dL" }),
    ...(gmi ? [number("GMI", gmi, 1, { format: percent })] : []),
    number("CV", cv, 1, { format: percent, better: "less" }),
  ];
}

const HEAD = "h-8 pb-1.5 align-bottom text-[11px] font-normal text-muted-foreground";
const NUM = "text-right tabular-nums";

function ChangeTable({ comparison, days, later }: { comparison: Comparison | null; days: number; later: string }) {
  return (
    <table className="w-full font-mono text-xs">
      <thead>
        <tr className="border-b border-border">
          <td />
          {["Before", later, "Change"].map((name) => <th key={name} scope="col" className={cn(HEAD, "text-right")}>{name}</th>)}
        </tr>
      </thead>
      <tbody>
        {comparison ? rowsOf(comparison).map(({ label, unit, color, change, format, apart, better }) => {
          const isMore = change.now > change.before;
          const Arrow = isMore ? ArrowUp : ArrowDown;
          return (
            <tr key={label} className="h-8 border-b border-border/50">
              <th scope="row" className="text-left font-normal">
                <span className="flex items-center gap-1.5">
                  {color && <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: color }} />}
                  {label}{unit && <span className="text-[10px] text-muted-foreground">{unit}</span>}
                </span>
              </th>
              <td className={cn(NUM, "text-muted-foreground")}>{format(change.before)}</td>
              <td className={cn(NUM, "font-semibold")}>{format(change.now)}</td>
              <td className={cn(NUM, "whitespace-nowrap", apart && change.isClear ? "font-semibold" : "text-muted-foreground")}>
                {apart === null ? "same" : (
                  <span className="inline-flex items-center gap-1" title={change.isClear ? undefined : "Could be chance"}>
                    <Arrow role="img" aria-label={isMore ? "up" : "down"} className="h-3 w-3 shrink-0" style={change.isClear && better ? { color: (better === "more") === isMore ? BAND_COLORS.inRange : BAND_COLORS.high } : undefined} />
                    {apart}
                    {!change.isClear && <span className="sr-only">, which could be chance</span>}
                  </span>
                )}
              </td>
            </tr>
          );
        }) : Array.from({ length: days >= GMI_MIN_DAYS ? 6 : 5 }, (_, i) => (
          <tr key={i} className="h-8 border-b border-border/50"><td colSpan={4}><Skeleton className="h-3 w-full" /></td></tr>
        ))}
        <tr className="h-8 text-muted-foreground">
          <th scope="row" className="text-left font-normal">Readings</th>
          <td className={NUM}>{comparison && formatActivePct(comparison.coverage.before)}</td>
          <td className={NUM}>{comparison && formatActivePct(comparison.coverage.now)}</td>
          <td />
        </tr>
      </tbody>
    </table>
  );
}

interface Window { start: string; end: string }

interface CompareViewProps {
  /** Null while either period is loading: then this is the placeholder, in the same layout. */
  compared: { comparison: Comparison; before: Records; now: Records } | null;
  before: Window;
  now: Window;
  /** Length of the range in days. */
  days: number;
  timezone: TimezoneMode;
  targets: GlucoseTargets;
  yRange: ChartRange;
}

/** The range on the page against an earlier period just as long: what changed in words, over the day and in numbers. */
export const CompareView = forwardRef<ChartHandle, CompareViewProps>(function CompareView({ compared, before, now, days, timezone, targets, yRange }, ref) {
  const names = periodNames(before, now);
  const newest = useMemo(() => newestOf(compared?.now ?? []), [compared?.now]);
  const words = compared && describeComparison(compared.comparison, timezone, newest, names);
  /** A range that's over isn't "now". */
  const later = Date.now() - parseUtc(now.end) < 86_400_000 ? "Now" : "After";
  return (
    <div className="space-y-5">
      <div className="min-h-38 sm:min-h-18">
        {words ? (
          <>
            <h3 className="text-balance text-base font-semibold leading-6">{words.headline}</h3>
            {/* Keeps hours such as "9–10:30 AM" on one line. */}
            <p className="mt-1 max-w-4xl text-pretty text-[13px] leading-5 text-secondary-foreground">{words.details.join(" ").replace(/–/g, "\u2060–\u2060").replace(/ (?=[AP]M\b)/g, "\u00a0")}</p>
          </>
        ) : (
          <div className="space-y-2 pt-1"><Skeleton className="h-5 w-3/5" /><Skeleton className="h-3 w-full" /><Skeleton className="h-3 w-4/5" /></div>
        )}
      </div>
      <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-2.5 font-mono text-xs">
        <PeriodBar name="Before" dates={names.before} summary={compared && compared.comparison.before} />
        <PeriodBar name={later} dates={names.now} summary={compared && compared.comparison.now} />
      </div>
      <div className="grid gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {compared
          ? <CompareChart ref={ref} before={compared.before} now={compared.now} frames={words!.frames} names={names} timezone={timezone} targets={targets} yRange={yRange} />
          : <div><Skeleton className="h-80 w-full rounded-md" /><div className={LEGEND} /></div>}
        <div>
          <ChangeTable comparison={compared && compared.comparison} days={days} later={later} />
          <p className="mt-2 font-mono text-[10px] leading-4 text-muted-foreground">
            Changes in grey could be chance: days differ that much anyway. Both periods are measured against the same target.
          </p>
        </div>
      </div>
    </div>
  );
});

/** Picks the day the earlier period starts on, on this computer's clock. Dates are as the date box has them: "2026-11-30". */
export function EarlierPicker({ length, from, latest, earliest, onChange }: {
  /** Of both periods, in words. */
  length: string;
  from: string;
  /** Any later, and the two would overlap. It's where the picker starts out. */
  latest: string;
  /** When Dexcom's data starts, if that's known. */
  earliest: string | null;
  /** Null for the latest. */
  onChange: (from: string | null) => void;
}) {
  const [draft, setDraft] = useState(from);
  useEffect(() => setDraft(from), [from]);
  // With no data before the latest day either, there's nothing to pick from.
  const first = earliest !== null && earliest < latest ? earliest : undefined;
  const isAllowed = draft !== "" && draft <= latest && draft >= (first ?? "");
  // Typing a date goes through others on the way, and each would be fetched.
  useEffect(() => {
    if (!isAllowed || draft === from) return;
    const timer = setTimeout(() => onChange(draft === latest ? null : draft), 600);
    return () => clearTimeout(timer);
  }, [draft, isAllowed]);
  const isLong = first !== undefined && first.slice(0, 4) !== latest.slice(0, 4);
  const inWords = (date: string) => new Date(`${date}T12:00`).toLocaleDateString([], { month: "short", day: "numeric", year: isLong ? "numeric" : undefined });
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-muted-foreground">
      <label className="flex items-center gap-2">
        <span className="whitespace-nowrap"><span className="max-sm:hidden">compared </span>with {length} from</span>
        <Input type="date" value={draft} min={first} max={latest} onChange={(e) => setDraft(e.target.value)} onBlur={() => !isAllowed && setDraft(from)} aria-invalid={!isAllowed} className="h-8 w-36 scheme-dark border-border bg-input font-mono text-xs text-foreground md:text-xs" />
      </label>
      {!isAllowed
        ? <span className="text-amber-400">{first ? `between ${inWords(first)} and ${inWords(latest)}` : `${inWords(latest)} at the latest`}</span>
        : from !== latest && <button type="button" onClick={() => onChange(null)} className="rounded-sm py-1 text-primary underline-offset-2 hover:underline">Back to just before</button>}
    </div>
  );
}
