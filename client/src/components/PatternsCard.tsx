import { ArrowDown, ArrowUp, Star, type LucideIcon } from "lucide-react";
import { describeWindow } from "@/components/GlucoseSummaryCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PATTERN_COLORS } from "@/components/SpotlightFrames";
import type { Finding } from "@/lib/patternWords";
import { cn } from "@/lib/utils";

const ICONS: Record<Finding["kind"], LucideIcon> = { low: ArrowDown, high: ArrowUp, best: Star };
const KINDS = ["low", "high", "best"] as const;

/** Where the dates go: at the start of each week with room for one, and at the start of the range if the first week leaves enough. */
function labelledDays(days: Finding["days"]): Set<number> {
  const room = Math.ceil((46 * days.length) / 300);
  const sundays = days.flatMap(({ day }, i) => (new Date(day).getDay() === 0 && days.length - i >= room ? [i] : []));
  return new Set(sundays[0] === undefined || sundays[0] >= room ? [0, ...sundays] : sundays);
}

/** A square for each day in the range, a week at a time: filled when it happened, hollow when there's no telling. For the best day, how much of each day was in range. */
function DayStrip({ kind, days }: Pick<Finding, "kind" | "days">) {
  const labelled = labelledDays(days);
  const marked = days.filter((d) => d.state === "yes");
  const color = PATTERN_COLORS[kind];
  const label = kind === "best" ? "Share of each day in range" : marked.length ? `Happened on ${marked.map((d) => d.note.split(":")[0]).join("; ")}` : "Didn't happen on any day";
  return (
    <div role="img" aria-label={label}>
      <div className="flex h-4 gap-0.5">
        {days.map(({ day, state, inRange, note }, i) => (
          <span
            key={day}
            title={note}
            className={cn("relative h-full min-w-0 flex-1 overflow-hidden rounded-[2px]", i > 0 && new Date(day).getDay() === 0 && "ml-1", state === "unknown" ? "border border-dashed border-muted-foreground/40" : "bg-muted-foreground/20")}
            style={kind !== "best" && state === "yes" ? { background: color } : undefined}
          >
            {inRange !== undefined && <span className="absolute inset-x-0 bottom-0" style={{ height: `${inRange * 100}%`, background: color, opacity: state === "yes" ? 1 : 0.3 }} />}
          </span>
        ))}
      </div>
      <div className="mt-1 flex h-3 gap-0.5 font-mono text-[10px] leading-3 text-muted-foreground" aria-hidden="true">
        {days.map(({ day }, i) => (
          <span key={day} className={cn("w-0 min-w-0 flex-1 whitespace-nowrap", i > 0 && new Date(day).getDay() === 0 && "ml-1")}>
            {labelled.has(i) && new Date(day).toLocaleDateString([], { month: "short", day: "numeric" })}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Keeps hours such as "9–10:30 AM" on one line. */
const unbroken = (text: string) => text.replace(/–/g, "\u2060–\u2060").replace(/ (?=[AP]M\b)/g, "\u00a0");

/** Tall enough for nearly every text at each width, so the page doesn't move when they arrive. */
const TILE = "flex min-h-37.5 flex-col gap-2 rounded-md border bg-secondary/30 px-3 py-2.5 sm:min-h-32.5 lg:min-h-42.5 xl:min-h-37.5";
const TEXT = "text-[13px] leading-5 text-secondary-foreground";

function Tile({ finding, isShown, onShow }: { finding: Finding; isShown: boolean; onShow: () => void }) {
  const { kind, headline, details, days, spotlight } = finding;
  const Icon = ICONS[kind];
  const isNone = !days.some((d) => d.state === "yes");
  const action = isShown ? "Hide on chart" : "Show on chart";
  return (
    <section className={cn(TILE, isShown ? "border-primary/50" : "border-border")}>
      <h3 className="flex items-start gap-2 text-sm font-semibold leading-5"><Icon className={cn("mt-0.5 h-4 w-4 shrink-0", isNone && "text-muted-foreground")} style={isNone ? undefined : { color: PATTERN_COLORS[kind] }} />{unbroken(headline)}</h3>
      <DayStrip kind={kind} days={days} />
      <p className={TEXT}>
        {unbroken(details.join(" "))}
        {spotlight && (
          <>
            {" "}
            <button type="button" onClick={onShow} aria-label={`${action}: ${headline}`} className="-my-1.5 whitespace-nowrap rounded-sm py-1.5 text-primary underline-offset-2 hover:underline">
              {action}
            </button>
          </>
        )}
      </p>
    </section>
  );
}

/**
 * What repeats, in plain words: lows, highs and the best day, always those
 * three. Without findings it's the placeholder for them, at the same height.
 */
export function PatternsCard({ findings, days, isG7App, shown, onShow }: {
  findings: Finding[] | null;
  /** Length of the range in days. */
  days: number;
  /** The G7 phone app keeps meals and exercise to itself. */
  isG7App: boolean;
  /** The one the chart is pointing at. */
  shown: Finding["kind"] | null;
  onShow: (kind: Finding["kind"]) => void;
}) {
  return (
    <Card className="border-border bg-card">
      <CardHeader>
        <CardTitle className="text-base">
          Patterns
          <span className="ml-2 font-mono text-xs text-muted-foreground">({describeWindow(days * 86_400_000)})</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 lg:grid-cols-3">
          {findings
            ? findings.map((f) => <Tile key={f.kind} finding={f} isShown={shown === f.kind} onShow={() => onShow(f.kind)} />)
            : KINDS.map((kind) => (
                <div key={kind} className={cn(TILE, "border-border")}>
                  <Skeleton className="h-5 w-3/5" />
                  <Skeleton className="mb-4 h-4 w-full" />
                  <div className={cn(TEXT, "space-y-1.5 pt-1")}><Skeleton className="h-3 w-full" /><Skeleton className="h-3 w-4/5" /></div>
                </div>
              ))}
        </div>
        <p className="font-mono text-[10px] leading-4 text-muted-foreground">
          A square for each day. Highs and lows count from 15 minutes. This says what the readings did, not why{isG7App ? ": the G7 app doesn't share meals or exercise" : ""}. Not for treatment decisions.
        </p>
      </CardContent>
    </Card>
  );
}
