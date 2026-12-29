// Days are the ones on this clock.
process.env.TZ = "America/Los_Angeles";

import { Children, cloneElement, createElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TARGETS_DEFAULT } from "../../../shared/const";
import { NOT_IN_PNG } from "@/lib/export";
import { findPatterns } from "@/lib/patterns";
import { describePatterns, type Spotlight } from "@/lib/patternWords";
import { PatternsCard } from "./PatternsCard";
import { PATTERN_COLORS } from "./SpotlightFrames";

let width = 900;
/** What the last chart drawn is made of, in order. */
let parts: string[] = [];
vi.mock("@/hooks/useFinishableChart", () => ({ useFinishableChart: () => ({ box: null, animate: false, fit: {} }) }));
vi.mock("recharts", async (original) => ({
  ...(await original<typeof import("recharts")>()),
  // The real one measures the page.
  ResponsiveContainer: ({ children }: { children: ReactElement<{ width: number; height: number; children: ReactNode }> }) => {
    parts = Children.toArray(children.props.children).map((part) => {
      const type = (part as ReactElement).type as unknown as { displayName?: string; name: string };
      return type.displayName ?? type.name;
    });
    return cloneElement(children, { width, height: 320 });
  },
}));
const { EgvChart } = await import("./EgvChart");
const { AverageDayChart } = await import("./AverageDayChart");

const HOUR = 3_600_000;
/** Noon on a Monday. */
const START = new Date(2026, 9, 5, 12).getTime();

/** 14 days from there with a reading every 5 minutes: 120, but 220 from 7 to 9 PM on every evening except these, and nothing on Thursday the 8th. */
function madeUp(except: number[] = [], days = 14) {
  const records = Array.from({ length: days * 288 }, (_, i) => {
    const time = START + (i * HOUR) / 12;
    const at = new Date(time);
    const systemTime = at.toISOString();
    const value = at.getHours() >= 19 && at.getHours() < 21 && !except.includes(at.getDate()) ? 220 : 120;
    return { recordId: String(i), systemTime, displayTime: systemTime, value, status: null, trend: "flat", trendRate: 0, unit: "mg/dL", rateUnit: "mg/dL/min", displayDevice: "iOS", transmitterGeneration: "g7" };
  }).filter((r) => new Date(r.systemTime).getDate() !== 8);
  const patterns = findPatterns(records, { start: records[0]!.systemTime, end: new Date(START + days * 24 * HOUR).toISOString() }, TARGETS_DEFAULT, START + days * 24 * HOUR)!;
  return { records, findings: describePatterns(patterns, TARGETS_DEFAULT, "local") };
}
const { records, findings } = madeUp([6, 11]);

const card = (props: Partial<ComponentProps<typeof PatternsCard>> = {}) =>
  renderToStaticMarkup(createElement(PatternsCard, { findings, days: 14, isG7App: true, shown: null, onShow: () => {}, ...props }));
