import { cloneElement, createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TOUCH_MARKS } from "@/lib/export";

// Recharts animates by default only where it finds a browser. With this it does
// here too, so a series that ignores `animate` can't pass for a finished one.
vi.stubGlobal("window", { document: { createElement: () => ({}) }, setTimeout });
// The average day has a line at the current time, which mustn't move between two drawings.
vi.setSystemTime(Date.UTC(2026, 9, 5, 15, 32));

let animate: boolean;
let touched = false;
vi.mock("@/hooks/useFinishableChart", () => ({ useFinishableChart: () => ({ box: null, animate }) }));
vi.mock("recharts", async (original) => ({
  ...(await original<typeof import("recharts")>()),
  // The real one measures the page.
  ResponsiveContainer: ({ children }: { children: ReactElement<{ width: number; height: number }> }) => {
    const chart = cloneElement(children, { width: 900, height: 320 });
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

/** Four days of highs and lows, the last three hours of them live. */
const records = Array.from({ length: 384 }, (_, i) => {
  const systemTime = new Date(Date.UTC(2026, 9, 1, 0, i * 15)).toISOString();
  return {
    recordId: String(i), systemTime, displayTime: systemTime, value: 140 + Math.round(90 * Math.sin(i / 9)),
    status: null, trend: "flat", trendRate: 0, unit: "mg/dL", rateUnit: "mg/dL/min", displayDevice: "iOS",
    transmitterGeneration: "g7", source: i < 372 ? ("official" as const) : ("share" as const),
  };
});
const props = { records, timezone: "utc", yRange: { min: 40, max: 350 } } as const;
const timeline = createElement(EgvChart, props);
const averageDay = createElement(AverageDayChart, { ...props, days: 4 });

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
    expect(draw(averageDay, true)).toEqual({ clippedAreas: 2, lines: ["0px 0px"], limits: ["4 4"] });
    expect(draw(averageDay, false)).toEqual({ clippedAreas: 0, lines: ["solid"], limits: ["4 4"] });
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
  it.each([["timeline", timeline], ["average day", averageDay]])("shows nothing new on the %s but the marks the PNG leaves out", (_, chart) => {
    expect(svg(chart, true)).not.toBe(svg(chart, false));
    expect(without(svg(chart, true), TOUCH_MARKS)).toBe(svg(chart, false));
  });
});
