// Days are the ones on this clock.
process.env.TZ = "America/Los_Angeles";

import { Children, cloneElement, createElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TARGETS_DEFAULT } from "../../../shared/const";
import { comparePeriods } from "@/lib/compare";
import { NOT_IN_PNG } from "@/lib/export";
import { BAND_COLORS } from "@/lib/glucose";
import { PATTERN_COLORS } from "./SpotlightFrames";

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
    return cloneElement(children, { width: 900, height: 320 });
  },
}));
const { CompareChart, CompareView, EarlierPicker } = await import("./CompareView");

const DAY = 86_400_000;
/** Noon on Monday, 7 September 2026. */
const START = new Date(2026, 8, 7, 12).getTime();

/** So many days from there with a reading every 5 minutes: 120, but 220 from 7 to 9 PM on the first evenings, and 60 from 2 to 3 AM on the first nights. */
function period(from: number, days: number, evenings: number, nights: number) {
  const records = Array.from({ length: days * 288 }, (_, i) => {
    const time = from + (i * DAY) / 288;
    const hour = new Date(time).getHours();
    const day = Math.floor((time - from) / DAY);
    return { systemTime: new Date(time).toISOString(), value: hour >= 19 && hour < 21 && day < evenings ? 220 : hour === 2 && day < nights ? 60 : 120 };
  });
  return { records, window: { start: new Date(from).toISOString().slice(0, 19), end: new Date(from + days * DAY).toISOString().slice(0, 19) } };
}
/** High on 13 of 14 evenings, then on 2, and low on 1 of 14 nights, then on 10. */
function view({ days = 14, evenings = [13, 2], nights = [1, 10], ...props }: Partial<ComponentProps<typeof CompareView>> & { evenings?: number[]; nights?: number[] } = {}) {
  const [before, now] = [period(START, days, evenings[0]!, nights[0]!), period(START + days * DAY, days, evenings[1]!, nights[1]!)];
  const comparison = comparePeriods(before, now, TARGETS_DEFAULT)!;
  return renderToStaticMarkup(createElement(CompareView, {
    compared: { comparison, before: before.records, now: now.records }, before: before.window, now: now.window,
    days, timezone: "local", targets: TARGETS_DEFAULT, yRange: { min: 40, max: 350 }, ...props,
  }));
}
const words = (markup: string) => markup.replace(/<[^>]*>/g, " ").replace(/\u2060/g, "").replace(/[\u00a0\u202f]/g, " ").replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/\s+/g, " ").trim();
const rows = (markup: string) => (/<tbody>(.*?)<\/tbody>/s.exec(markup)![1]!.match(/<tr.*?<\/tr>/gs) ?? []);