const tiles = (markup: string) => markup.match(/<section.*?<\/section>/gs) ?? [];
const words = (markup: string) => markup.replace(/<[^>]*>/g, " ").replace(/\u2060/g, "").replace(/\u00a0/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const squares = (tile: string) => Array.from(tile.matchAll(/<span title="([^"]*)" class="([^"]*)"([^>]*)>/g), ([, note, look, rest]) => ({ note: note!, isFilled: rest!.includes("background:"), isHollow: look!.includes("border-dashed"), startsWeek: look!.includes("ml-1") }));

describe("the patterns card", () => {
  it("has a tile each for lows, highs and the best day", () => {
    expect(tiles(card()).map((tile) => words(/<h3.*?<\/h3>/s.exec(tile)![0]))).toEqual(["No lows", "High almost every evening, 7–9 PM", "Best day: Tuesday, October 6"]);
    expect(words(tiles(card())[1]!)).toContain("Above 180 on 11 of 13 evenings.");
    expect(words(card())).toMatch(/^Patterns \(14 days\)/);
    expect(words(card({ days: 7.5 }))).toMatch(/^Patterns \(7\.5 days\)/);
  });

  it("has a square for each day, filled when it happened and hollow when there's no telling", () => {
    const [lows, highs, best] = tiles(card()).map(squares) as [ReturnType<typeof squares>, ReturnType<typeof squares>, ReturnType<typeof squares>];
    expect([lows.length, highs.length, best.length]).toEqual([15, 15, 15]);
    const row = (some: typeof highs) => some.map((s) => (s.isFilled ? "■" : s.isHollow ? "?" : "·")).join("");
    expect([row(lows), row(highs), row(best)]).toEqual(["?··?··········?", "■·■?■■·■■■■■■■?", "?··?··········?"]);
    expect(highs[0]!.note).toBe("Mon, Oct 5: above 180 for 2h, up to 220");
    // For screen readers, the days it happened. The best day's row fills each square by how much was in range.
    expect(card()).toContain("Happened on Mon, Oct 5; Wed, Oct 7; Fri, Oct 9;");
    const shares = Array.from(tiles(card())[2]!.matchAll(/style="height:([\d.]+)%;[^"]*opacity:([\d.]+)"/g), ([, height, opacity]) => [Math.round(Number(height)), Number(opacity)]);
    expect(shares).toHaveLength(12);
    expect(shares.slice(0, 2)).toEqual([[100, 1], [92, 0.3]]);
  });

  it("colours the arrow only when there's something to point at", () => {
    const [lows, highs] = tiles(card()).map((tile) => /<svg.*?>/s.exec(tile)![0]) as [string, string];
    expect(lows).toContain("text-muted-foreground");
    expect(lows).not.toContain("color:");
    expect(highs).toContain(`color:${PATTERN_COLORS.high}`);
  });

  it("splits the days into weeks and dates the ones with room", () => {
    const dates = (days: number) => {
      const tile = tiles(card({ findings: madeUp([], days).findings }))[1]!;
      return { weeks: squares(tile).filter((s) => s.startsWeek).length, dates: words(tile.slice(tile.indexOf("aria-hidden=\"true\">", tile.indexOf("role=\"img\"")), tile.indexOf("<p class"))).match(/[A-Z][a-z]{2} \d+/g) };
    };
    // Sundays are the 11th, 18th, 25th and 1 November. The 18th is too near the end of two weeks for a date.
    expect(dates(14)).toEqual({ weeks: 2, dates: ["Oct 5", "Oct 11"] });
    expect(dates(30)).toEqual({ weeks: 4, dates: ["Oct 5", "Oct 11", "Oct 18", "Oct 25"] });
    // A range from Saturday the 10th has no room for that date as well as Sunday's.
    const fromSaturday = tiles(card({ findings: findings.map((f) => ({ ...f, days: f.days.slice(5) })) }))[1]!;
    expect(words(fromSaturday)).toContain("Oct 11");
    expect(words(fromSaturday)).not.toContain("Oct 10");
  });

  it("offers to point at what the chart can show, and to stop", () => {
    const buttons = (markup: string) => tiles(markup).map((tile) => /<button[^>]*aria-label="([^"]*)"/.exec(tile)?.[1]);
    expect(buttons(card())).toEqual([undefined, "Show on chart: High almost every evening, 7–9 PM", "Show on chart: Best day: Tuesday, October 6"]);
    expect(buttons(card({ shown: "high" }))[1]).toBe("Hide on chart: High almost every evening, 7–9 PM");
    expect(tiles(card({ shown: "high" })).map((tile) => tile.includes("border-primary/50"))).toEqual([false, true, false]);
  });

  it("keeps hours on one line", () => {
    expect(tiles(card())[1]).toContain("7\u2060–\u20609\u00a0PM");
  });

  it("holds its room while the readings load", () => {
    const placeholder = card({ findings: null });
    const looks = (markup: string) => Array.from(markup.matchAll(/<(?:section|div) class="([^"]*bg-secondary\/30[^"]*)"/g), ([, look]) => look);
    expect(looks(placeholder)).toHaveLength(3);
    expect(looks(placeholder)).toEqual(looks(card()));
    const note = (markup: string) => words(markup.slice(markup.lastIndexOf("<p")));
    expect(note(placeholder)).toBe(note(card()));
  });

  it("says what the readings can't tell, and why where that's known", () => {
    expect(words(card())).toContain("not why: the G7 app doesn't share meals or exercise. Not for treatment decisions.");
    expect(words(card({ isG7App: false }))).toContain("not why. Not for treatment decisions.");
  });
});

describe("the frames on the charts", () => {
  const props = { records, targets: TARGETS_DEFAULT, timezone: "local", yRange: { min: 40, max: 350 } } as const;
  const average = (spotlight?: Spotlight | null) => renderToStaticMarkup(createElement(AverageDayChart, { ...props, days: 14, spotlight }));
  const timeline = (spotlight?: Spotlight | null) => renderToStaticMarkup(createElement(EgvChart, { ...props, spotlight }));
  /** Each frame's edges, as a share of the plot's width. */
  const frames = (markup: string) => {
    const [, x1, x2] = /recharts-cartesian-grid-horizontal"><line [^>]*?x1="([\d.]+)"[^>]*?x2="([\d.]+)"/.exec(markup)!.map(Number) as [number, number, number];
    const group = /<g class="([^"]*)" data-spotlight="">(.*?)<\/g>/s.exec(markup);
    if (!group) return [];
    expect(group[1]).toBe(NOT_IN_PNG);
    return Array.from(group[2]!.matchAll(/<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)"/g), ([, left, across]) => [(Number(left) - x1) / (x2 - x1), (Number(left) + Number(across) - x1) / (x2 - x1)]);
  };
  const near = (actual: number[][], expected: number[][]) => {
    expect(actual).toHaveLength(expected.length);
    actual.flat().forEach((x, i) => expect(x).toBeCloseTo(expected.flat()[i]!, 3));
  };
  const [, high, best] = findings.map((f) => f.spotlight);

  it("mark a pattern's hours on the average day, and nothing until asked", () => {
    near(frames(average(high)), [[19 / 24, 21 / 24]]);
    expect(frames(average())).toEqual([]);
    expect(frames(average(null))).toEqual([]);
    // The best day isn't a time of day.
    expect(frames(average(best))).toEqual([]);
  });

  it("mark each time it happened on the timeline, or the best day", () => {
    const [first, last] = [START, new Date(records.at(-1)!.systemTime).getTime()];
    const at = (date: number, hour: number) => (new Date(2026, 9, date, hour).getTime() - first) / (last - first);
    const evenings = [5, 7, 9, 10, 12, 13, 14, 15, 16, 17, 18];
    near(frames(timeline(high)), evenings.map((date) => [at(date, 19), at(date, 21)]));
    near(frames(timeline(best)), [[at(6, 0), at(7, 0)]]);
    expect(frames(timeline())).toEqual([]);
  });

  it("stay inside the plot", () => {
    const [first, last] = [START, new Date(records.at(-1)!.systemTime).getTime()];
    near(frames(timeline({ ...best!, spans: [{ from: first - 9 * HOUR, to: first + (last - first) / 4 }, { from: last - (last - first) / 4, to: last + 9 * HOUR }] })), [[0, 0.25], [0.75, 1]]);
  });

  it("have an outline only where there's room for one", () => {
    const outlines = (markup: string) => Array.from(markup.matchAll(/<rect [^>]*?fill-opacity="([\d.]+)" stroke="([^"]*)"/g), ([, fill, stroke]) => [Number(fill), stroke !== "none"]);
    expect(outlines(average(high))).toEqual([[0.12, true]]);
    expect(outlines(timeline(best))).toEqual([[0.12, true]]);
    // Two hours of 14 days are a few pixels.
    expect(new Set(outlines(timeline(high)).map(String))).toEqual(new Set(["0.3,false"]));
    width = 200;
    expect(outlines(timeline(best))).toEqual([[0.3, false]]);
    width = 900;
  });

  it("don't add a part to the chart, or Recharts would draw every line again", () => {
    for (const draw of [average, timeline]) {
      draw();
      const without = parts;
      expect(without).toContain("Line");
      draw(high);
      expect(parts).toEqual(without);
    }
  });

  it("are explained under the average day while they're there", () => {
    expect(words(average(high))).toContain("High almost every evening, 7–9 PM");
    expect(words(average())).not.toContain("evening");
    expect(words(average(best))).not.toContain("Best day");
  });
});
