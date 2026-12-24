import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { BAND_COLORS, GLUCOSE_LIMITS, getGlucoseColor, type GlucoseBand } from "@/lib/glucose";
import {
  bandTime, formatActivePct, formatDuration, formatShare, GLUCOSE_GOALS, GMI_MIN_DAYS, READING_INTERVAL_MS,
  type GlucoseSummary,
} from "@/lib/glucoseStats";

const L = GLUCOSE_LIMITS;

/** Lowest to highest, left to right. */
const BANDS: Array<{ band: GlucoseBand; label: string; range: string }> = [
  { band: "veryLow", label: "Very low", range: `<${L.veryLow}` },
  { band: "low", label: "Low", range: `${L.veryLow}–${L.low - 1}` },
  { band: "inRange", label: "In range", range: `${L.low}–${L.high}` },
  { band: "high", label: "High", range: `${L.high + 1}–${L.veryHigh}` },
  { band: "veryHigh", label: "Very high", range: `>${L.veryHigh}` },
];

/** "24 hours", "3 days", "2.5 days". */
function describeWindow(ms: number): string {
  const hours = ms / 3_600_000;
  if (hours < 48) return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} hours`;
  const days = hours / 24;
  return `${Number.isInteger(days) ? days : days.toFixed(1)} days`;
}

/**
 * One number and up to two notes, which is what the fixed height fits. It is
 * fixed so the loading placeholder takes exactly the same space.
 */
function Stat({
  label, value, unit, notes, color, loading,
}: {
  label: string;
  value?: string;
  unit?: string;
  notes: string[];
  color?: string;
  loading: boolean;
}) {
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

/**
 * Average, GMI, variability, sensor coverage and time in range for the
 * fetched window. With no summary it renders its loading placeholder, in the
 * same layout, so the page doesn't jump when the numbers arrive. Like every
 * placeholder on the EGV tab, it animates opacity only (DOCUMENTATION.md §7.3).
 */
export function GlucoseSummaryCard({ summary }: { summary: GlucoseSummary | null }) {
  const loading = summary === null;
  const s = summary;
  const gapNote = s && s.longestGapMs > 1.5 * READING_INTERVAL_MS ? `longest gap ${formatDuration(s.longestGapMs)}` : "no gaps";
  const barLabel = s
    ? "Time in range: " + BANDS.map(({ band, label }) => `${label.toLowerCase()} ${formatShare(s.bands[band])}`).join(", ")
    : undefined;

  return (
    <Card className="bg-card border-border">
      <CardHeader>
        <CardTitle className="text-base">
          Summary
          {s && <span className="text-xs font-mono text-muted-foreground ml-2">({describeWindow(s.windowMs)})</span>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Stat
            label="Average"
            value={s ? String(Math.round(s.mean)) : undefined}
            unit="mg/dL"
            color={s ? getGlucoseColor(s.mean) : undefined}
            notes={[`goal <${GLUCOSE_GOALS.meanBelow}`]}
            loading={loading}
          />
          <Stat
            label="GMI · est. A1C"
            value={s ? (s.gmi === null ? "N/A" : `${s.gmi.toFixed(1)}%`) : undefined}
            notes={[s?.gmi === null ? `needs ${GMI_MIN_DAYS}+ days` : `goal <${GLUCOSE_GOALS.gmiBelow}%`]}
            loading={loading}
          />
          <Stat
            label="Std deviation"
            value={s ? String(Math.round(s.sd)) : undefined}
            unit="mg/dL"
            notes={[]}
            loading={loading}
          />
          <Stat
            label="CV · variability"
            value={s ? `${s.cv.toFixed(1)}%` : undefined}
            notes={[`goal ≤${GLUCOSE_GOALS.cvAtMost}%`]}
            loading={loading}
          />
          <Stat
            label="CGM active"
            value={s ? formatActivePct(s.activePct) : undefined}
            notes={[`goal ≥${GLUCOSE_GOALS.activeAtLeast}%`, gapNote]}
            loading={loading}
          />
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="text-[11px] font-mono uppercase tracking-wide text-muted-foreground">Time in range</span>
            <span className="text-[10px] font-mono text-muted-foreground">
              Share of readings · in range is {L.low}–{L.high} mg/dL, as on the chart
            </span>
          </div>
          {loading ? (
            <Skeleton className="h-3 w-full rounded-full" />
          ) : (
            <div className="flex h-3 w-full gap-px overflow-hidden rounded-full" role="img" aria-label={barLabel}>
              {BANDS.map(({ band }) =>
                s!.bands[band] > 0 ? (
                  <div key={band} className="h-full" style={{ width: `${s!.bands[band] * 100}%`, background: BAND_COLORS[band] }} />
                ) : null
              )}
            </div>
          )}
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3 lg:grid-cols-5">
            {BANDS.map(({ band, label, range }) => {
              const time = s ? bandTime(s.bands[band], s.windowMs) : null;
              return (
                <div key={band} className="flex h-10 flex-col justify-center gap-0.5">
                  <span className="flex items-center gap-1.5 text-xs font-mono">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: BAND_COLORS[band] }} />
                    <span>{label}</span>
                    <span className="text-[10px] text-muted-foreground">{range}</span>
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
        </div>
      </CardContent>
    </Card>
  );
}
