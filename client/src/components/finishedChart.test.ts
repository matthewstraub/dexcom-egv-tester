import { cloneElement, createElement, type ReactElement } from "react";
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
/** The size the last chart's container was given. */
let given: { width?: unknown; height?: unknown; aspect?: unknown };
vi.mock("@/hooks/useFinishableChart", () => ({ useFinishableChart: () => ({ box: null, animate, fit }) }));
vi.mock("recharts", async (original) => ({
  ...(await original<typeof import("recharts")>()),
  // The real one measures the page.
  ResponsiveContainer: ({ children, ...size }: { children: ReactElement<{ width: number; height: number }> }) => {
    given = size;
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
