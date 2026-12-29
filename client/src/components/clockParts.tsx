/**
 * What the charts over one 24-hour clock have in common. These are functions that
 * return Recharts' own parts, not components: it only sees the ones that sit
 * directly in a chart, and draws nothing for one inside a component.
 */
import { CartesianGrid, Customized, ReferenceLine, XAxis, YAxis } from "recharts";
import type { TimezoneMode } from "../../../shared/const";
import { TimeAxis } from "@/components/TimeAxis";
import { NOT_IN_PNG } from "@/lib/export";
import { BAND_COLORS, GLUCOSE_LIMITS } from "@/lib/glucose";
import { clockMarks } from "@/lib/timeMarks";
import { formatTimeOfDay } from "@/lib/timezone";

/** The timeline's teal while in range, and the colours of high and low readings beyond the limits. */
export const ZONE_COLORS = { high: BAND_COLORS.high, inRange: "oklch(0.72 0.15 180)", low: BAND_COLORS.low } as const;
/** Near-white, so the median stands out from every shade and line it crosses. */
export const MEDIAN = "oklch(0.88 0.01 264)";
const NOW = "oklch(0.75 0.02 264)";

/** The top margin holds the "Now" label, and the right one half of the closing "12 AM". */
export const CLOCK_MARGIN = { top: 20, right: 22, left: 0, bottom: 0 };

/** Lines at the glucose levels, and at the hours with their names. No key here can be in `clockAxes` too: Recharts puts all the parts in one list. */
export const clockGrid = (timezone: TimezoneMode) => [
  <CartesianGrid key="levels" vertical={false} strokeDasharray="3 3" stroke="oklch(0.25 0.02 264)" strokeOpacity={0.5} />,
  <Customized key="hours" component={TimeAxis} marksFor={clockMarks} timezone={timezone} />,
];

export const veryLowLine = () => <ReferenceLine y={GLUCOSE_LIMITS.veryLow} stroke={BAND_COLORS.low} strokeDasharray="4 4" strokeOpacity={0.4} />;

/** The clock along the bottom, whose hours `clockGrid` has, and glucose up the side. */
export const clockAxes = ({ domain, ticks }: { domain: [number, number]; ticks: number[] }) => [
  <XAxis key="clock" dataKey="minute" type="number" domain={[0, 1440]} stroke="oklch(0.45 0.02 264)" tick={false} tickLine={false} height={30} />,
  <YAxis key="glucose" domain={domain} ticks={ticks} stroke="oklch(0.45 0.02 264)" tick={{ fontSize: 11, fontFamily: "Fira Code" }} />,
];

/** A line at the current time of day, in minutes after midnight on the clock being shown. */
export const nowLine = (now: number, timezone: TimezoneMode) => (
  <ReferenceLine
    x={now}
    stroke={NOW}
    strokeDasharray="4 4"
    className={NOT_IN_PNG}
    label={({ viewBox }) => (
      // Centred over the line, except where a phone has no room for that beside the axis numbers or the right edge.
      <text
        x={viewBox.x}
        y={viewBox.y - 6}
        textAnchor={now < 360 ? "start" : now > 1260 ? "end" : "middle"}
        fill={NOW}
        fontSize={11}
        fontFamily="Fira Code"
      >
        Now {formatTimeOfDay(now, timezone)}
      </text>
    )}
  />
);
