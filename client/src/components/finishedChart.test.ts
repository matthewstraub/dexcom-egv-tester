import { Children, cloneElement, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Activity, Mark } from "@/lib/activity";
import { TARGETS_DEFAULT } from "../../../shared/const";
import { TOUCH_MARKS } from "@/lib/export";
import { whyEmpty } from "@/lib/whyEmpty";

// Recharts animates by default only where it finds a browser. With this it does
// here too, so a series that ignores `animate` can't pass for a finished one.
vi.stubGlobal("window", { document: { createElement: () => ({}) }, setTimeout });
// The average day has a line at the current time, which mustn't move between two drawings.
vi.setSystemTime(Date.UTC(2026, 9, 5, 15, 32));

let animate: boolean;
let touched = false;
let width = 900;
let fit: object = {};
/** What the last chart said it is, on paper. */
let caption = "";
/** The keys of the last chart's parts. */
let keys: string[] = [];
/** The size the last chart's container was given. */
let given: { width?: unknown; height?: unknown; aspect?: unknown };
vi.mock("@/hooks/useFinishableChart", () => ({ useFinishableChart: (_: unknown, __: unknown, about: { caption: string }) => ((caption = about.caption), { box: null, animate, fit }) }));
vi.mock("recharts", async (original) => ({
  ...(await original<typeof import("recharts")>()),
  // The real one measures the page.
  ResponsiveContainer: ({ children, ...size }: { children: ReactElement<{ width: number; height: number; children?: ReactNode }> }) => {
    given = size;
    keys = [];
    Children.forEach(children.props.children, (part) => { if (isValidElement(part) && part.key !== null) keys.push(part.key); });
    const chart = cloneElement(children, { width, height: 320 });
    return touched ? withFingerOn(chart) : chart;
  },
}));
/** The same chart as a finger leaves it. Recharts keeps that in its own state, which only a real touch sets. */
function withFingerOn(chart: ReactElement<any, any>) {
  const { type: Chart, props } = chart.type.render(chart.props, null);
  class Touched extends Chart {
    static getDerivedStateFromProps(next: unknown, state: unknown) {
      const at = { isTooltipActive: true, activeTooltipIndex: 40, activeCoordinate: { x: 300, y: 100 }, activePayload: [] };
      return { ...Chart.getDerivedStateFromProps(next, state), ...at };
    }
  }
  return createElement(Touched as any, props);
}
const { EgvChart } = await import("./EgvChart");
const { AverageDayChart } = await import("./AverageDayChart");
const { CompareChart } = await import("./CompareView");
const { EachDayChart } = await import("./EachDayChart");

/** Four days of highs and lows, the last three hours of them live. */
const records = Array.from({ length: 384 }, (_, i) => {
  const systemTime = new Date(Date.UTC(2026, 9, 1, 0, i * 15)).toISOString();
  return {
    recordId: String(i), systemTime, displayTime: systemTime, value: 140 + Math.round(90 * Math.sin(i / 9)),
    status: null, trend: "flat", trendRate: 0, unit: "mg/dL", rateUnit: "mg/dL/min", displayDevice: "iOS",
    transmitterGeneration: "g7", source: i < 372 ? ("official" as const) : ("share" as const),
  };
});
const props = { records, timezone: "utc", targets: TARGETS_DEFAULT, yRange: { min: 40, max: 350 } } as const;
const timeline = createElement(EgvChart, props);
const averageDay = createElement(AverageDayChart, { ...props, days: 4 });
const twoPeriods = createElement(CompareChart, { ...props, before: records.slice(0, 192), now: records.slice(192), frames: [], names: { before: "Oct 1–3", now: "Oct 3–5" } });

/** What of a chart is still being drawn in, and how its lines are dashed. */
function draw(chart: ReactElement, animating: boolean) {
  animate = animating;
  const markup = renderToStaticMarkup(chart);
  const dashes = (name: string) =>
    Array.from(markup.matchAll(new RegExp(`<\\w+ [^>]*class="[^"]*${name}[^>]*>`, "g")), ([tag]) =>
      /stroke-dasharray="([^"]*)"/.exec(tag)?.[1] ?? "solid"
    );
  return {
    clippedAreas: markup.match(/<clipPath id="animationClipPath/g)?.length ?? 0,
    lines: dashes("recharts-line-curve"),
    limits: Array.from(new Set(dashes("recharts-reference-line-line"))),
  };
}

