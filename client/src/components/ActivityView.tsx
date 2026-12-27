import { useMemo, type ReactNode } from "react";
import type { TimezoneMode } from "../../../shared/const";
import { MarkIcon, ROW_COLORS } from "@/components/ActivityLane";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { acknowledgedAfter, ALERT_KINDS, alertLength, clockTime, countMarks, EVENT_KINDS, type Activity, type AlertKind, type Mark, type MarkCount } from "@/lib/activity";
import { formatDayLabel, formatHour } from "@/lib/timezone";
import { cn } from "@/lib/utils";
import type { WhyEmpty } from "@/lib/whyEmpty";

export type ActivityLayout = "counts" | "list";

/** Both layouts' height in px, whatever is in them, so the page doesn't move when the alerts arrive: a 40px heading and 14 rows of 32px. */
export const ACTIVITY_VIEW_HEIGHT = 40 + 14 * 32;

/** When in the day each one came, midnight to midnight. They overlap into darker patches where they're frequent. */
function DayStrip({ times, row }: Pick<MarkCount, "times" | "row">) {
  return (
    <div className="relative h-4 w-full min-w-6 overflow-hidden rounded-sm bg-secondary/40" aria-hidden="true">
      {[25, 50, 75].map((at) => <span key={at} className="absolute inset-y-0 w-px bg-border" style={{ left: `${at}%` }} />)}
      {times.map((minute, i) => <span key={i} className="absolute inset-y-0.5 w-[3px] rounded-[1px] opacity-60" style={{ left: `calc(${(minute / 1440) * 100}% - 1px)`, background: ROW_COLORS[row] }} />)}
    </div>
  );
}

const FROM_SM = "hidden sm:table-cell";

function Head({ children, className }: { children?: ReactNode; className?: string }) {
  return <TableHead className={cn("h-10 pb-2 text-right align-bottom text-[11px] font-normal text-muted-foreground", className)}>{children}</TableHead>;
}

/** An explanation in full, or on a phone, as short as it comes. */
function Why({ reason }: { reason: string[] }) {
  return <><span className="sm:hidden">{reason.at(-1)}</span><span className="max-sm:hidden">{reason[0]}</span></>;
}

function Group({ title, rows, days, empty, why = {} }: { title: string; rows: MarkCount[]; days: number; empty: string; why?: WhyEmpty["kinds"] }) {
  return (
    <TableBody className="border-t border-border first:border-t-0">
      <TableRow className="h-8 border-border/50 hover:bg-transparent">
        <th scope="rowgroup" colSpan={5} className="py-0 pl-2 text-left text-[11px] font-normal uppercase tracking-wide text-muted-foreground">{title}</th>
      </TableRow>
      {rows.length === 0 && <TableRow className="h-8 hover:bg-transparent"><TableCell colSpan={5} className="whitespace-normal py-0 pl-2 text-muted-foreground">{empty}</TableCell></TableRow>}
      {rows.map((r) => (
        <TableRow key={r.kind} className={cn("h-8 border-border/50", r.count === 0 && "text-muted-foreground")}>
          <th scope="row" className="whitespace-nowrap py-0 pl-2 pr-1 text-left font-normal sm:pr-3"><span className="flex items-center gap-2"><MarkIcon kind={r.kind} /><span className="sm:hidden">{r.short}</span><span className="max-sm:hidden">{r.label}</span></span></th>
          {r.count === 0 && why[r.kind as AlertKind] ? (
            <TableCell colSpan={4} className="whitespace-normal py-0 text-[11px] leading-3.5"><Why reason={why[r.kind as AlertKind]!} /></TableCell>
          ) : (
            <>
              <TableCell className="w-full py-0"><DayStrip times={r.times} row={r.row} /></TableCell>
              <TableCell className="py-0 text-right font-semibold tabular-nums">{r.count}</TableCell>
              <TableCell className={cn("py-0 text-right tabular-nums", FROM_SM)}>{r.count === 0 || days < 2 ? "–" : r.count / days < 0.1 ? "<0.1" : (r.count / days).toFixed(1)}</TableCell>
              <TableCell className={cn("whitespace-nowrap py-0 text-right tabular-nums", FROM_SM)}>{r.typical ?? "–"}</TableCell>
            </>
          )}
        </TableRow>
      ))}
    </TableBody>
  );
}

