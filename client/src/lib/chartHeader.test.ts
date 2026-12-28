// The bug this guards against only shows when the machine isn't on UTC, so
// pin a zone that isn't before anything reads the clock.
process.env.TZ = "America/New_York";

import { describe, expect, it } from "vitest";
import { chartHeaderText, layOutChartHeader, type ChartExportMeta } from "./export";

const meta: ChartExportMeta = {
  title: "Glucose Timeline",
  // As the date inputs produce them: UTC, with no "Z".
  startDate: "2026-10-13T00:41:00",
  endDate: "2026-10-14T00:41:00",
  timezone: "utc",
  avgGlucose: 132.4,
  target: { low: 80, high: 180 },
  recordCount: 288,
  liveCount: 12,
  env: "production",
};

describe("chartHeaderText", () => {
  it("runs somewhere the bug would show", () => {
    // A bare ISO date-time is local time to JavaScript; here, that's not UTC.
    expect(new Date("2026-10-13T00:41:00").toISOString()).not.toBe("2026-10-13T00:41:00.000Z");
  });

  it("prints the window in UTC exactly as queried", () => {
    expect(chartHeaderText(meta).window).toBe("2026-10-13 00:41:00.000 UTC  →  2026-10-14 00:41:00.000 UTC");
  });

  it("prints the same moments in local time in local mode", () => {
    const { window } = chartHeaderText({ ...meta, timezone: "local" });
    // 00:41 UTC is 8:41 PM the evening before in New York (EDT, UTC-4).
    expect(window).toMatch(/10\/12\/2026, 08:41:00\sPM .* 10\/13\/2026, 08:41:00\sPM/);
  });

  it("summarises the span, counts and environment", () => {
    const text = chartHeaderText(meta);
    expect(text.stats).toBe("Range: 1.0 days  ·  288 records (12 live)  ·  Production");
    expect(text.avg).toBe("Avg: 132 mg/dL");
    expect(text.title).toBe("Glucose Timeline (UTC)");
    expect(chartHeaderText({ ...meta, title: "Average Day" }).title).toBe("Average Day (UTC)");
    expect(chartHeaderText({ ...meta, endDate: "2026-10-13T03:41:00", liveCount: 0, avgGlucose: null }).stats).toBe(
      "Range: 3.0 hours  ·  288 records  ·  Production"
    );
  });
});

describe("the header of two periods compared", () => {
  const compared = { ...meta, title: "Two Periods Compared", endDate: "2026-10-27T00:41:00", recordCount: 4019, comparedWith: { startDate: "2026-09-29T00:41:00", endDate: "2026-10-13T00:41:00", avgGlucose: 151.6, recordCount: 3987 } };

  it("says which line is which, since the image has no legend", () => {
    const text = chartHeaderText(compared);
    expect(text.window).toBe("Solid: 2026-10-13 00:41:00.000 UTC  →  2026-10-27 00:41:00.000 UTC");
    expect(text.earlier).toBe("Dashed: 2026-09-29 00:41:00.000 UTC  →  2026-10-13 00:41:00.000 UTC");
    expect(chartHeaderText({ ...compared, timezone: "local" }).earlier).toMatch(/^Dashed: 09\/28\/2026, 08:41:00\sPM .* 10\/12\/2026, 08:41:00\sPM$/);
  });

  it("has the average and the number of readings of both", () => {
    const text = chartHeaderText(compared);
    expect(text.avg).toBe("Avg: 132 mg/dL, before 152");
    expect(text.stats).toBe("Range: 14.0 days each  ·  4,019 and 3,987 records (12 live)  ·  Production");
  });

  it("says none of that for one period", () => {
    expect(chartHeaderText(meta)).toMatchObject({ earlier: null, window: expect.stringMatching(/^2026/), avg: "Avg: 132 mg/dL", stats: expect.not.stringMatching(/each|and/) });
  });
});

describe("the header of a chart with a note", () => {
  const note = "Thick: Sat, Oct 24, 2026  ·  Bright: weekends  ·  Dashed: median of all days";

  it("has it last, just over the chart it's about", () => {
    const { pieces } = layOutChartHeader({ ...meta, note }, 900, (text) => text.length * 7.2);
    expect(pieces.slice(-2).map(({ text, x, y }) => [text, x, y])).toEqual([["Range: 1.0 days  ·  288 records (12 live)  ·  Production", 24, 68], [note, 24, 86]]);
    expect(chartHeaderText(meta).note).toBeNull();
  });

  it("breaks between its facts on a phone", () => {
    const { pieces } = layOutChartHeader({ ...meta, note }, 330, (text) => text.length * 7.2);
    expect(pieces.slice(-3).map(({ text }) => text)).toEqual(["Thick: Sat, Oct 24, 2026", "Bright: weekends", "Dashed: median of all days"]);
  });
});

