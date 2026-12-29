import { useMemo } from "react";
import type { TimezoneMode } from "../../../shared/const";
import { LABEL_PX, type timeMarks, type TimeScale } from "@/lib/timeMarks";

/** Room for the timeline's marks, with two lines of text. */
export const TIME_AXIS_PX = 42;

interface TimeAxisProps {
  /** Where the marks go and what they say: `timeMarks`, or `clockMarks` over one 24-hour clock. */
  marksFor: typeof timeMarks;
  timezone: TimezoneMode;
  /** Height of the lane between the plot and the labels, if there is one. It draws its own part of the lines. */
  lanePx?: number;
  // Recharts adds these to anything drawn inside a chart.
  width?: number;
  xAxisMap?: Record<string, { scale: TimeScale }>;
  offset?: { top: number; height: number };
}

/**
 * A chart's time marks: a line up the plot with a label under it, and small
 * marks between. Recharts' own axis can't have two kinds, and on the timeline
 * it only has a few, wherever they fall.
 */
export function TimeAxis({ marksFor, timezone, lanePx = 0, width, xAxisMap, offset }: TimeAxisProps) {
  const { scale } = Object.values(xAxisMap!)[0]!;
  // Recharts draws this again each time the mouse moves.
  const marks = useMemo(() => marksFor(scale, width!, timezone), [marksFor, scale, width, timezone]);
  const { top, height } = offset!;
  const end = top + height + lanePx;
  return (
    <g data-time-axis="">
      {marks.map(({ time, x, label }) =>
        label ? (
          <g key={time}>
            <line x1={x} x2={x} y1={top} y2={top + height} stroke="oklch(0.25 0.02 264)" strokeOpacity={0.5} strokeDasharray="3 3" />
            <line x1={x} x2={x} y1={end} y2={end + 6} stroke="oklch(0.45 0.02 264)" strokeOpacity={0.7} />
            {label.lines.map((text, i) => (
              <text key={i} x={label.x} y={end + 18 + i * 13} textAnchor="middle" fill="oklch(0.45 0.02 264)" fontSize={LABEL_PX} fontFamily="Fira Code">{text}</text>
            ))}
          </g>
        ) : (
          <line key={time} x1={x} x2={x} y1={end} y2={end + 4} stroke="oklch(0.45 0.02 264)" strokeOpacity={0.7} />
        )
      )}
    </g>
  );
}
