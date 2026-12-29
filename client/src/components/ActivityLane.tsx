import { useEffect, useImperativeHandle, useMemo, useState, type PointerEvent, type Ref } from "react";
import {
  ArrowDownRight, ArrowUpRight, Bell, Droplet, Footprints, HeartPulse, StickyNote, Syringe, Utensils, WifiOff,
  type LucideIcon,
} from "lucide-react";
import type { TimezoneMode } from "../../../shared/const";
import {
  acknowledgedAfter, ALERT_KINDS, alertHours, alertLength, clockTime, EVENT_KINDS, LANE_ROWS, pickMarks, placeIcons,
  type Activity, type LaneRow, type Mark, type MarkKind,
} from "@/lib/activity";
import { NOT_IN_PNG } from "@/lib/export";
import { BAND_COLORS } from "@/lib/glucose";
import { timeMarks, type TimeScale } from "@/lib/timeMarks";
import { formatDayLabel } from "@/lib/timezone";
import { cn } from "@/lib/utils";

const ROW_PX = 16;
/** The lane's height, which the chart adds between its plot and the time labels. */
export const LANE_PX = LANE_ROWS.length * ROW_PX;
const ICON_PX = 14;
/** A letter's width in the lane's 10px type, and the space either side of the words in an empty row. */
const CHAR_PX = 6;
const WHY_PAD_PX = 6;

/** One colour a row. The icon says what an entry was, since a colour each couldn't be told apart. */
export const ROW_COLORS: Record<LaneRow, string> = {
  low: BAND_COLORS.low, high: BAND_COLORS.high, other: "oklch(0.75 0.02 264)", logged: "oklch(0.7 0.13 250)",
};
/** Urgent lows are darker, to stand apart from the other lows. */
const MARK_COLORS = Object.fromEntries(
  [...ALERT_KINDS, ...EVENT_KINDS].map(({ kind, row }) => [kind, kind === "urgentLow" ? BAND_COLORS.veryLow : ROW_COLORS[row]])
) as Record<MarkKind, string>;
const ICONS: Partial<Record<MarkKind, LucideIcon>> = {
  rise: ArrowUpRight, fall: ArrowDownRight, signalLoss: WifiOff, otherAlert: Bell,
  fastInsulin: Syringe, longInsulin: Syringe, insulin: Syringe, carbs: Utensils, exercise: Footprints, fingerstick: Droplet, health: HeartPulse, note: StickyNote,
};

/** A mark's icon, or for low and high alerts the bar that stands for them in the lane. */
export function MarkIcon({ kind, className }: { kind: MarkKind; className?: string }) {
  const Icon = ICONS[kind];
  return (
    <span className={cn("flex h-3.5 w-3.5 shrink-0 items-center justify-center", className)} aria-hidden="true">
      {Icon ? <Icon className="h-3.5 w-3.5" color={MARK_COLORS[kind]} /> : <span className="h-3 w-1 rounded-[1px]" style={{ background: MARK_COLORS[kind] }} />}
    </span>
  );
}

/** A few marks spelled out, for the tooltips. */
export function MarkLines({ marks, timezone, glucoseAt }: { marks: ReadonlyArray<Mark>; timezone: TimezoneMode; glucoseAt?: (time: number) => number | null }) {
  const shown = marks.slice(0, 4);
  return (
    <div className="space-y-1.5 font-mono text-xs">
      {shown.map((m) => {
        const logged = m.row === "logged";
        const headline = logged ? m.amount : glucoseAt?.(m.time);
        const details = logged ? clockTime(m.time, timezone) : [alertHours(m, timezone), alertLength(m)].filter(Boolean).join(" · ");
        return (
          <div key={m.id} className="flex items-start gap-1.5">
            <MarkIcon kind={m.kind} className="mt-px" />
            <div className="min-w-0 break-words">
              <div>{m.label}{!logged && " alert"}{headline != null && <span className="font-semibold"> · {headline}{!logged && " mg/dL"}</span>}</div>
              <div className="text-muted-foreground">{details}</div>
              {m.acknowledged !== null && <div className="text-muted-foreground">{acknowledgedAfter(m)}</div>}
            </div>
          </div>
        );
      })}
      {marks.length > shown.length && <div className="text-muted-foreground">and {marks.length - shown.length} more</div>}
    </div>
  );
}