/** How many alerts and logged events of each kind, and when in the day they come. */
function Counts({ activity: { marks, alertsNote, eventsNote, why }, timezone, days }: { activity: Activity; timezone: TimezoneMode; days: number }) {
  const alerts = useMemo(() => countMarks(marks, ALERT_KINDS, timezone).filter((r) => r.kind !== "otherAlert" || r.count), [marks, timezone]);
  const events = useMemo(() => countMarks(marks, EVENT_KINDS, timezone).filter((r) => r.count), [marks, timezone]);
  return (
    <Table className="font-mono text-xs">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <Head />
          <Head className="whitespace-normal text-left">
            <span className="text-[10px] sm:hidden">Time of day</span>
            <span className="flex justify-between text-[10px] max-sm:hidden">{[0, 6, 12, 18, 24].map((hour) => <span key={hour}>{formatHour(hour, timezone)}</span>)}</span>
          </Head>
          <Head>Times</Head>
          <Head className={FROM_SM}>A day</Head>
          <Head className={FROM_SM}>Typical</Head>
        </TableRow>
      </TableHeader>
      <Group title="Dexcom alerts" rows={alertsNote ? [] : alerts} days={days} empty={alertsNote ?? ""} why={why.kinds} />
      <Group title="Logged in the Dexcom app" rows={events} days={days} empty={eventsNote ?? why.rows.logged[0]!} />
    </Table>
  );
}

const describeCount = (alerts: number) => (alerts === 0 ? "no alerts" : alerts === 1 ? "1 alert" : `${alerts} alerts`);

/** Every alert and logged event, newest day first. */
function List({ activity: { marks, alertsNote, eventsNote, glucoseAt }, timezone }: { activity: Activity; timezone: TimezoneMode }) {
  const days = useMemo(() => {
    const groups: Array<{ day: string; marks: Mark[] }> = [];
    for (const m of [...marks].reverse()) {
      const day = formatDayLabel(m.time, timezone);
      if (groups.at(-1)?.day !== day) groups.push({ day, marks: [] });
      groups.at(-1)!.marks.push(m);
    }
    return groups;
  }, [marks, timezone]);
  const note = [alertsNote, eventsNote].filter(Boolean).join(" · ");
  if (!days.length) return <p className="flex h-full items-center justify-center font-mono text-xs text-muted-foreground">{note || "No alerts or logged events"}</p>;
  return (
    <div className="h-full overflow-y-auto rounded-md border border-border font-mono text-xs" tabIndex={0} role="region" aria-label="Alerts and logged events">
      {note && <p className="border-b border-border px-3 py-2 text-muted-foreground">{note}</p>}
      {days.map(({ day, marks }) => (
        <section key={day}>
          <h3 className="sticky top-0 flex h-8 items-center justify-between border-b border-border bg-[oklch(0.21_0.016_264)] px-3 font-normal text-muted-foreground">
            <span className="text-foreground">{day}</span>
            {!alertsNote && <span>{describeCount(marks.filter((m) => m.row !== "logged").length)}</span>}
          </h3>
          {marks.map((m) => {
            const reading = m.row === "logged" ? null : glucoseAt(m.time);
            return (
              <div key={m.id} className="flex min-h-8 items-center gap-2 border-b border-border/40 px-3 py-1.5">
                <span className="w-16 shrink-0 text-muted-foreground">{clockTime(m.time, timezone)}</span>
                <MarkIcon kind={m.kind} />
                <span className="min-w-0 flex-1 break-words">{m.label}<span className="text-muted-foreground">{reading !== null && ` at ${reading}`}<span className="max-sm:hidden">{reading !== null && " mg/dL"}{m.acknowledged !== null && ` · ${acknowledgedAfter(m)}`}</span></span></span>
                <span className="shrink-0 text-right text-muted-foreground">{m.amount ?? alertLength(m)}</span>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

export function ActivityView({ layout, ...props }: { layout: ActivityLayout; activity: Activity; timezone: TimezoneMode; days: number }) {
  return <div className="overflow-y-auto" style={{ height: ACTIVITY_VIEW_HEIGHT }}>{layout === "counts" ? <Counts {...props} /> : <List {...props} />}</div>;
}