describe("layOutChartHeader", () => {
  const twoWeeks = { ...meta, endDate: "2026-10-27T00:41:00", recordCount: 4019, liveCount: 13 };
  const size = (font: string) => parseFloat(/([\d.]+)px/.exec(font)![1]);
  /** As Fira Code draws it: every character is 0.6 of the font's size wide. */
  const measure = (text: string, font: string) => text.length * 0.6 * size(font);

  it("leaves a wide chart's three lines where they've always been", () => {
    const { pieces, scale, height } = layOutChartHeader(twoWeeks, 900, measure);
    expect(pieces.map(({ text, x, y, font }) => [text, x, y, font.split("px")[0]])).toEqual([
      ["Glucose Timeline (UTC)", 24, 28, "bold 16"],
      ["Avg: 132 mg/dL", 750, 28, "bold 15"],
      ["2026-10-13 00:41:00.000 UTC  →  2026-10-27 00:41:00.000 UTC", 24, 50, "12"],
      ["Range: 14.0 days  ·  4,019 records (13 live)  ·  Production", 24, 68, "12"],
    ]);
    expect([scale, height]).toEqual([1, 80]);
  });

  it("colours the average by the target it's given", () => {
    const fill = (avgGlucose: number) => layOutChartHeader({ ...twoWeeks, avgGlucose, target: { low: 90, high: 150 } }, 900, measure).pieces[1]!.fill;
    const [below, within, above] = [85, 120, 160].map(fill);
    expect(new Set([below, within, above]).size).toBe(3);
    expect([fill(90), fill(150)]).toEqual([within, within]);
  });

  it("puts the average under the title on a phone, and breaks the other lines between facts", () => {
    const { pieces, scale, height } = layOutChartHeader(twoWeeks, 300, measure);
    expect(pieces.map(({ text, x, y }) => [text, x, y])).toEqual([
      ["Glucose Timeline (UTC)", 24, 28],
      ["Avg: 132 mg/dL", 24, 50],
      ["2026-10-13 00:41:00.000 UTC  →", 24, 72],
      ["2026-10-27 00:41:00.000 UTC", 24, 90],
      ["Range: 14.0 days", 24, 108],
      ["4,019 records (13 live)", 24, 126],
      ["Production", 24, 144],
    ]);
    expect([scale, height]).toEqual([1, 156]);
  });

  it("overlaps nothing, cuts nothing off and drops nothing, whatever the width", () => {
    const words = (texts: (string | null)[]) => `${texts.join(" ").match(/[^\s→·]+/g)}`;
    const problems: string[] = [];
    const before = { startDate: "2026-09-29T00:41:00", endDate: "2026-10-13T00:41:00", avgGlucose: 151.6, recordCount: 3987 };
    const note = "Thick: Sat, Oct 24, 2026  ·  Bright: weekends  ·  Dashed: median of all days";
    for (const title of ["Glucose Timeline", "Average Day", "Each Day", "Two Periods Compared"])
      for (const timezone of ["utc", "local"] as const)
        for (const avgGlucose of [132.4, null]) {
          const chart = { ...twoWeeks, title, timezone, avgGlucose, comparedWith: title === "Two Periods Compared" ? before : undefined, note: title === "Each Day" ? note : undefined };
          const all = words(Object.values(chartHeaderText(chart)));
          for (let width = 150; width <= 600; width++) {
            const { pieces, scale, height } = layOutChartHeader(chart, width, measure);
            const say = (what: string) => problems.push(`${title}, ${timezone}, ${avgGlucose}, ${width}px: ${what}`);
            pieces.forEach(({ text, x, y, font }, i) => {
              // The same margin on the right as on the left.
              if ((x + measure(text, font) + 24) * scale > width + 0.01) say(`"${text}" is cut off`);
              const above = pieces[i - 1];
              if (!above) return;
              const clear = y === above.y ? x - above.x - measure(above.text, above.font) >= 24 : y - above.y >= size(font);
              if (!clear) say(`"${text}" is on top of "${above.text}"`);
            });
            // The tails of its letters have to clear the rule drawn 4px above the chart.
            if ((pieces.at(-1)!.y + 3) * scale > height - 4) say("the last line touches the rule under it");
            if (words(pieces.map((piece) => piece.text)) !== all) say("words are missing");
            if (!Number.isInteger(height)) say("the chart starts partway through a pixel, so it blurs");
          }
        }
    expect(problems).toEqual([]);
  });
});