export interface LanePick {
  /** Where the mark pointed at is, in px from the chart's left edge. */
  x: number;
  /** That mark, then others from around the same time. */
  marks: Mark[];
}

interface ActivityLaneProps {
  activity: Activity;
  timezone: TimezoneMode;
  /** How far the alerts reach. They run an hour behind, so the lane stops there rather than look empty. */
  coveredTo: number;
  onPick: (pick: LanePick | null) => void;
  // Recharts adds these to anything drawn inside a chart.
  width?: number;
  xAxisMap?: Record<string, { scale: TimeScale }>;
  offset?: { left: number; top: number; width: number; height: number };
}

/**
 * Alerts and logged events under a chart, on its time axis. Drawn by Recharts,
 * inside its SVG, so the lane lines up at any width and is in the saved PNG.
 */
export function ActivityLane({ activity: { marks, alertsNote, eventsNote, why }, timezone, coveredTo, onPick, width: chartWidth, xAxisMap, offset }: ActivityLaneProps) {
  const [guide, setGuide] = useState<number | null>(null);
  // A finger leaves the details up. Touching anywhere else puts them away.
  useEffect(() => {
    if (guide === null) return;
    const clear = (e: globalThis.PointerEvent) => {
      if ((e.target as Element).closest?.("[data-lane]")) return;
      setGuide(null);
      onPick(null);
    };
    document.addEventListener("pointerdown", clear);
    return () => document.removeEventListener("pointerdown", clear);
  }, [guide, onPick]);

  const { left, top, width, height } = offset!;
  const { scale } = Object.values(xAxisMap!)[0]!;
  /** Where the chart's labelled time marks are. Their lines run on through the lane. */
  const lines = useMemo(() => timeMarks(scale, chartWidth!, timezone).filter((m) => m.label).map((m) => m.x), [scale, chartWidth, timezone]);
  const right = left + width;
  const laneTop = top + height;
  const x = (time: number) => Math.min(right, Math.max(left, scale(time)));
  const covered = Math.max(0, x(coveredTo) - left);
  const centre = (row: LaneRow) => laneTop + (LANE_ROWS.findIndex((r) => r.row === row) + 0.5) * ROW_PX;

  const pick = (e: PointerEvent<SVGRectElement>) => {
    const lane = e.currentTarget.getBoundingClientRect();
    const row = LANE_ROWS[Math.floor((e.clientY - lane.top) / ROW_PX)]?.row;
    const picked = pickMarks(marks, x, left + e.clientX - lane.left, row, e.pointerType === "mouse" ? 8 : 16);
    setGuide(picked.length ? x(picked[0]!.time) : null);
    onPick(picked.length ? { x: x(picked[0]!.time), marks: picked } : null);
  };

  return (
    <g data-lane="">
      {LANE_ROWS.map(({ row, label }) => {
        const mine = marks.filter((m) => m.row === row);
        const y = centre(row);
        const bars = row === "low" || row === "high";
        const icons = bars ? null : placeIcons(mine.map((m) => x(m.time)), ICON_PX, right);
        const loaded = !(row === "logged" ? eventsNote : alertsNote);
        const wide = (text: string) => text.length * CHAR_PX + 2 * WHY_PAD_PX;
        const words = !mine.length && loaded ? why.rows[row].find((text) => wide(text) <= covered) ?? why.rows[row].at(-1)! : null;
        /** The time lines leave words and notes clear, to keep them easy to read. */
        const linesFrom = !loaded ? Infinity : words ? left + wide(words) : left;
        return (
          <g key={row}>
            <rect x={left} y={y - ROW_PX / 2 + 1} width={covered} height={ROW_PX - 2} rx={2} fill="oklch(0.3 0.02 264)" fillOpacity={0.35} />
            <text x={left - 8} y={y} dy="0.32em" textAnchor="end" fill="oklch(0.58 0.02 264)" fontSize={10} fontFamily="Fira Code">{label}</text>
            {lines.map((at) => at >= linesFrom && <line key={at} x1={at} x2={at} y1={y - ROW_PX / 2} y2={y + ROW_PX / 2} stroke="oklch(0.3 0.02 264)" />)}
            {words && <text x={left + WHY_PAD_PX} y={y} dy="0.32em" fill="oklch(0.58 0.02 264)" fontSize={10} fontFamily="Fira Code">{words}</text>}
            {mine.map((m, i) => {
              const color = MARK_COLORS[m.kind];
              if (bars) {
                const tail = m.end === null ? 0 : x(m.end) - x(m.time);
                return (
                  <g key={m.id}>
                    {tail > 3 && <rect x={x(m.time)} y={y - 3} width={tail} height={6} rx={1} fill={color} fillOpacity={0.45} />}
                    <rect x={x(m.time)} y={m.kind === "urgentLow" ? y - 7 : y - 5} width={3} height={m.kind === "urgentLow" ? 14 : 10} rx={1} fill={color} />
                  </g>
                );
              }
              const Icon = icons && ICONS[m.kind];
              return Icon
                ? <Icon key={m.id} x={icons[i]! - ICON_PX / 2} y={y - ICON_PX / 2} width={ICON_PX} height={ICON_PX} color={color} strokeWidth={2.25} />
                : <rect key={m.id} x={x(m.time) - 1} y={y - 4} width={2.5} height={8} rx={1} fill={color} fillOpacity={0.8} />;
            })}
          </g>
        );
      })}
      {/* Each note sits over the rows it's about: the first three are alerts, the last is what was logged. */}
      {[
        { text: alertsNote, y: laneTop + 1.5 * ROW_PX },
        { text: eventsNote, y: centre("logged") },
      ].map(({ text, y }) => text && (
        <text key={y} x={left + width / 2} y={y} dy="0.32em" textAnchor="middle" fill="oklch(0.58 0.02 264)" fontSize={11} fontFamily="Fira Code">{text}</text>
      ))}
      {guide !== null && (
        <line className={NOT_IN_PNG} x1={guide} x2={guide} y1={top} y2={laneTop + LANE_PX} stroke="oklch(0.75 0.02 264)" strokeOpacity={0.7} pointerEvents="none" />
      )}
      <rect
        x={left} y={laneTop} width={width} height={LANE_PX} fill="transparent" style={{ touchAction: "pan-y" }}
        onPointerDown={pick}
        onPointerMove={pick}
        onPointerLeave={(e) => { if (e.pointerType === "mouse") { setGuide(null); onPick(null); } }}
      />
    </g>
  );
}

export interface LaneTipHandle { show: (pick: LanePick | null) => void }

/** The details of what's pointed at in the lane. It keeps its own state, so pointing doesn't redraw the chart. */
export function LaneTip({ ref, timezone, glucoseAt, bottom }: {
  ref: Ref<LaneTipHandle>;
  timezone: TimezoneMode;
  glucoseAt: (time: number) => number | null;
  /** How far above the chart's lower edge to sit, in px. */
  bottom: number;
}) {
  const [pick, setPick] = useState<LanePick | null>(null);
  useImperativeHandle(ref, () => ({ show: setPick }), []);
  if (!pick) return null;
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 w-64 max-w-full rounded-lg border border-border bg-[oklch(0.19_0.016_264)] px-3 py-2 shadow-lg"
      style={{ bottom, left: `clamp(0px, ${pick.x - 128}px, calc(100% - 16rem))` }}
    >
      <div className="mb-1 font-mono text-xs text-muted-foreground">{formatDayLabel(pick.marks[0]!.time, timezone)}</div>
      <MarkLines marks={pick.marks} timezone={timezone} glucoseAt={glucoseAt} />
    </div>
  );
}
