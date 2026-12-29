// Days are the ones on this clock.
process.env.TZ = "America/Los_Angeles";

import { cloneElement, createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TARGETS_DEFAULT, type GlucoseTargets } from "../../../shared/const";
import { averageDay } from "@/lib/dayProfile";
import { eachDay, type ClockReading, type DayLine, type Group } from "@/lib/eachDay";
import type { ChartHandle } from "@/hooks/useFinishableChart";
import { NOT_IN_PNG } from "@/lib/export";
import { BAND_COLORS, getGlucoseColor } from "@/lib/glucose";
import { MEDIAN, ZONE_COLORS } from "./clockParts";

/** What the last chart drawn says about itself: for the PNG's header, the menu and the page to print. */
let about: Pick<ChartHandle, "note" | "extra" | "caption">;
vi.mock("@/hooks/useFinishableChart", () => ({ useFinishableChart: (_ref: unknown, _data: unknown, said: typeof about) => ((about = said), { box: null, animate: true, fit: {} }) }));
vi.mock("recharts", async (original) => ({
  ...(await original<typeof import("recharts")>()),
  // The real one measures the page.
  ResponsiveContainer: ({ children }: { children: ReactElement<{ width: number; height: number }> }) => cloneElement(children, { width: 900, height: 320 }),
}));
const { DayBars, DayFacts, DayLines, EachDayChart, inWords, Picked, standsOut, Tip } = await import("./EachDayChart");

const NIGHT: GlucoseTargets = { day: { low: 80, high: 180 }, night: { low: 90, high: 150, from: 22, to: 6, timeZone: "America/Los_Angeles" } };

/** Wednesday, 7 October 2026, 3 PM, to Monday the 12th, 3 PM, a reading every 5 minutes. 100 at midnight and 5 more every hour, but 60 more than that on the weekend. */
const records = Array.from({ length: 5 * 288 }, (_, i) => {
  const time = new Date(2026, 9, 7, 15).getTime() + i * 300_000;
  const at = new Date(time);
  return { systemTime: at.toISOString(), value: 100 + at.getHours() * 5 + ([0, 6].includes(at.getDay()) ? 60 : 0) };
});
/** The same without that Friday. */
const withoutFriday = records.filter(({ systemTime }) => new Date(systemTime).getDay() !== 5);
vi.setSystemTime(new Date(2026, 9, 12, 15, 2));

const chart = (more: Partial<ComponentProps<typeof EachDayChart>> = {}) =>
  renderToStaticMarkup(createElement(EachDayChart, { records, timezone: "local", targets: TARGETS_DEFAULT, yRange: { min: 40, max: 350 }, ...more }));
const words = (markup: string) => markup.replace(/<[^>]*>/g, " ").replace(/[\u00a0\u202f]/g, " ").replace(/&lt;/g, "<").replace(/\s+/g, " ").replace(/ ([,.:])/g, "$1").trim();
const attribute = (tag: string, name: string) => new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1];
const tags = (markup: string, name: string) => markup.match(new RegExp(`<${name} [^>]*>`, "g")) ?? [];

