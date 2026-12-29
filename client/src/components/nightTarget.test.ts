// The night is set on this clock, so its hours are the ones shown.
process.env.TZ = "America/Los_Angeles";

import { cloneElement, createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TARGETS_DEFAULT, type GlucoseTargets } from "../../../shared/const";
import { BAND_COLORS } from "@/lib/glucose";
import { summarizeGlucose } from "@/lib/glucoseStats";

let width = 900;
/** What the last chart drawn puts in its tooltip. */
let tooltip: (at: { active: boolean; payload: Array<{ payload: object }> }) => ReactNode;
vi.mock("@/hooks/useFinishableChart", () => ({ useFinishableChart: () => ({ box: null, animate: false, fit: {} }) }));
vi.mock("recharts", async (original) => ({
  ...(await original<typeof import("recharts")>()),
  // The real one measures the page.
  ResponsiveContainer: ({ children }: { children: ReactElement<any> }) => {
    tooltip = children.props.children.flat().find((part: ReactElement<any> | undefined) => part?.props?.content).props.content;
    return cloneElement(children, { width, height: 320 });
  },
}));
const { EgvChart } = await import("./EgvChart");
const { AverageDayChart } = await import("./AverageDayChart");
const { GlucoseStatsTable } = await import("./GlucoseStatsTable");
const { GlucoseSummaryCard } = await import("./GlucoseSummaryCard");
const { LiveGlucoseCard } = await import("./LiveGlucoseCard");

const NIGHT: GlucoseTargets = { day: { low: 80, high: 180 }, night: { low: 90, high: 150, from: 22, to: 6, timeZone: "America/Los_Angeles" } };
const HOUR = 3_600_000;
/** Midnight in Los Angeles. */
const MIDNIGHT = Date.UTC(2026, 9, 5, 7);

/** A reading every 15 minutes, 160 by day and 85 from 10 PM to 6 AM: in range by day, low at night. */
const readings = (days: number, from = MIDNIGHT) =>
  Array.from({ length: days * 96 + 1 }, (_, i) => {
    const time = from + (i * HOUR) / 4;
    const systemTime = new Date(time).toISOString();
    const hour = ((time - MIDNIGHT) / HOUR + 24) % 24;
    return {
      recordId: String(i), systemTime, displayTime: systemTime, value: hour >= 22 || hour < 6 ? 85 : 160, status: null, trend: "flat",
      trendRate: 0, unit: "mg/dL", rateUnit: "mg/dL/min", displayDevice: "iOS", transmitterGeneration: "g7",
    };
  });
const props = (records: ReturnType<typeof readings>, targets = NIGHT, yRange = { min: 40, max: 350 }) => ({ records, targets, yRange, timezone: "local" }) as const;
const timeline = (...args: Parameters<typeof props>) => renderToStaticMarkup(createElement(EgvChart, props(...args)));
const averageDay = (...args: Parameters<typeof props>) => renderToStaticMarkup(createElement(AverageDayChart, { ...props(...args), days: 4 }));

/** The plot's edges, read off the grid that Recharts draws. */
function plot(markup: string) {
  const line = (way: string, names: string[]) => {
    const [tag] = new RegExp(`(?<=recharts-cartesian-grid-${way}">)<line [^>]*>`).exec(markup)!;
    return names.map((name) => Number(new RegExp(` ${name}="([\\d.]+)"`).exec(tag)![1])) as [number, number];
  };
  const [left, right] = line("horizontal", ["x1", "x2"]);
  const [top, bottom] = line("vertical", ["y1", "y2"]).sort((a, b) => a - b) as [number, number];
  return { left, right, top, bottom, y: (value: number, { min, max } = { min: 40, max: 350 }) => bottom - ((value - min) / (max - min)) * (bottom - top) };
}
/** The corners of a shape inside the band's markup. */
const corners = (markup: string, shape: RegExp) =>
  Array.from(shape.exec(markup)![1]!.matchAll(/([\d.]+) ([\d.]+)/g), ([, x, y]) => [Number(x), Number(y)]);
const TARGET_SHAPE = /id="\w+-inRange"><path d="([^"]*)"/;

/** The target's corners as [hour, low limit, high limit]. */
function steps(markup: string, hours: number) {
  const { left, right, y } = plot(markup);
  const all = corners(markup, TARGET_SHAPE);
  const limit = (at: number) => [80, 90, 150, 180].find((value) => Math.abs(y(value) - at) < 0.01);
  // Along the top to the right, then back along the bottom.
  return all.slice(0, all.length / 2).map(([x, high], i) => {
    const [below, low] = all[all.length - 1 - i]!;
    expect(below).toBe(x);
    return [Math.round(((x! - left) / (right - left)) * hours * 100) / 100, limit(low!), limit(high!)];
  });
}

