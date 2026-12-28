/**
 * What the charts over one 24-hour clock have in common. These are functions that
 * return Recharts' own parts, not components: it only sees the ones that sit
 * directly in a chart, and draws nothing for one inside a component.
 */
import { CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";
import type { TimezoneMode } from "../../../shared/const";
import { NOT_IN_PNG } from "@/lib/export";
import { BAND_COLORS, GLUCOSE_LIMITS } from "@/lib/glucose";
import { formatHour, formatTimeOfDay } from "@/lib/timezone";

/** The timeline's teal while in range, and the colours of high and low readings beyond the limits. */
export const ZONE_COLORS = { high: BAND_COLORS.high, inRange: "oklch(0.72 0.15 180)", low: BAND_COLORS.low } as const;
/** Near-white, so the median stands out from every shade and line it crosses. */
export const MEDIAN = "oklch(0.88 0.01 264)";
const NOW = "oklch(0.75 0.02 264)";

const EVERY_THREE_HOURS = Array.from({ length: 9 }, (_, i) => i * 180);

/** The top margin holds the "Now" label. The right one fits half of the closing "12 AM"; without it, Recharts drops most of the labels. */
export const CLOCK_MARGIN = { top: 20, right: 22, left: 0, bottom: 0 };

export const clockGrid = () => (
  <CartesianGrid
    strokeDasharray="3 3"
    stroke="oklch(0.25 0.02 264)"
    strokeOpacity={0.5}
    // Left to itself, Recharts spaces these by the labels' width in another font, so they can miss the hours shown.
    verticalCoordinatesGenerator={({ offset }) => EVERY_THREE_HOURS.map((minute) => offset.left! + (offset.width! * minute) / 1440)}
  />
);

export const veryLowLine = () => <ReferenceLine y={GLUCOSE_LIMITS.veryLow} stroke={BAND_COLORS.low} strokeDasharray="4 4" strokeOpacity={0.4} />;

/** The hours along the bottom, and glucose up the side. */
export const clockAxes = (timezone: TimezoneMode, { domain, ticks }: { domain: [number, number]; ticks: number[] }) => [
  <XAxis
    key="hours"
    dataKey="minute"
    type="number"
    domain={[0, 1440]}
    ticks={EVERY_THREE_HOURS}
    interval="equidistantPreserveStart"
    tickFormatter={(minute) => formatHour(minute / 60, timezone)}
    stroke="oklch(0.45 0.02 264)"
    tick={{ fontSize: 11, fontFamily: "Fira Code" }}
    height={30}
  />,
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