describe("a chart that has been told to finish, as the PNG export does", () => {
  it("shows the whole timeline, with the live readings and the limits still dashed", () => {
    expect(draw(timeline, true)).toEqual({ clippedAreas: 2, lines: ["0px 0px", "0px, 0px"], limits: ["4 4"] });
    expect(draw(timeline, false)).toEqual({ clippedAreas: 0, lines: ["solid", "5 4"], limits: ["4 4"] });
  });

  it("shows the whole average day, with the limits still dashed", () => {
    expect(draw(averageDay, true)).toEqual({ clippedAreas: 6, lines: ["0px 0px"], limits: ["4 4"] });
    expect(draw(averageDay, false)).toEqual({ clippedAreas: 0, lines: ["solid"], limits: ["4 4"] });
  });

  it("shows each day at once, so there's nothing to finish", () => {
    const eachDay = createElement(EachDayChart, props);
    expect(draw(eachDay, true)).toEqual({ clippedAreas: 0, lines: ["solid"], limits: ["4 4"] });
    expect(draw(eachDay, false)).toEqual(draw(eachDay, true));
  });

  it("shows both of two periods whole, with the earlier one and the limits still dashed", () => {
    expect(draw(twoPeriods, true)).toEqual({ clippedAreas: 2, lines: ["0px, 0px", "0px 0px"], limits: ["4 4"] });
    expect(draw(twoPeriods, false)).toEqual({ clippedAreas: 0, lines: ["5 4", "solid"], limits: ["4 4"] });
  });
});

describe("a chart for a page of paper", () => {
  it.each([["timeline", timeline], ["average day", averageDay], ["each day", createElement(EachDayChart, props)], ["comparison", twoPeriods]])("is drawn at the size it's asked for: %s", (_, chart) => {
    fit = { width: 782, aspect: 1.7 };
    draw(chart, false);
    expect(given).toEqual(fit);
    fit = {};
  });

  it.each([["timeline", timeline], ["average day", averageDay], ["each day", createElement(EachDayChart, props)], ["comparison", twoPeriods]])("has a caption that makes sense in black and white: %s", (_, chart) => {
    draw(chart, false);
    expect(caption).toMatch(/\w+: \w+/);
    // A colour can be named beside what it stands for, but not instead of it.
    expect(caption.replace(/\(\w+\)/g, "")).not.toMatch(/green|amber|red\b|teal|blue|white/i);
  });
});

describe("the hours under a chart over one 24-hour clock", () => {
  /** Which hours have a line up the plot and one under it, which have a name, and which only a small mark. And how much room they have. */
  function hours(chart: ReactElement, chartWidth: number) {
    [animate, width] = [false, chartWidth];
    const markup = renderToStaticMarkup(chart);
    width = 900;
    // Where the plot is, by the lines and the axis that Recharts draws for glucose.
    const [, left, right] = /recharts-cartesian-grid-horizontal"><line [^>]*?x1="([\d.]+)"[^>]*?x2="([\d.]+)"/.exec(markup)!.map(Number) as [number, number, number];
    const [, top, bottom] = /recharts-yAxis.*?<line [^>]*?y1="([\d.]+)"[^>]*?y2="([\d.]+)"/s.exec(markup)!.map(Number) as [number, number, number];
    const hour = (x: string) => Number((((Number(x) - left) / (right - left)) * 24).toFixed(6));
    // They're under everything that's drawn after the target.
    const marks = markup.slice(markup.indexOf("<g data-time-axis"), markup.indexOf("<g data-target"));
    const lines = Array.from(marks.matchAll(/<line x1="([\d.]+)" x2="\1" y1="([\d.]+)" y2="([\d.]+)"/g), ([, x, from, to]) => ({ at: hour(x!), from: Number(from), to: Number(to) }));
    const spanning = (from: number, to: number) => lines.filter((line) => line.from === from && line.to === to).map(({ at }) => at);
    return {
      room: 320 - bottom, lines: lines.length, up: spanning(top, bottom), under: spanning(bottom, bottom + 6), small: spanning(bottom, bottom + 4),
      names: Array.from(marks.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>([^<]*)</g), ([, x, y, text]) => [hour(x!), Number(y) - bottom, text]),
      byRecharts: /recharts-xAxis(?:(?!recharts-yAxis).)*/s.exec(markup)![0].match(/<text|axis-tick-line|<line (?![^>]*axis-line)/g) ?? markup.match(/recharts-cartesian-grid-vertical/g),
    };
  }

  it.each([["average day", averageDay], ["each day", createElement(EachDayChart, props)], ["comparison", twoPeriods]])("are the even ones, all with a name on a computer and some on a phone: %s", (_, chart) => {
    const even = Array.from({ length: 13 }, (_, i) => i * 2);
    const name = (hour: number) => [hour, 18, `${String(hour % 24).padStart(2, "0")}:00`];
    // Recharts gives React the parts of all its lists together, with the keys they have in their own.
    draw(chart, false);
    expect(keys.length).toBeGreaterThan(3);
    expect(new Set(keys).size).toBe(keys.length);
    expect(hours(chart, 900)).toEqual({ room: 30, lines: 26, up: even, under: even, small: [], names: even.map(name), byRecharts: null });
    const quarters = [0, 6, 12, 18, 24];
    expect(hours(chart, 300)).toEqual({ room: 30, lines: 18, up: quarters, under: quarters, small: even.filter((hour) => hour % 6), names: quarters.map(name), byRecharts: null });
  });
});