describe("the target band, when the night has its own", () => {
  it("steps to the night's target and back on the hour, on both charts", () => {
    const oneDay = [[0, 90, 150], [6, 90, 150], [6, 80, 180], [22, 80, 180], [22, 90, 150], [24, 90, 150]];
    expect(steps(timeline(readings(1)), 24)).toEqual(oneDay);
    expect(steps(averageDay(readings(4)), 24)).toEqual(oneDay);
  });

  it("clips every fill to a shape that's there, so its colour changes where the band does", () => {
    for (const [markup, zones] of [[timeline(readings(1)), ["high", "low"]], [averageDay(readings(4)), ["high", "inRange", "low", "high", "inRange", "low"]]] as const) {
      const clips = Array.from(markup.matchAll(/<path [^>]*recharts-area-area[^>]*>/g), ([tag]) => /clip-path="url\(#(\w+-\w+)\)"/.exec(tag)![1]!);
      expect(clips.map((id) => id.split("-")[1])).toEqual(zones);
      for (const id of clips) expect(markup).toContain(`<clipPath id="${id}">`);
    }
  });

  it("fills highs down from the line and lows up from it", () => {
    const markup = timeline(readings(1));
    const { top, bottom } = plot(markup);
    const heights = Array.from(markup.matchAll(/recharts-area-area" d="([^"]*)"/g), ([, d]) => Array.from(d!.matchAll(/[\d.]+,([\d.]+)/g), ([, y]) => Number(y)));
    const [highs, lows] = heights as [number[], number[]];
    expect([Math.max(...highs), Math.min(...lows)]).toEqual([bottom, top]);
    expect(Math.min(...highs)).toBeGreaterThan(top);
    expect(Math.max(...lows)).toBeLessThan(bottom);
  });

  it("says what the colours mean without naming one limit", () => {
    const words = (targets: GlucoseTargets) => averageDay(readings(4), targets).match(/(Above|Below) \w+/g);
    expect(words(NIGHT)).toEqual(["Above target", "Below target"]);
    expect(words(TARGETS_DEFAULT)).toEqual(["Above 180", "Below 80"]);
  });

  /** How many nights are shaded, and how many lines go straight across. */
  const drawn = (markup: string) => {
    const band = markup.slice(markup.indexOf("<g data-target"));
    return { nights: band.match(/fill="oklch\(0\.62 0\.09 275\)"/g)?.length ?? 0, moons: band.match(/lucide-moon/g)?.length ?? 0, across: band.match(/<path d="M[\d.]+ [\d.]+H[\d.]+" /g)?.length ?? 0 };
  };

  it("draws both targets' limits straight across where the nights would be too thin to see", () => {
    expect(drawn(timeline(readings(1)))).toEqual({ nights: 2, moons: 2, across: 0 });
    expect(drawn(timeline(readings(30)))).toEqual({ nights: 31, moons: 0, across: 0 });
    width = 390;
    expect(drawn(timeline(readings(30)))).toEqual({ nights: 0, moons: 0, across: 4 });
    // A range that only just reaches into a night isn't crowded.
    expect(drawn(timeline(readings(1, MIDNIGHT + 6 * HOUR).slice(0, 66)))).toMatchObject({ nights: 1, across: 0 });
    width = 900;
  });

  it("keeps to the plot, whatever it holds", () => {
    const single = timeline(readings(1).slice(50, 51), TARGETS_DEFAULT);
    const { left, right } = plot(single);
    expect(corners(single, TARGET_SHAPE).map(([x]) => x)).toEqual([left, right, right, left]);

    // The low limit is below this range, so the band has to be cut off at the plot's edge.
    const narrow = { min: 100, max: 300 };
    const cut = timeline(readings(1).filter((r) => r.value > 100), TARGETS_DEFAULT, narrow);
    const { y } = plot(cut);
    const [, id] = /<g data-target="" clip-path="url\(#(\w+-plot)\)">/.exec(cut)!;
    const [, top, height] = new RegExp(`id="${id}"><rect x="[\\d.]+" y="([\\d.]+)" width="[\\d.]+" height="([\\d.]+)"`).exec(cut)!.map(Number) as [number, number, number];
    expect([top, top + height]).toEqual([y(300, narrow) - 1, y(100, narrow) + 1]);
  });
});

describe("a reading's colour, when the night has its own target", () => {
  const colour = (element: ReactNode) => /font-(?:semi)?bold[^>]* style="color:([^"]*)"/.exec(renderToStaticMarkup(element))![1];
  const inTooltip = (payload: object) => colour(tooltip({ active: true, payload: [{ payload }] }));
  const { high, inRange } = BAND_COLORS;

  it("goes by the target at its own time in both tooltips and on the live card", () => {
    const time = (hour: number) => MIDNIGHT + hour * HOUR;
    const systemTime = (hour: number) => new Date(time(hour)).toISOString();
    // 160 is above the night's target and inside the day's.
    timeline(readings(1));
    const onTimeline = (hour: number) => inTooltip({ time: time(hour), glucose: 160, systemTime: systemTime(hour), source: "official", trend: "flat", trendRate: 0 });
    expect([3, 5.99, 6, 15, 22].map(onTimeline)).toEqual([high, high, inRange, inRange, high]);
    averageDay(readings(4));
    const onAverage = (hour: number) => inTooltip({ minute: hour * 60, median: 160, middleHalf: [150, 170], nineInTen: [140, 180], count: 4 });
    expect([0, 5.75, 6, 21.75, 22, 24].map(onAverage)).toEqual([high, high, inRange, inRange, high, high]);
    const live = (hour: number) => colour(createElement(LiveGlucoseCard, {
      data: { configured: true, readings: [{ value: 160, systemTime: systemTime(hour), trend: "flat" }] } as any, isLoading: false, timezone: "local", targets: NIGHT,
    }));
    expect([3, 15].map(live)).toEqual([high, inRange]);
    // The live reading can arrive before the targets do. Any colour then could be wrong.
    expect(renderToStaticMarkup(createElement(LiveGlucoseCard, {
      data: { configured: true, readings: [{ value: 160, systemTime: systemTime(3), trend: "flat" }] } as any, isLoading: false, timezone: "local", targets: null,
    }))).not.toMatch(/style="color/);
  });

  it("goes by the day's target for the average, which covers both", () => {
    const records = readings(1);
    const window = { start: records[0]!.systemTime, end: records.at(-1)!.systemTime };
    const average = (day: GlucoseTargets["day"]) => {
      const targets = { ...NIGHT, day };
      return colour(createElement(GlucoseSummaryCard, { targets, summary: summarizeGlucose(records, window, targets) }));
    };
    expect([average({ low: 80, high: 180 }), average({ low: 80, high: 120 })]).toEqual([inRange, high]); // it's 135
  });
});

describe("the numbers, when the night has its own target", () => {
  const text = (element: ReactElement) => renderToStaticMarkup(element).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  const summary = (records: ReturnType<typeof readings>, targets: GlucoseTargets) =>
    text(createElement(GlucoseSummaryCard, { targets, summary: summarizeGlucose(records, { start: records[0]!.systemTime, end: records.at(-1)!.systemTime }, targets) }));

  it("adds a line each for day and night to the summary, and only then", () => {
    const both = summary(readings(1), NIGHT);
    expect(both).toMatch(/Day 80–180 6 AM–10 PM P[SD]T 100% Night 90–150 10 PM–6 AM P[SD]T 0%/);
    expect(both).toContain("by the target at the time");
    expect(both).not.toMatch(/54–|–250/);
    expect(summary(readings(1).slice(40, 60), NIGHT)).toMatch(/Night 90–150 10 PM–6 AM P[SD]T no readings/);
    const one = summary(readings(1), TARGETS_DEFAULT);
    expect(one).toContain("in range is 80–180 mg/dL");
    expect(one).toContain("Low 54–79");
    expect(one).not.toContain("Night");
  });

  it("marks the night's hours in the table and says what both targets are", () => {
    const table = (targets: GlucoseTargets) => createElement(GlucoseStatsTable, { records: readings(3), timezone: "local", targets, by: "hour" } as const);
    const rows = renderToStaticMarkup(table(NIGHT)).match(/<tr .*?<\/tr>/gs)!.slice(1, 25);
    const hours = (test: (row: string) => boolean) => rows.flatMap((row, hour) => (test(row) ? [hour] : []));
    const nightHours = [0, 1, 2, 3, 4, 5, 22, 23];
    expect(hours((row) => row.includes("night target"))).toEqual(nightHours);
    // 85 is below the night's target, though inside the day's.
    expect(hours((row) => />0%<.*>100%<.*>0%</s.test(row))).toEqual(nightHours);
    expect(text(table(NIGHT))).toMatch(/Target 80–180, 90–150 from 10 PM–6 AM P[SD]T/);
    expect(text(table(NIGHT))).toContain("In range Low High Average");
    expect(text(table(TARGETS_DEFAULT))).toContain("In range 80–180 Low &lt;80 High &gt;180");
    expect(text(table(TARGETS_DEFAULT))).not.toContain("Target 80");
  });
});