describe("the comparison", () => {
  it("says what changed, with a bar for each period", () => {
    const markup = view();
    expect(words(/<h3.*?<\/p>/s.exec(markup)![0])).toBe("In range more of the time: 96%, up from 92% That's 56 min more a day. Highs fell from 8% to 1% of the time. They came on 2 of 14 evenings, 7–9 PM, down from 13 of 14. But lows rose from <1% to 3% of the time. They came on 10 of 14 nights, 2–3 AM, up from 1 of 14.");
    const bars = Array.from(markup.matchAll(/role="img" aria-label="(Time in range[^"]*)"/g), ([, label]) => label);
    expect(bars).toEqual(["Time in range, Sep 7–21: very low 0%, low &lt;1%, in range 92%, high 8%, very high 0%", "Time in range, Sep 21–Oct 5: very low 0%, low 3%, in range 96%, high 1%, very high 0%"]);
  });

  it("keeps hours on one line", () => {
    expect(view()).toContain("7\u2060–\u20609\u00a0PM");
  });

  it("has every number before and after, and how far apart they are", () => {
    // Of 336 hours: 26 high and 1 low, then 4 high and 10 low.
    expect(rows(view()).map(words)).toEqual([
      "In range 92% 96% 56 min a day",
      "High 8% 1% 1h 34m a day",
      "Low <1% 3% 39 min a day",
      "Average mg/dL 128 119 9",
      "GMI 6.4% 6.2% 0.2",
      "CV 21.1% 12.6% 8.5",
      "Readings 100% 100%",
    ]);
    // It takes 14 days for a GMI.
    expect(rows(view({ days: 10, evenings: [9, 1], nights: [0, 0] })).map((row) => words(row).split(" ")[0])).toEqual(["In", "High", "Low", "Average", "CV", "Readings"]);
  });

  it("colours the arrows of what's clearly better or worse, and leaves what could be chance grey", () => {
    const looks = (markup: string) => rows(markup).slice(0, -1).map((row) => {
      const cell = row.slice(row.lastIndexOf("<td"));
      return [words(row).split(" ")[0], /aria-label="(up|down)"/.exec(cell)?.[1], /style="color:([^"]*)"/.exec(cell)?.[1], cell.includes("font-semibold"), words(cell).includes("which could be chance")];
    });
    const [good, bad] = [BAND_COLORS.inRange, BAND_COLORS.high];
    expect(looks(view())).toEqual([
      ["In", "up", good, true, false], ["High", "down", good, true, false], ["Low", "up", bad, true, false],
      // Lower isn't better by itself.
      ["Average", "down", undefined, true, false], ["GMI", "down", undefined, true, false], ["CV", "down", good, true, false],
    ]);
    expect(looks(view({ evenings: [2, 13], nights: [0, 0] })).slice(0, 2)).toEqual([["In", "down", bad, true, false], ["High", "up", bad, true, false]]);
    const chance = looks(view({ evenings: [8, 6], nights: [0, 0] }));
    expect(chance[0]).toEqual(["In", "up", undefined, false, true]);
    expect(chance[2]).toEqual(["Low", undefined, undefined, false, false]);
    expect(words(rows(view({ evenings: [8, 6], nights: [0, 0] }))[2]!)).toBe("Low 0% 0% same");
  });

  it("only calls the range on the page \"now\" while it is", () => {
    const heads = (markup: string) => Array.from(markup.matchAll(/<th scope="col"[^>]*>([^<]*)</g), ([, name]) => name);
    vi.useFakeTimers({ now: START + 28 * DAY + 3_600_000 });
    expect(heads(view())).toEqual(["Before", "Now", "Change"]);
    vi.setSystemTime(START + 40 * DAY);
    expect(heads(view())).toEqual(["Before", "After", "Change"]);
    expect(words(view())).toContain("After Sep 21–Oct 5");
    vi.useRealTimers();
  });

  it("holds its room while either period loads", () => {
    /** Every element with a height of its own: the words, the chart, its legend and the table's rows. */
    const outline = (markup: string) => Array.from(markup.matchAll(/class="([^"]*)"/g), ([, look]) => look!.split(" ").filter((name) => /^(sm:)?(min-h-.*|h-80|h-8|mt-4)$/.test(name)).join(" ")).filter((look) => look.includes("h-"));
    for (const days of [14, 10]) {
      const [placeholder, full] = [view({ days, compared: null }), view({ days, evenings: [9, 1], nights: [0, 0] })];
      expect(outline(placeholder)).toEqual(outline(full));
      expect(rows(placeholder)).toHaveLength(rows(full).length);
      expect(placeholder).not.toContain("<svg");
    }
    // The dates are known before the readings are.
    expect(words(view({ compared: null }))).toMatch(/Before Sep 7–21 After Sep 21–Oct 5/);
  });
});

