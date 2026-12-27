import { useMemo, type ReactNode } from "react";
import { Moon } from "lucide-react";
import type { GlucoseTargets, TimezoneMode } from "../../../shared/const";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { statsByHour, statsByWeekday } from "@/lib/dayProfile";
import { BAND_COLORS, bandRange, GLUCOSE_BANDS } from "@/lib/glucose";
import { formatShare, usableReadings, valueStats, type GlucoseRecord, type ValueStats } from "@/lib/glucoseStats";
import { describeHours, targetsOverDay } from "@/lib/targets";
import { formatHour, formatWeekday } from "@/lib/timezone";
import { cn } from "@/lib/utils";

export type StatsGrouping = "hour" | "weekday";

/** The table's height in px, for its loading placeholder: a 40px heading, then 32px for each row and the total. */
export const STATS_TABLE_HEIGHT: Record<StatsGrouping, number> = { hour: 40 + 25 * 32, weekday: 40 + 8 * 32 };

/** The summary card's time-in-range bar, small enough for a table row. */
function BandBar({ bands }: { bands: ValueStats["bands"] }) {
  const label = GLUCOSE_BANDS.map(({ band, label }) => `${label} ${formatShare(bands[band])}`).join(" · ");
  return (
    <div className="flex h-2 w-full min-w-8 gap-px overflow-hidden rounded-full" role="img" aria-label={label} title={label}>
      {GLUCOSE_BANDS.map(({ band }) =>
        bands[band] > 0 ? (
          <div key={band} className="h-full" style={{ width: `${bands[band] * 100}%`, background: BAND_COLORS[band] }} />
        ) : null
      )}
    </div>
  );
}

// Phones keep the bar, time in range and the average; wider screens add the rest.
const FROM_SM = "hidden sm:table-cell";
const FROM_MD = "hidden md:table-cell";

function Head({ children, note, className }: { children: ReactNode; note?: string; className?: string }) {
  return (
    <TableHead className={cn("h-10 text-right align-bottom pb-2 text-[11px] font-normal text-muted-foreground", className)}>
      {children}
      {note && <span className="block text-[10px] opacity-70">{note}</span>}
    </TableHead>
  );
}

function StatsRow({ label, stats, className }: { label: ReactNode; stats: ValueStats | null; className?: string }) {
  const num = "py-0 text-right tabular-nums";
  return (
    <TableRow className={cn("h-8 border-border/50", className)}>
      <th scope="row" className="whitespace-nowrap py-0 pl-2 pr-3 text-left font-normal">{label}</th>
      {stats ? (
        <>
          <TableCell className="w-full py-0"><BandBar bands={stats.bands} /></TableCell>
          <TableCell className={cn(num, "font-semibold")}>{formatShare(stats.bands.inRange)}</TableCell>
          <TableCell className={cn(num, FROM_SM)}>{formatShare(stats.bands.veryLow + stats.bands.low)}</TableCell>
          <TableCell className={cn(num, FROM_SM)}>{formatShare(stats.bands.high + stats.bands.veryHigh)}</TableCell>
          <TableCell className={cn(num, "font-semibold")}>{Math.round(stats.mean)}</TableCell>
          <TableCell className={cn(num, FROM_MD)}>{Math.round(stats.sd)}</TableCell>
          <TableCell className={cn(num, FROM_MD)}>{stats.min}</TableCell>
          <TableCell className={cn(num, FROM_MD)}>{stats.max}</TableCell>
          <TableCell className={cn(num, FROM_MD, "text-muted-foreground")}>{stats.count.toLocaleString()}</TableCell>
        </>
      ) : (
        <TableCell colSpan={9} className="py-0 text-muted-foreground">no readings</TableCell>
      )}
    </TableRow>
  );
}

/** What the bars' colours mean, and both targets when the night has its own. Hidden, it holds its place while the readings load. */
export function StatsLegend({ targets, className }: { targets: GlucoseTargets; className?: string }) {
  const { day, night } = targets;
  return (
    <div className={cn("mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-xs text-muted-foreground", className)}>
      {GLUCOSE_BANDS.map(({ band, label }) => (
        <div key={band} className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: BAND_COLORS[band] }} />
          <span>{label} <span className="text-[10px]">{bandRange(band, targets)}</span></span>
        </div>
      ))}
      {night && <span>Target {day.low}–{day.high}, <Moon className="inline h-3 w-3 align-[-1px]" /> {night.low}–{night.high} from {describeHours(night.from, night.to, night.timeZone)}</span>}
    </div>
  );
}

/** Time in range, average and spread for each hour of the day or each weekday, with every reading totalled below. */
export function GlucoseStatsTable({ records, timezone, targets, by }: {
  records: ReadonlyArray<GlucoseRecord>;
  timezone: TimezoneMode;
  targets: GlucoseTargets;
  by: StatsGrouping;
}) {
  const rows = useMemo(
    () => (by === "hour" ? statsByHour(records, timezone, targets) : statsByWeekday(records, timezone, targets)),
    [records, timezone, targets, by]
  );
  const readings = useMemo(() => usableReadings(records), [records]);
  const all = useMemo(() => valueStats(readings, targets), [readings, targets]);
  const { day, night } = targets;
  const spans = useMemo(() => targetsOverDay(targets, timezone, readings), [targets, timezone, readings]);
  /** Whether an hour has the night's target, judged by its middle: time zones can be half an hour apart. */
  const isNight = (hour: number) => spans.find((s) => hour * 60 + 30 < s.to)!.isNight;

  return (
    <div>
      <Table className="font-mono text-xs">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <Head className="text-left">{by === "hour" ? "Hour" : "Day"}</Head>
            <Head className="whitespace-normal text-left">Time in range</Head>
            <Head note={night ? undefined : `${day.low}–${day.high}`}>In range</Head>
            <Head note={night ? undefined : `<${day.low}`} className={FROM_SM}>Low</Head>
            <Head note={night ? undefined : `>${day.high}`} className={FROM_SM}>High</Head>
            <Head note="mg/dL">Average</Head>
            <Head note="mg/dL" className={FROM_MD}>SD</Head>
            <Head note="mg/dL" className={FROM_MD}>Lowest</Head>
            <Head note="mg/dL" className={FROM_MD}>Highest</Head>
            <Head className={FROM_MD}>Readings</Head>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((stats, i) =>
            by === "hour" ? (
              // A stronger line every six hours splits the day into night, morning, afternoon and evening.
              <StatsRow key={i} label={<span className="flex items-center gap-1.5">{formatHour(i, timezone)}{isNight(i) && <Moon role="img" aria-label="night target" className="h-3 w-3 text-muted-foreground" />}</span>} stats={stats} className={i % 6 === 5 ? "border-border" : undefined} />
            ) : (
              <StatsRow
                key={i}
                label={<><span className="sm:hidden">{formatWeekday(i, "short")}</span><span className="hidden sm:inline">{formatWeekday(i)}</span></>}
                stats={stats}
              />
            )
          )}
        </TableBody>
        <TableFooter className="bg-secondary/30">
          <StatsRow label="All" stats={all} />
        </TableFooter>
      </Table>
      <StatsLegend targets={targets} />
    </div>
  );
}
