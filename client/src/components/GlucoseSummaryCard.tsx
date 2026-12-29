import { Moon, Sun } from "lucide-react";
import type { GlucoseTargets } from "../../../shared/const";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { BAND_COLORS, bandRange, GLUCOSE_BANDS as BANDS, getGlucoseColor, type GlucoseBand } from "@/lib/glucose";
import { bandTime, describeWindow, formatDuration, formatShare, summaryStats, type GlucoseSummary, type SummaryStat } from "@/lib/glucoseStats";
import { describeHours } from "@/lib/targets";
import { cn } from "@/lib/utils";

/**
 * One number and up to two notes, which is what the fixed height fits. It is
 * fixed so the loading placeholder takes exactly the same space.
 */
function Stat({ label, value, unit, notes, color, loading }: SummaryStat & { color?: string; loading: boolean }) {
  return (
    <div className="flex h-26 flex-col gap-1 rounded-md border border-border bg-secondary/30 px-3 py-2.5">
      <span className="text-[11px] font-mono uppercase tracking-wide text-muted-foreground">{label}</span>
      {loading ? (
        <Skeleton className="h-7 w-20" />
      ) : (
        <span className="flex items-baseline gap-1">
          <span className="text-2xl font-mono font-semibold tabular-nums leading-7" style={color ? { color } : undefined}>{value}</span>
          {unit && <span className="text-xs text-muted-foreground">{unit}</span>}
        </span>
      )}
      {!loading && notes.map((note) => (
        <span key={note} className="text-[10px] font-mono leading-tight text-muted-foreground">{note}</span>
      ))}
    </div>
  );
}

/** Share of readings in each band, as one bar. */
export function BandBar({ bands, className, label }: { bands: Record<GlucoseBand, number>; className: string; label: string }) {
  return (
    <div className={"flex w-full gap-px overflow-hidden rounded-full " + className} role="img" aria-label={label + ": " + BANDS.map((b) => `${b.label.toLowerCase()} ${formatShare(bands[b.band])}`).join(", ")}>
      {BANDS.map(({ band }) => bands[band] > 0 && <div key={band} className="h-full" style={{ width: `${bands[band] * 100}%`, background: BAND_COLORS[band] }} />)}
    </div>
  );
}

/** Time in range by day and at night, each against its own target. Only shown when the night has one. */
function DayAndNight({ summary, day, night }: { summary: GlucoseSummary | null; day: GlucoseTargets["day"]; night: NonNullable<GlucoseTargets["night"]> }) {
  const { from, to, timeZone } = night;
  const parts = [
    { name: "Day", Icon: Sun, target: day, hours: describeHours(to, from, timeZone), stats: summary?.dayAndNight?.day },
    { name: "Night", Icon: Moon, target: night, hours: describeHours(from, to, timeZone), stats: summary?.dayAndNight?.night },
  ];
  return (
    <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-2 border-t border-border pt-4 font-mono text-xs">
      {parts.map(({ name, Icon, target, hours, stats }) => (
        <div key={name} className="contents">
          <div className="flex h-8 flex-col justify-center gap-0.5">
            <span className="flex items-center gap-1.5"><Icon className="h-3 w-3 shrink-0 text-muted-foreground" />{name} <span className="text-[10px] text-muted-foreground">{target.low}–{target.high}</span></span>
            <span className="pl-4.5 text-[10px] text-muted-foreground">{hours}</span>
          </div>
          {summary === null ? <Skeleton className="h-2.5 w-full rounded-full" /> : stats ? <BandBar bands={stats.bands} className="h-2.5" label={`${name}'s time in range`} /> : <span className="text-muted-foreground">no readings</span>}
          <span className="min-w-9 text-right font-semibold tabular-nums">{stats && formatShare(stats.bands.inRange)}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Average, GMI, variability, sensor coverage and time in range for the
 * fetched window. With no summary it renders its loading placeholder, in the
 * same layout, so the page doesn't jump when the numbers arrive. Like every
 * placeholder on the EGV tab, it animates opacity only (DOCUMENTATION.md §7.3).
 */
export function GlucoseSummaryCard({ summary, targets, className }: { summary: GlucoseSummary | null; targets: GlucoseTargets; className?: string }) {
  const loading = summary === null;
  const s = summary;
  const { day, night } = targets;

  return (
    <Card className={cn("bg-card border-border", className)}>
      <CardHeader>
        <CardTitle className="text-base">
          Summary
          {s && <span className="text-xs font-mono text-muted-foreground ml-2">({describeWindow(s.windowMs)})</span>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {summaryStats(s).map((stat, i) => (
            <Stat key={stat.label} {...stat} color={s && i === 0 ? getGlucoseColor(s.mean, day) : undefined} loading={loading} />
          ))}
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="text-[11px] font-mono uppercase tracking-wide text-muted-foreground">Time in range</span>
            <span className="text-[10px] font-mono text-muted-foreground">
              {night ? "Share of readings, by the target at the time" : `Share of readings · in range is ${day.low}–${day.high} mg/dL, as on the chart`}
            </span>
          </div>
          {loading ? (
            <Skeleton className="h-3 w-full rounded-full" />
          ) : (
            <BandBar bands={s!.bands} className="h-3" label="Time in range" />
          )}
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3 lg:grid-cols-5">
            {BANDS.map(({ band, label }) => {
              const time = s ? bandTime(s.bands[band], s.windowMs) : null;
              return (
                <div key={band} className="flex h-10 flex-col justify-center gap-0.5">
                  <span className="flex items-center gap-1.5 text-xs font-mono">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: BAND_COLORS[band] }} />
                    <span>{label}</span>
                    <span className="text-[10px] text-muted-foreground">{bandRange(band, targets)}</span>
                  </span>
                  {loading ? (
                    <Skeleton className="h-3.5 w-24" />
                  ) : (
                    <span className="text-xs font-mono">
                      <span className="font-semibold tabular-nums">{formatShare(s!.bands[band])}</span>
                      {s!.bands[band] > 0 && (
                        <span className="text-[10px] text-muted-foreground"> · {formatDuration(time!.ms)}{time!.perDay ? " a day" : ""}</span>
                      )}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          {night && <DayAndNight summary={s} day={day} night={night} />}
        </div>
      </CardContent>
    </Card>
  );
}