describe("its chart", () => {
  const curves = (markup: string) => Array.from(markup.matchAll(/<path stroke="(oklch\([^"]*\))" stroke-width="2"( stroke-dasharray="[^"]*")?[^>]*class="recharts-curve recharts-line-curve"/g), ([, color, dashes]) => ({ color, isDashed: dashes !== undefined }));
  /** Each frame's colour, and its edges in hours. */
  const frames = (markup: string) => {
    const [, x1, x2] = /recharts-cartesian-grid-horizontal"><line [^>]*?x1="([\d.]+)"[^>]*?x2="([\d.]+)"/.exec(markup)!.map(Number) as [number, number, number];
    return Array.from(markup.matchAll(/<g class="([^"]*)" data-spotlight="">(.*?)<\/g>/gs), ([, look, group]) => {
      expect(look).toBe(NOT_IN_PNG);
      return Array.from(group!.matchAll(/<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)" height="[\d.]+" fill="([^"]*)"/g), ([, left, across, color]) => [color, ...[Number(left), Number(left) + Number(across)].map((x) => Math.round(((x - x1) / (x2 - x1)) * 48) / 2)]);
    });
  };

  it("has the earlier period dashed and behind the later one", () => {
    const [before, now] = curves(view()) as [{ color: string; isDashed: boolean }, { color: string; isDashed: boolean }];
    expect(curves(view())).toHaveLength(2);
    expect([before.isDashed, now.isDashed]).toEqual([true, false]);
    expect(before.color).not.toBe(now.color);
    // As the legend has them.
    const legend = view().slice(view().lastIndexOf("</svg>", view().indexOf("Target range")));
    expect(legend).toMatch(new RegExp(`background:${now.color.replace(/[()]/g, "\\$&")}"></div><span>Sep 21–Oct 5`));
    expect(legend).toMatch(new RegExp(`border-dashed" style="border-color:${before.color.replace(/[()]/g, "\\$&")}"></div><span>Sep 7–21`));
  });

  it("shades the gap teal where it's lower than before and amber where it's higher", () => {
    /** How much of the plot each colour covers, in px², from the outlines. */
    const covered = (markup: string) => Array.from(markup.matchAll(/<path [^>]*fill="([^"]*)"[^>]*class="recharts-curve recharts-area-area" d="([^"]*)"/g), ([, fill, d]) => {
      const points = Array.from(d!.matchAll(/([\d.]+),([\d.]+)/g), ([, x, y]) => [Number(x), Number(y)] as const);
      return [fill, Math.round(Math.abs(points.reduce((sum, [x, y], i) => { const [nextX, nextY] = points[(i + 1) % points.length]!; return sum + x * nextY - nextX * y; }, 0)) / 2)] as const;
    });
    const [[teal, lower], [amber, higher]] = covered(view()) as [readonly [string, number], readonly [string, number]];
    expect([lower > 1000, higher]).toEqual([true, 0]);
    const [, more] = covered(view({ evenings: [2, 13], nights: [0, 0] }));
    expect(more![1]).toBeGreaterThan(1000);
    // As the legend has them.
    expect(view()).toContain(`background:${teal}"></div><span>Lower than before`);
    expect(view()).toContain(`background:${amber}"></div><span>Higher than before`);
  });

  it("frames the hours the sentences name, in the colours of the patterns card", () => {
    expect(frames(view())).toEqual([[[PATTERN_COLORS.high, 19, 21]], [[PATTERN_COLORS.low, 2, 3]]]);
    expect(words(view())).toContain("Fewer highs, 7–9 PM More lows, 2–3 AM");
    expect(frames(view({ evenings: [6, 6], nights: [0, 0] }))).toEqual([]);
  });

  it("shows no change in UTC when it's only the clocks that changed", () => {
    // High from 7 to 9 PM on every evening, two weeks either side of 1 November.
    const start = new Date(2026, 9, 18, 12).getTime();
    const middle = new Date(2026, 10, 1, 12).getTime();
    const [before, now] = [period(start, 14, 14, 0), period(middle, 14, 14, 0)];
    const draw = (timezone: "local" | "utc") => renderToStaticMarkup(createElement(CompareChart, { before: before.records, now: now.records, frames: [], names: { before: "a", now: "b" }, timezone, targets: TARGETS_DEFAULT, yRange: { min: 40, max: 350 } }));
    const lines = (markup: string) => Array.from(markup.matchAll(/class="recharts-curve recharts-line-curve" d="([^"]*)"/g), ([, d]) => d);
    const [was, is] = lines(draw("utc"));
    expect(was).toBe(is);
    /** The middle of the highest stretch of a line, in hours. */
    const peak = (d: string) => {
      const points = Array.from(d.matchAll(/([\d.]+),([\d.]+)/g), ([, x, y]) => [Number(x), Number(y)] as const);
      const top = Math.min(...points.map(([, y]) => y));
      const xs = points.filter(([, y]) => y < top + 0.5).map(([x]) => x);
      const [left, right] = [points[0]![0], points.at(-1)![0]];
      return ((((xs[0]! + xs.at(-1)!) / 2 - left) / (right - left)) * 24).toFixed(1);
    };
    // 7 to 9 PM is 3 to 5 AM in UTC by then.
    expect([peak(lines(draw("local"))[1]!), peak(is!)]).toEqual(["20.0", "4.0"]);
  });

  it("doesn't lose or gain a part with them, or Recharts would draw every line again", () => {
    view({ evenings: [6, 6], nights: [0, 0] });
    const without = parts;
    expect(without.filter((part) => part === "Line")).toHaveLength(2);
    view();
    expect(parts).toEqual(without);
  });
});

describe("the box for the earlier period's day", () => {
  const picker = (props: Partial<ComponentProps<typeof EarlierPicker>> = {}) =>
    renderToStaticMarkup(createElement(EarlierPicker, { length: "14 days", from: "2026-11-30", latest: "2026-11-30", earliest: "2026-09-29", onChange: () => {}, ...props }));

  it("starts out just before the range, and offers to go back there from another day", () => {
    expect(words(picker())).toBe("compared with 14 days from");
    expect(picker()).toMatch(/<input type="date"[^>]* min="2026-09-29" max="2026-11-30" aria-invalid="false"[^>]* value="2026-11-30"/);
    expect(words(picker({ from: "2026-11-01" }))).toBe("compared with 14 days from Back to just before");
  });

  it("says which days it can be when it's another", () => {
    expect(words(picker({ from: "2026-09-01" }))).toBe("compared with 14 days from between Sep 29 and Nov 30");
    expect(words(picker({ from: "2026-12-05", earliest: null }))).toBe("compared with 14 days from Nov 30 at the latest");
    expect(words(picker({ from: "2025-01-05", earliest: "2025-03-01" }))).toBe("compared with 14 days from between Mar 1, 2025 and Nov 30, 2026");
  });

  it("doesn't complain about where it starts out when Dexcom's data starts later than that", () => {
    const markup = picker({ earliest: "2026-12-10" });
    expect(words(markup)).toBe("compared with 14 days from");
    expect(markup).not.toMatch(/ min=/);
  });
});