describe("the lane under the timeline", () => {
  const [start, end] = [records[0]!, records.at(-1)!].map((r) => Date.parse(r.systemTime)) as [number, number];
  const at = (share: number) => start + share * (end - start);
  const mark = (more: Partial<Mark>): Mark => ({ id: "low", kind: "low", row: "low", label: "Low", time: at(0.25), end: at(0.5), acknowledged: null, amount: null, value: null, ...more });
  const drawn = (marks?: Mark[], notes: Pick<Activity, "alertsNote" | "eventsNote"> = {}) => {
    animate = false;
    const activity = marks && { marks, ...notes, glucoseAt: () => null, why: whyEmpty([], records) };
    return renderToStaticMarkup(createElement(EgvChart, { ...props, activity }));
  };

  // Recharts places the lane and tells it where its axis is, so an update could move it or leave it out.
  it("puts everything at its time on the chart's own axis, as far as the official readings go", () => {
    const markup = drawn([mark({}), mark({ id: "dose", kind: "fastInsulin", row: "logged", time: at(0.75), end: null })]);
    const level = /recharts-cartesian-grid-horizontal.*?<line [^>]*>/s.exec(markup)![0];
    const [left, right] = ["x1", "x2"].map((name) => Number(new RegExp(` ${name}="([\\d.]+)"`).exec(level)![1])) as [number, number];
    const lane = markup.slice(markup.indexOf("<g data-lane"));
    const found = (pattern: RegExp) => Array.from(lane.matchAll(pattern), ([, x, width]) => [Number(x), Number(width)]);
    const x = (share: number) => left + share * (right - left);
    const [bar] = found(/<rect x="([\d.]+)" y="[\d.]+" width="(3)"/g);
    const [tail] = found(/<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)" height="6"/g);
    const [icon] = found(/<svg [^>]*width="(14)"[^>]* x="([\d.]+)"/g).map(([size, from]) => from! + size! / 2);
    const [backdrop] = found(/<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)" height="14" rx="2"/g);
    expect(bar![0]).toBeCloseTo(x(0.25), 3);
    expect(tail![0]! + tail![1]!).toBeCloseTo(x(0.5), 3);
    expect(icon).toBeCloseTo(x(0.75), 3);
    expect(backdrop![0]! + backdrop![1]!).toBeCloseTo(x(371 / 383), 3);
  });

  // Recharts tells the time marks where its axis is too.
  it("has the chart's time marks run on through it, but for where it has words", () => {
    width = 400;
    const markup = drawn([mark({})]);
    const [axis, lane] = markup.split("<g data-time-axis")[1]!.split("<g data-lane") as [string, string];
    /** Where the days start on this chart, whose plot is 330px wide and begins at 60. */
    const days = [0, 96, 192, 288].map((reading) => 60 + (330 * reading) / 383);
    const lines = (part: string) => Array.from(part.matchAll(/<line x1="([\d.]+)" x2="\1" y1="([\d.]+)"/g), ([, x, y]) => ({ day: days.findIndex((at) => Math.abs(at - Number(x)) < 0.001), y: Number(y) }));
    const from = (y: number) => lines(axis).filter((line) => line.y === y).map(({ day }) => day);
    const [plotTop, laneEnd] = [10, 320 - 42];
    expect(from(plotTop)).toEqual([0, 1, 2, 3]);
    expect(from(laneEnd)).toEqual([0, 1, 2, 3]);
    // The first row has an alert. "No high alerts" and "No other alerts" reach past the second day's start, and "Nothing logged in the Dexcom app" past the third's.
    expect([0, 1, 2, 3].map((row) => lines(lane).filter(({ y }) => y === laneEnd - 64 + 16 * row).map(({ day }) => day))).toEqual([[0, 1, 2, 3], [2, 3], [2, 3], [3]]);
    const labels = Array.from(axis.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>([^<]*)</g), ([, x, y, text]) => [days.findIndex((at) => Math.abs(at - Number(x)) < 0.001), Number(y) - laneEnd, text]);
    expect(labels).toEqual([[0, 18, "Thu"], [0, 31, "Oct 1"], [1, 18, "Fri"], [1, 31, "Oct 2"], [2, 18, "Sat"], [2, 31, "Oct 3"], [3, 18, "Sun"], [3, 31, "Oct 4"]]);
    // A note says why there's nothing to see in the rows it's over.
    const loading = drawn([], { alertsNote: "Not loaded" }).split("<g data-lane")[1]!;
    expect(new Set(lines(loading).map(({ y }) => y))).toEqual(new Set([laneEnd - 16]));
    // Recharts draws none of its own.
    expect(markup).not.toContain("recharts-cartesian-grid-vertical");
    expect(/recharts-xAxis(?:(?!recharts-yAxis).)*/s.exec(markup)![0]).not.toContain("<text");
    width = 900;
  });

  it("has the small time marks under it only, and the last label whole", () => {
    animate = false;
    width = 300;
    const activity = { marks: [mark({})], glucoseAt: () => null, why: whyEmpty([], records) };
    // A day from midnight to midnight, with 230px for its plot.
    const markup = renderToStaticMarkup(createElement(EgvChart, { ...props, records: records.slice(0, 97), activity }));
    const [axis, lane] = markup.split("<g data-time-axis")[1]!.split("<g data-lane") as [string, string];
    const at = (part: string, y1: number, y2: number) => Array.from(part.matchAll(new RegExp(`<line x1="([\\d.]+)" x2="\\1" y1="${y1}" y2="${y2}"`, "g")), ([, x]) => Math.round(((Number(x) - 60) / 230) * 24));
    const [named, small] = [at(axis, 278, 284), at(axis, 278, 282)];
    expect([...named, ...small].sort((a, b) => a - b)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24]);
    expect(small.length).toBeGreaterThan(5);
    expect(at(lane, 214, 230)).toEqual(named);
    const [, x, text] = Array.from(axis.matchAll(/<text x="([\d.]+)"[^>]*>([^<]*)</g)).at(-1)!;
    expect(text).toBe("Oct 2");
    expect(Number(x)).toBeCloseTo(300 - (5 * 6.6) / 2, 5);
    width = 900;
  });

  /** What the lane says in its rows, without their names. */
  const said = (markup: string) => Array.from(markup.slice(markup.indexOf("<g data-lane")).matchAll(/<text [^>]*>(\w+ [^<]*)<\/text>/g), ([, words]) => words);

  it("says why in the rows that are empty, and only in those, as fully as there's room for", () => {
    expect(said(drawn([mark({})]))).toEqual(["No high alerts", "No other alerts", "Nothing logged in the Dexcom app"]);
    for (width of [260, 150]) expect(said(drawn([mark({})]))).toEqual(["No high alerts", "No other alerts", "Nothing logged"]);
    width = 900;
  });

  it("doesn't say there were none of what it couldn't load", () => {
    expect(said(drawn([], { alertsNote: "Not loaded" }))).toEqual(["Nothing logged in the Dexcom app", "Not loaded"]);
    expect(said(drawn([], { eventsNote: "Not loaded" }))).toEqual(["No low alerts", "No high alerts", "No other alerts", "Not loaded"]);
  });

  it("isn't there without alerts to show", () => {
    expect(drawn()).not.toContain("data-lane");
  });
});

describe("a chart that has been touched", () => {
  const svg = (chart: ReactElement, finger: boolean) => {
    animate = false;
    touched = finger;
    // Recharts numbers each chart it draws.
    return /<svg.*<\/svg>/s.exec(renderToStaticMarkup(chart))![0].replace(/recharts\d+-/g, "");
  };
  /** What's left of some markup when a list of classes is taken out, as the export does. */
  const without = (markup: string, classes: string) =>
    classes.split(", ").reduce(
      (left, name) => left.replace(new RegExp(`<(\\w+) [^>]*class="[^"]*${name.slice(1)}"[^>]*>.*?</\\1>`, "g"), ""),
      markup
    );

  // The names in TOUCH_MARKS are Recharts' own, so an update could change them.
  it.each([["timeline", timeline], ["average day", averageDay], ["comparison", twoPeriods]])("shows nothing new on the %s but the marks the PNG leaves out", (_, chart) => {
    expect(svg(chart, true)).not.toBe(svg(chart, false));
    expect(without(svg(chart, true), TOUCH_MARKS)).toBe(svg(chart, false));
  });
});