describe("the chart", () => {
  it("draws each day once in every colour, each kept to where it applies", () => {
    const markup = chart();
    const lines = tags(markup.slice(markup.indexOf("data-days")), "path").filter((tag) => attribute(tag, "clip-path"));
    expect(lines).toHaveLength(6 * 3);
    for (let i = 0; i < 6; i++) {
      const three = lines.slice(i * 3, i * 3 + 3);
      expect(new Set(three.map((tag) => attribute(tag, "d"))).size).toBe(1);
      for (const [j, zone] of (["high", "inRange", "low"] as const).entries()) {
        expect(attribute(three[j]!, "stroke")).toBe(ZONE_COLORS[zone]);
        const id = /url\(#(.*)\)/.exec(attribute(three[j]!, "clip-path")!)![1]!;
        expect(id).toMatch(new RegExp(`^each[A-Za-z0-9_-]+-${zone}$`));
        expect(markup).toContain(`<clipPath id="${id}">`);
      }
    }
  });

  it("has a line at every third hour, over its label", () => {
    const hours = Array.from({ length: 9 }, (_, i) => 60 + ((900 - 60 - 22) * i) / 8);
    const markup = chart();
    const grid = markup.slice(markup.indexOf("recharts-cartesian-grid-vertical"), markup.indexOf("data-target"));
    expect(tags(grid, "line").map((tag) => Number(attribute(tag, "x1")))).toEqual(hours);
    const labels = Array.from(markup.matchAll(/<text [^>]*?x="([\d.]+)"[^>]*><tspan[^>]*>(\d+ [AP]M)<\/tspan>/g), ([, x, text]) => [Number(x), text]);
    expect(labels).toEqual(["12 AM", "3 AM", "6 AM", "9 AM", "12 PM", "3 PM", "6 PM", "9 PM", "12 AM"].map((text, i) => [hours[i], text]));
  });

  it("marks the time it is now, but not in the PNG", () => {
    const [, look, line] = /<g class="([^"]*recharts-reference-line[^"]*)">((?:(?!<\/g>).)*Now 3:02 PM)/s.exec(chart().replace(/\u202f/g, " ").replace(/<!-- -->/g, ""))!;
    expect(look!.split(" ")).toContain(NOT_IN_PNG);
    expect(Number(attribute(tags(line!, "line")[0]!, "x1"))).toBeCloseTo(60 + (818 * (15 * 60 + 2)) / 1440, 5);
  });

  it("uses only colours the PNG can read", () => {
    const markup = chart();
    expect(/<svg.*?<\/svg>/s.exec(markup)![0]).not.toContain("var(");
  });

  it("explains its colours, and how to pick a day", () => {
    expect(words(chart())).toContain("Each line is one day. Pick a line, or slide along the days, to see one stand out.");
    expect(words(chart())).toMatch(/Median of all days In target Above 180 Below 80$/);
    expect(words(chart({ targets: NIGHT }))).toMatch(/Median of all days In target Above target Below target$/);
  });

  it("offers weekdays and weekends when the range has both", () => {
    const groups = (markup: string) => /role="group" aria-label="Days".*?<\/div>/s.exec(markup)?.[0];
    expect(words(`<${groups(chart())!}`)).toBe("All All days Weekdays Weekends");
    expect(groups(chart({ records: records.slice(0, 2 * 288) }))).toBeUndefined();
  });

  it("makes room for a reading beyond the usual range", () => {
    /** Where Monday's line ends. The plot starts 20px down. */
    const end = (value: number) => {
      const markup = chart({ records: [...records, { systemTime: new Date(2026, 9, 12, 15).toISOString(), value }] });
      const monday = tags(markup.slice(markup.indexOf("data-days")), "path").filter((tag) => attribute(tag, "clip-path")).at(-1)!;
      return Number(attribute(monday, "d")!.split(" ").at(-1));
    };
    expect([end(350), end(390)]).toEqual([20, 20]);
    expect(end(340)).toBeGreaterThan(20);
  });

  it("frames what a pattern is about, and says what that is", () => {
    const markup = chart({ spotlight: { kind: "high", label: "High evenings", hours: [{ from: 1140, to: 1260 }], spans: [] } });
    expect(markup).toContain(`<g class="${NOT_IN_PNG}" data-spotlight="">`);
    expect(words(markup)).toMatch(/High evenings$/);
    expect(chart()).not.toContain("data-spotlight");
  });

  it("says so when there are no readings", () => {
    expect(words(chart({ records: [] }))).toBe("No EGV data to display");
  });
});

describe("the lines", () => {
  const points = averageDay(records, "local");
  // A plot from (60, 20), where an hour is 30px wide and 1 mg/dL is 1px high.
  const [x, y] = [(minute: number) => 60 + minute / 2, (value: number) => 370 - value];
  const place = { xAxisMap: { 0: { scale: x } }, yAxisMap: { 0: { scale: y } }, offset: { left: 60, top: 20, width: 720, height: 310 } };
  function draw({ picked = null, reading = null, group = "all", from = records }: { picked?: number | null; reading?: number | null; group?: Group; from?: typeof records } = {}) {
    const days = eachDay(from, "local", TARGETS_DEFAULT);
    const day = picked === null ? null : days[picked]!;
    const value = { picked: day, reading: reading === null ? null : day!.runs.flat()[reading]!, group, onPoint: () => {}, onPress: () => {} };
    const markup = renderToStaticMarkup(createElement("svg", null, createElement(Picked.Provider, { value }, createElement(DayLines, { days, points, id: "each", ...place }))));
    const cut = markup.indexOf("<g data-picked");
    const [quiet, loud] = cut === -1 ? [markup, null] : [markup.slice(0, cut), markup.slice(cut)];
    return { days, quiet, loud, median: /<path data-median="".*?>/.exec(markup)![0] };
  }
  const weights = (markup: string) => tags(markup, "path").filter((tag) => attribute(tag, "clip-path")).map((tag) => Number(attribute(tag, "stroke-opacity")));

  it("run through every reading at its time and value", () => {
    const { days, quiet } = draw();
    const drawn = tags(quiet, "path").filter((tag) => attribute(tag, "clip-path")).map((tag) => attribute(tag, "d")!);
    // From 3 PM on the first day to midnight, then midnight to midnight.
    expect(drawn[0]).toMatch(/^M510\.0 195\.0L512\.5 195\.0L/);
    expect(drawn[0]).toMatch(/L777\.5 155\.0$/);
    days.forEach((day, i) => expect(drawn[i * 3]!.split(/[ML]/).slice(1)).toEqual(day.runs.flat().map((r) => `${x(r.minute).toFixed(1)} ${y(r.value).toFixed(1)}`)));
  });

  it("break at a gap, and show a reading on its own as a dot", () => {
    const gap = (from: number, to: number) => ({ systemTime }: { systemTime: string }) => !(Date.parse(systemTime) >= new Date(2026, 9, 8, from).getTime() && Date.parse(systemTime) < new Date(2026, 9, 8, to).getTime());
    const alone = { systemTime: new Date(2026, 9, 8, 11).toISOString(), value: 130 };
    const { quiet } = draw({ from: [...records.filter(gap(10, 12)), alone] });
    const thursday = attribute(tags(quiet, "path").filter((tag) => attribute(tag, "clip-path"))[3]!, "d")!;
    expect(thursday.match(/M/g)).toHaveLength(3);
    expect(thursday).toContain("M390.0 240.0h0M420.0 210.0L");
    expect(tags(quiet, "path").filter((tag) => attribute(tag, "clip-path")).every((tag) => attribute(tag, "stroke-linecap") === "round")).toBe(true);
  });

  it("are all alike until one is picked, with the median over them", () => {
    const { quiet, loud, median } = draw();
    expect(loud).toBeNull();
    expect(new Set(weights(quiet))).toEqual(new Set([0.75]));
    expect(quiet).toContain('<g style="opacity:1;');
    expect([attribute(median, "stroke"), attribute(median, "stroke-dasharray"), attribute(median, "stroke-width")]).toEqual([MEDIAN, undefined, "2"]);
    expect(quiet.indexOf("data-median")).toBeGreaterThan(quiet.lastIndexOf("clip-path"));
  });

  it("step back for the one that's picked, which goes on top with its reading", () => {
    const { days, quiet, loud, median } = draw({ picked: 1, reading: 120 });
    expect(quiet).toContain('<g style="opacity:0.3;');
    expect(attribute(median, "stroke-dasharray")).toBe("5 4");
    const path = days[1]!.runs.flat().map((r) => `${x(r.minute).toFixed(1)} ${y(r.value).toFixed(1)}`).join("L");
    expect(tags(loud!, "path").map((tag) => [attribute(tag, "d"), attribute(tag, "stroke-width")])).toEqual([[`M${path}`, "6"], [`M${path}`, "2.75"], [`M${path}`, "2.75"], [`M${path}`, "2.75"]]);
    // 10 AM, at 150. The dot stays on the page, as nothing in the PNG says what it is.
    const [dot] = tags(loud!, "circle");
    expect([attribute(dot!, "cx"), attribute(dot!, "cy"), attribute(dot!, "class")]).toEqual(["360", "220", NOT_IN_PNG]);
    expect(tags(draw({ picked: 1 }).loud!, "circle")).toEqual([]);
    expect(loud).not.toContain("var(");
  });

  it("leave the other days faint when only some are asked for", () => {
    const { quiet } = draw({ group: "weekends" });
    // Four weekdays under two days of a weekend, in three colours each.
    expect(weights(quiet)).toEqual([...Array(12).fill(0.1), ...Array(6).fill(0.75)]);
    expect(weights(draw({ group: "weekdays" }).quiet)).toEqual([...Array(6).fill(0.1), ...Array(12).fill(0.75)]);
  });

  it("are quieter the more there are", () => {
    const month = Array.from({ length: 30 * 24 }, (_, i) => ({ systemTime: new Date(2026, 8, 1, i).toISOString(), value: 120 }));
    expect(new Set(weights(draw({ from: month }).quiet))).toEqual(new Set([0.35]));
    expect(new Set(weights(draw({ from: month.slice(0, 12 * 24) }).quiet))).toEqual(new Set([0.5]));
  });
});

describe("the row of days", () => {
  const bars = (more: Partial<ComponentProps<typeof DayBars>> = {}, from = records) =>
    renderToStaticMarkup(createElement(DayBars, { days: eachDay(from, "local", TARGETS_DEFAULT), group: "all", picked: null, onPoint: () => {}, onPress: () => {}, onGoTo: () => {}, ...more }));
  const saturday = new Date(2026, 9, 10).getTime();
  /** Each day's own markup. */
  const each = (markup: string) => markup.split(/(?=<div class="min-w-0)/).slice(1);

  it("has a bar for each date, with its time low, in range and high from the bottom up", () => {
    const days = each(bars());
    expect(days.map(words)).toEqual(["W 7", "T 8", "F 9", "S 10", "S 11", "M 12"]);
    // Saturday is above 180 from 5 AM, and above 250 from 7 PM.
    expect(Array.from(days[3]!.matchAll(/style="height:([\d.]+)%;background:([^"]*)"/g), ([, height, color]) => [Math.round(Number(height)), color])).toEqual([[21, BAND_COLORS.inRange], [58, BAND_COLORS.high], [21, BAND_COLORS.veryHigh]]);
    expect(days[3]).toContain("flex-col-reverse");
  });

  it("leaves a hollow place for a date without readings", () => {
    const days = each(bars({}, withoutFriday));
    expect(days.map(words)).toEqual(["W 7", "T 8", "F 9", "S 10", "S 11", "M 12"]);
    expect(days.map((day) => day.includes("border-dashed"))).toEqual([false, false, true, false, false, false]);
  });

  it("starts each week a little apart, and marks the picked day and the ones left out", () => {
    const days = each(bars({ picked: saturday, group: "weekends" }));
    expect(days.map((day) => day.includes("ml-1"))).toEqual([false, false, false, false, true, false]);
    expect(days.map((day) => day.includes("ring-foreground"))).toEqual([false, false, false, true, false, false]);
    expect(days.map((day) => day.includes("opacity-30"))).toEqual([true, true, true, false, false, true]);
    // Not at the very start, where there's nothing to be apart from.
    expect(each(bars({}, records.slice(81 * 12)))[0]).toMatch(/^(?!.*ml-1).*>11</s);
  });

  it("only dates the Sundays of a month on a phone, and the picked day", () => {
    const month = Array.from({ length: 30 * 24 }, (_, i) => ({ systemTime: new Date(2026, 8, 1, i).toISOString(), value: 120 }));
    const dated = (picked: number | null) => each(bars({ picked }, month)).flatMap((day) => (day.includes("max-sm:invisible") ? [] : [words(day)]));
    expect(dated(null)).toEqual(["S 6", "S 13", "S 20", "S 27"]);
    expect(dated(new Date(2026, 8, 10).getTime())).toEqual(["S 6", "T 10", "S 13", "S 20", "S 27"]);
    expect(bars()).not.toContain("max-sm:invisible");
  });

  it("is a slider to a screen reader, with all of the days at its start", () => {
    const slider = (markup: string) => Object.fromEntries(["role", "tabindex", "aria-valuemin", "aria-valuemax", "aria-valuenow", "aria-valuetext"].map((name) => [name, attribute(/<div [^>]*>/.exec(markup)![0], name)]));
    expect(slider(bars())).toEqual({ role: "slider", tabindex: "0", "aria-valuemin": "0", "aria-valuemax": "6", "aria-valuenow": "0", "aria-valuetext": "All days" });
    expect(slider(bars({ picked: saturday }))).toMatchObject({ "aria-valuenow": "4", "aria-valuetext": "Saturday, October 10, 21% in range" });
  });
});

describe("what it says about a day", () => {
  const facts = ({ group = "all", picked = null, reading = null, usual = null, from = records }: { group?: Group; picked?: number | null; reading?: number | null; usual?: number | null; from?: typeof records } = {}) => {
    const days = eachDay(from, "local", TARGETS_DEFAULT);
    const day: DayLine | null = picked === null ? null : days[picked]!;
    const at: ClockReading | null = reading === null ? null : day!.runs.flat()[reading]!;
    return renderToStaticMarkup(createElement(DayFacts, { days, group, picked: day, reading: at, usual, timezone: "local", onGoTo: () => {} }));
  };
  const steps = (markup: string) => tags(markup, "button").slice(0, 2).map((tag) => [attribute(tag, "aria-label"), tag.includes("disabled=\"\"")]);

  it("has its share in range, average, lowest and highest", () => {
    expect(words(facts({ picked: 1 }))).toBe("Thursday, October 8 In range 71%, 158 on average, from 100 to 215. Show all");
  });

  it("says when that's only part of the day, or today so far", () => {
    expect(words(facts({ picked: 0 }))).toBe("Wednesday, October 7 Part of the day: in range 22%, 195 on average, from 175 to 215. Show all");
    expect(words(facts({ picked: 5 }))).toBe("Monday, October 12 So far: in range 100%, 135 on average, from 100 to 170. Show all");
  });

  it("has the reading on a phone, where there's no box for it", () => {
    const markup = facts({ picked: 1, reading: 120, usual: 149.6 });
    expect(words(markup)).toContain("from 100 to 215. At 10:00 AM it was 150, usually 150. Show all");
    expect(markup).toContain('<span class="sm:hidden">At');
    expect(words(facts({ picked: 1, reading: 120 }))).toContain("At 10:00 AM it was 150. Show all");
  });

  it("steps to the days next to it, in the same group", () => {
    expect(steps(facts({ picked: 1 }))).toEqual([["The day before", false], ["The day after", false]]);
    expect(steps(facts({ picked: 0 }))).toEqual([["The day before", true], ["The day after", false]]);
    expect(steps(facts({ picked: 5 }))).toEqual([["The day before", false], ["The day after", true]]);
    // Saturday is the first of the weekend's two.
    expect(steps(facts({ picked: 3, group: "weekends" }))).toEqual([["The day before", true], ["The day after", false]]);
  });

  it("has the weekend against the week", () => {
    // Of the weekend's 48 hours 10 are in range, and of the other days' 72, 51.
    expect(words(facts({ group: "weekends" }))).toBe("Weekends: in range 21%, 218 on average, against 71% and 158 on weekdays.");
    expect(words(facts({ group: "weekdays" }))).toBe("Weekdays: in range 71%, 158 on average, against 21% and 218 on weekends.");
  });
});

describe("the box over a reading", () => {
  const at = (hour: number, value: number): ClockReading => ({ time: new Date(2026, 9, 8, hour).getTime(), minute: hour * 60, value });
  const tip = (reading: ClockReading, more: Partial<ComponentProps<typeof Tip>> = {}) =>
    renderToStaticMarkup(createElement(Tip, { reading, usual: null, timezone: "local", targets: TARGETS_DEFAULT, yRange: [40, 350], ...more }));
  const top = (markup: string) => Number(/top:([\d.]+)px/.exec(markup)![1]);

  it("has the day, the time, the value and the usual one", () => {
    expect(words(tip(at(10, 150)))).toBe("Thu, Oct 8, 10:00 AM 150 mg/dL");
    expect(words(tip(at(10, 150), { usual: 131.6 }))).toBe("Thu, Oct 8, 10:00 AM 150 mg/dL, usually 132");
    // The date goes with the clock: 8 PM on Thursday is already Friday in UTC.
    expect(words(tip({ ...at(20, 150), minute: 180 }, { timezone: "utc" }))).toBe("Fri, Oct 9, 03:00 150 mg/dL");
  });

  it("sits over the reading, or under one near the top", () => {
    // 195 is halfway up a plot from 20 to 290.
    expect(top(tip(at(10, 195)))).toBe(155 - 12 - 62);
    expect(top(tip(at(10, 340)))).toBeCloseTo(20 + 270 / 31 + 12, 5);
  });

  it("goes along with the time, and stops at the edges", () => {
    expect(tip(at(6, 150))).toContain("left:clamp(100px, 60px + (100% - 82px) * 0.25, 100% - 100px)");
  });

  it("is coloured by the target at that time", () => {
    const [day, night] = [{ low: 80, high: 180 }, { low: 90, high: 150 }].map((target) => getGlucoseColor(160, target));
    expect(day).not.toBe(night);
    expect(tip(at(12, 160), { targets: NIGHT })).toContain(`color:${day}`);
    expect(tip(at(23, 160), { targets: NIGHT })).toContain(`color:${night}`);
  });
});

describe("what it says where its legend isn't", () => {
  const [wednesday] = eachDay(records, "local", TARGETS_DEFAULT) as [DayLine];

  it("names what stands out", () => {
    chart();
    expect(about).toEqual({ note: "White: median of all days", extra: undefined, caption: "One line for each day  ·  Black: median of all days" });
    expect(standsOut(null, "weekends")).toBe("Bright: weekends  ·  White: median of all days");
    expect(standsOut(wednesday, "all")).toBe("Thick: Wed, Oct 7, 2026  ·  Dashed: median of all days");
    expect(standsOut(wednesday, "weekdays")).toBe("Thick: Wed, Oct 7, 2026  ·  Bright: weekdays  ·  Dashed: median of all days");
  });

  it("says that a picked day is in the image", () => {
    expect(inWords(wednesday, "all")).toEqual({ note: standsOut(wednesday, "all"), extra: "with the day you picked", caption: "One line for each day  ·  Thick: Wed, Oct 7, 2026  ·  Dashed: median of all days" });
  });

  it("has light and dark the other way round on white paper", () => {
    expect(standsOut(null, "weekends", true)).toBe("Darker: weekends  ·  Black: median of all days");
    expect(standsOut(wednesday, "all", true)).toBe(standsOut(wednesday, "all"));
  });
});
