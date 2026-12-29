// Days and hours are the ones on this clock.
process.env.TZ = "America/Los_Angeles";

import { describe, expect, it, vi } from "vitest";
import { TARGETS_DEFAULT, type GlucoseTargets } from "../../../shared/const";
import type { Activity, Mark } from "./activity";
import { comparePeriods } from "./compare";
import { summarizeGlucose } from "./glucoseStats";
import { findPatterns } from "./patterns";
import { describePatterns, type Finding } from "./patternWords";
import { textWidth } from "./pdf";
import { makeReport, reportDates, type Report, type ReportView } from "./report";
import { whyEmpty } from "./whyEmpty";

const DAY = 86_400_000;
const NIGHT: GlucoseTargets = { day: { low: 80, high: 180 }, night: { low: 90, high: 150, from: 22, to: 6, timeZone: "America/Los_Angeles" } };
/** Monday, 5 October 2026, noon. */
const START = new Date(2026, 9, 5, 12).getTime();
vi.setSystemTime(new Date(2026, 10, 9, 16, 30));

/** A reading every 5 minutes: 120, but 210 from 7 to 9 PM on 9 evenings in 14, 60 from 2 to 3 AM on 4 nights in 14, and 300 once. */
function readings(days: number, from = START) {
  return Array.from({ length: days * 288 }, (_, i) => {
    const time = from + i * 300_000;
    const [hour, day] = [new Date(time).getHours(), Math.floor((time - START) / DAY) % 14];
    const value = hour >= 19 && hour < 21 && [0, 1, 3, 4, 6, 8, 9, 11, 12].includes(day) ? 210 : hour === 2 && [1, 5, 8, 10].includes(day) ? 60 : 120;
    return { systemTime: new Date(time).toISOString(), value: i === 40 ? 300 : value };
  });
}
const windowOf = (days: number, from = START) => ({ start: new Date(from).toISOString().slice(0, 19), end: new Date(from + days * DAY).toISOString().slice(0, 19) });

const mark = (more: Partial<Mark>): Mark => ({ id: "x", kind: "high", row: "high", label: "High", time: START, end: null, acknowledged: null, amount: null, value: null, ...more });
const marks = [
  ...[0, 1, 3, 4].map((day) => mark({ time: START + day * DAY + 7 * 3_600_000, end: START + day * DAY + 8.5 * 3_600_000 })),
  ...[0, 1, 2].map((day) => mark({ kind: "fastInsulin", row: "logged", label: "Fast-acting insulin", time: START + day * DAY, amount: "4 units", value: 4 })),
];
const activity: Activity = { marks, glucoseAt: () => null, why: whyEmpty([], readings(14)) };

/** What the chart was asked for, and a picture of it. */
let asked: { width: number; height: number } | null = null;
const draw = async (size: { width: number; height: number }) => ((asked = size), { bytes: new Uint8Array(9), width: size.width * 3, height: size.height * 3 });
const chart = (more: Partial<Extract<ReportView, { kind: "chart" }>> = {}): ReportView => ({ kind: "chart", title: "Average day", caption: "Line: the median  ·  Darker band: the middle half of the readings", draw, ...more });
const compared = (days: number) => {
  const [before, now] = [START - days * DAY, START].map((from) => ({ records: readings(days, from), window: windowOf(days, from) }));
  return chart({ title: "Average at each time of day", compared: { comparison: comparePeriods(before!, now!, TARGETS_DEFAULT)!, before: before!.window } });
};

function report(days = 14, more: Partial<Report> = {}): Report {
  const [records, window, targets, timezone] = [readings(days), windowOf(days), more.targets ?? TARGETS_DEFAULT, more.timezone ?? "local"];
  return {
    records, window, targets, timezone, liveCount: 0, env: "production", view: chart(),
    summary: summarizeGlucose(records, window, targets)!,
    findings: days >= 7 ? describePatterns(findPatterns(records, window, targets, Date.now())!, targets, timezone) : null,
    ...more,
  };
}

interface Text { text: string; left: number; right: number; y: number; size: number; bold: boolean }
interface Box { left: number; top: number; right: number; bottom: number; color: string }

/** The page as a reader would draw it. */
async function read(what: Report) {
  const bytes = await makeReport(what);
  const pdf = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
  const steps = /^4 0 obj\n<<\/Length \d+>>\nstream\n(.*?)\nendstream/ms.exec(pdf)![1]!.split("\n");
  const names: Record<number, string> = { 0x96: "–", 0xb7: "·", 0x92: "’", 0x85: "…", 0x97: "—" };
  const texts = steps.flatMap((step): Text[] => {
    const m = /^BT \/(\w+) ([\d.]+) Tf .* rg ([\d.-]+) ([\d.-]+) Td <([0-9a-f]*)> Tj ET$/.exec(step);
    if (!m) return [];
    const text = (m[5]!.match(/../g) ?? []).map((c) => names[parseInt(c, 16)] ?? String.fromCharCode(parseInt(c, 16))).join("");
    const [size, left, bold] = [Number(m[2]), Number(m[3]), m[1] === "Bold"];
    return [{ text, left, right: left + textWidth(text, size, bold), y: 792 - Number(m[4]), size, bold }];
  });
  const boxes = steps.flatMap((step): Box[] => {
    const color = /^([\d.]+ [\d.]+ [\d.]+) rg/.exec(step)?.[1];
    if (!color || !step.endsWith(" f")) return [];
    const points = / re f$/.test(step)
      ? (([x, y, w, h]) => [[x!, y!], [x! + w!, y! + h!]])(/rg ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) re/.exec(step)!.slice(1).map(Number))
      : Array.from(step.slice(step.indexOf("rg") + 2).matchAll(/([\d.-]+) ([\d.-]+)/g), ([, x, y]) => [Number(x), Number(y)]);
    const [xs, ys] = [points.map(([x]) => x!), points.map(([, y]) => 792 - y!)];
    return [{ left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys), color }];
  });
  const picture = /^q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm/m.exec(steps.join("\n"))?.slice(1).map(Number);
  return { pdf, texts, boxes, picture: picture && { left: picture[2]!, right: picture[2]! + picture[0]!, top: 792 - picture[3]! - picture[1]!, bottom: 792 - picture[3]! }, all: texts.map((t) => t.text).join(" | ") };
}

/** Everything that's wrong with a page's layout. */
function problems({ texts, boxes, picture }: Awaited<ReturnType<typeof read>>): string[] {
  const found: string[] = [];
  const area = (t: Text) => ({ left: t.left, right: t.right, top: t.y - t.size * 0.72, bottom: t.y + t.size * 0.2 });
  for (const t of texts) {
    if (t.left < 39.9 || t.right > 572.1) found.push(`"${t.text}" runs off the side`);
    if (t.y > 752.5 && t.y !== 771) found.push(`"${t.text}" is in the footer`);
    if (t.size < 6) found.push(`"${t.text}" is too small to read`);
    if (/\?|undefined|NaN|null/.test(t.text)) found.push(`"${t.text}" isn't words`);
  }
  texts.forEach((a, i) => texts.slice(i + 1).forEach((b) => {
    const [p, q] = [area(a), area(b)];
    if (p.left < q.right - 0.3 && q.left < p.right - 0.3 && p.top < q.bottom - 0.3 && q.top < p.bottom - 0.3) found.push(`"${a.text}" and "${b.text}" overlap`);
  }));
  for (const b of boxes) if (b.left < 35.9 || b.right > 576.1 || b.bottom > 761) found.push(`a box runs off: ${JSON.stringify(b)}`);
  if (picture) {
    if (picture.bottom > 752.1 || picture.right > 572.1) found.push("the chart runs off");
    for (const t of texts) if (t.left < picture.right && t.right > picture.left && t.y > picture.top && t.y - t.size * 0.72 < picture.bottom) found.push(`"${t.text}" is on the chart`);
  }
  return found;
}

describe("the page", () => {
  it("has the summary's numbers, as the summary has them", async () => {
    const { all } = await read(report());
    expect(all).toContain("Glucose report | Oct 5 – Oct 19, 2026 | 14 days · 4,032 readings · times in PST");
    // Of 4,032 readings, 216 are at 210, 48 at 60 and one at 300. The rest are 120.
    expect(all).toContain("Average | 124 | mg/dL | goal <154 | GMI · est. A1C | 6.3% | goal <7% | Std deviation | 22 | mg/dL | CV · variability | 17.4% | goal at most 36% | CGM active | 100% | goal at least 70% | no gaps");
    expect(all).toContain("Time in range | Share of readings · in range is 80–180 mg/dL");
    expect(all).toContain("Very low | <54 | 0% | Low | 54–79 | 1% | 17 min a day | In range | 80–180 | 93% | 22h 25m a day | High | 181–250 | 5% | 1h 17m a day | Very high | >250 | <1% | 0 min a day");
  });

  it("has time in range as a bar, each band in its colour and as long as its share, with a gap between them", async () => {
    const what = report();
    const { boxes } = await read(what);
    const bar = boxes.filter((b) => Math.abs(b.bottom - b.top - 11) < 0.01);
    const { low, inRange, high, veryHigh } = what.summary.bands;
    expect(bar.map((b) => b.color)).toEqual(["0.85 0 0.01", "0.49 0.78 0.53", "0.77 0.42 0", "0.85 0 0.01"]);
    const ends = [low, inRange, high, veryHigh].map((_, i, all) => 40 + 532 * all.slice(0, i + 1).reduce((a, b) => a + b));
    bar.forEach((b, i) => expect(b.right).toBeCloseTo(ends[i]!, 1));
    expect(bar[0]!.left).toBe(40);
    // One reading in 4,032 is under a tenth of a point. It keeps half of that.
    bar.slice(1).forEach((b, i) => expect(b.left - bar[i]!.right).toBeCloseTo([0.75, 0.75, 0.07][i]!, 1));
    expect(bar[3]!.right - bar[3]!.left).toBeGreaterThan(0.05);
  });

  it("keeps the bands apart without colour, as on a black and white printer", async () => {
    const { boxes } = await read(report());
    /** How light a colour is, from black at 0 to white at 100. */
    const lightness = (color: string) => {
      const [r, g, b] = color.split(" ").map((c) => (Number(c) <= 0.04045 ? Number(c) / 12.92 : ((Number(c) + 0.055) / 1.055) ** 2.4)) as [number, number, number];
      return 116 * Math.cbrt(0.2126 * r + 0.7152 * g + 0.0722 * b) - 16;
    };
    // The squares that name them, in the order of the bar: very low, low, in range, high and very high.
    const [, low, inRange, high] = boxes.filter((b) => Math.abs(b.right - b.left - 6.5) < 0.01 && Math.abs(b.bottom - b.top - 6.5) < 0.01).map((b) => lightness(b.color)) as [number, number, number, number];
    expect(inRange - low).toBeGreaterThan(18);
    expect(inRange - high).toBeGreaterThan(18);
    expect(inRange).toBeLessThan(80);
  });

  it("keeps hours on one line", async () => {
    const findings = report().findings!.map((f): Finding => ({ ...f, headline: "Low on most nights, 2:30–3:30\u202fAM", details: ["Also on some mornings and nights, 10–11:30 PM."] }));
    const { texts } = await read(report(14, { findings: findings.map((f) => ({ ...f, headline: f.headline.replace("\u202f", " ") })) }));
    expect(texts.filter((t) => /^[AP]M/.test(t.text))).toEqual([]);
    expect(texts.filter((t) => t.text === "2:30–3:30 AM")).toHaveLength(3);
  });

  it("has the patterns in the card's words, with a square for each day", async () => {
    const what = report();
    const { all, boxes } = await read(what);
    const words = all.replace(/ \| /g, " ");
    for (const { headline, details } of what.findings!) expect(words).toContain(`${headline.replace(/\u202f/g, " ")} Oct 5 Oct 19 ${details.join(" ").replace(/\u202f/g, " ")}`);
    // 15 dates. The high evenings are amber, and the best day is one of 13 whole ones.
    const strip = boxes.filter((b) => Math.abs(b.bottom - b.top - 8) < 0.01 && b.right - b.left < 12);
    const amber = strip.filter((b) => b.color === "0.77 0.42 0");
    expect(amber).toHaveLength(9);
    expect(strip.filter((b) => b.color === "0.85 0 0.01")).toHaveLength(4);
    expect(strip.filter((b) => b.color === "0.21 0.58 0.25")).toHaveLength(1);
  });

  it("says what it was made from, and when", async () => {
    const { all } = await read(report());
    expect(all).toMatch(/ \| Dexcom EGV Tester · saved Nov 9, 2026, 4:30 PM$/);
    expect(all).not.toContain("test data");
    expect((await read(report(14, { env: "sandbox", liveCount: 12 }))).all).toContain("14 days · 4,032 readings (12 live) · times in PST · Dexcom's test data");
  });

  it("names the range's dates on the clock being shown", () => {
    const window = { start: "2026-12-29T01:00:00", end: "2027-01-05T01:00:00" };
    expect(reportDates(window, "local")).toBe("Dec 28, 2026 – Jan 4, 2027");
    expect(reportDates(window, "utc")).toBe("Dec 29, 2026 – Jan 5, 2027");
  });
});

describe("what the card is showing", () => {
  it("puts the chart in with its caption, in the room between the summary and the patterns", async () => {
    const page = await read(report());
    expect(page.all).toContain("Average day | Line: the median  ·  Darker band: the middle half of the readings");
    const [title, patterns] = ["Average day", "Patterns"].map((name) => page.texts.find((t) => t.text === name)!);
    expect(page.picture).toMatchObject({ left: 40, right: 572 });
    expect(page.picture!.top).toBeGreaterThan(title!.y);
    expect(page.picture!.bottom).toBeLessThan(patterns!.y - patterns!.size);
    // The same shape as what was asked for, or it would be stretched.
    const { left, right, top, bottom } = page.picture!;
    expect((right - left) / (bottom - top)).toBeCloseTo(asked!.width / asked!.height, 2);
    // At the size its text is easy to read.
    expect((right - left) / asked!.width).toBeCloseTo(0.68, 2);
  });

  it("gives the chart less room when the patterns have more to say", async () => {
    await read(report());
    const usual = asked!.height;
    const long = report().findings!.map((f): Finding => ({ ...f, details: [Array(12).fill("Above 180 on 8 of 14 evenings.").join(" ")] }));
    expect(problems(await read(report(14, { findings: long })))).toEqual([]);
    expect(asked!.height).toBeLessThan(usual);
    expect(asked!.height).toBeGreaterThan(200);
  });

  it("doesn't pretend there's a chart when it can't be drawn", async () => {
    await expect(makeReport(report(14, { view: chart({ draw: async () => null }) }))).rejects.toThrow("couldn't be drawn");
  });

  it("says what changed for two periods, with their numbers beside the chart", async () => {
    const page = await read(report(14, { view: compared(14) }));
    const words = page.all.replace(/ \| /g, " ");
    // One evening was high in the 14 days before.
    expect(words).toContain("In range less of the time: 93%, down from 99% That's 1h 26m less a day. Highs rose from <1% to 5% of the time. They came on 9 of 14 evenings, 7–9 PM, up from 1 of 14.");
    expect(page.all).toContain("Before | After | Change | In range | 99% | 93% | 1h 26m a day | High | <1% | 5% | 1h 9m a day | Low | 0% | 1% | 17 min a day | Average | mg/dL | 121 | 124 | 3 | GMI | 6.2% | 6.3% | 0.1");
    expect(page.all).toContain("Changes in grey could be chance.");
    expect(page.picture!.right).toBeCloseTo(386, 1);
    expect(problems(page)).toEqual([]);
  });

  it("has the statistics by hour or weekday, and all of them together", async () => {
    const hours = await read(report(14, { view: { kind: "stats", by: "hour" } }));
    expect(hours.picture).toBeUndefined();
    expect(hours.all).toContain("Statistics by hour | Averages, SD, lowest and highest in mg/dL | Hour | Time in range | In range | Low | High | Average | SD | Lowest | Highest | Readings | 12 AM | 100% | 0% | 0% | 120 | 0 | 120 | 120 | 168");
    // 9 of 14 evenings at 210.
    expect(hours.all).toContain("7 PM | 36% | 0% | 64% | 178 | 43 | 120 | 210 | 168");
    expect(hours.all).toContain("All | 93% | 1% | 5% | 124 | 22 | 60 | 300 | 4,032");
    const weekdays = await read(report(14, { view: { kind: "stats", by: "weekday" } }));
    expect(weekdays.all).toMatch(/Statistics by weekday .* Sunday \| .* Saturday \| .* All \| 93%/);
  });

  it("shades the hours with the night's target, and only then says so", async () => {
    const at = async (targets: GlucoseTargets, by: "hour" | "weekday" = "hour") => {
      const page = await read(report(14, { targets, view: { kind: "stats", by } }));
      return { ...page, shaded: page.boxes.filter((b) => b.left < 37) };
    };
    const night = await at(NIGHT);
    expect(night.all).toContain("shaded: the night's target");
    const hours = night.texts.filter((t) => t.left === 40 && /^\d+ [AP]M$/.test(t.text) && night.shaded.some((b) => t.y > b.top && t.y < b.bottom)).map((t) => t.text);
    expect(hours).toEqual(["12 AM", "1 AM", "2 AM", "3 AM", "4 AM", "5 AM", "10 PM", "11 PM"]);
    const day = await at(TARGETS_DEFAULT);
    const weekdays = await at(NIGHT, "weekday");
    for (const { shaded, all } of [day, weekdays]) {
      expect(shaded).toEqual([]);
      expect(all).not.toContain("shaded");
    }
  });

  it("says when an hour has no readings", async () => {
    const records = readings(14).filter((r) => new Date(r.systemTime).getHours() !== 4);
    const page = await read(report(14, { records, view: { kind: "stats", by: "hour" } }));
    expect(page.all).toContain("4 AM | no readings | 5 AM | 100%");
  });

  it("has how often each alert came and when, or why it didn't", async () => {
    const page = await read(report(14, { view: { kind: "alerts", activity, days: 14 } }));
    expect(page.all).toContain("Alerts and logged events");
    expect(page.all).toContain("Dexcom alerts | Urgent low | 0 | – | –");
    expect(page.all).toMatch(/High \| 4 \| 0\.3 \| 1h 30m/);
    expect(page.all).toContain("Logged in the Dexcom app | Fast-acting insulin | 3 | 0.2 | 4 units");
    const off = { ...activity, marks: [], why: { ...activity.why, kinds: { high: ["Alert set at 250, highest was 240", "Set at 250"] } } } as Activity;
    const quiet = await read(report(14, { view: { kind: "alerts", activity: off, days: 14 } }));
    expect(quiet.all).toContain("High | Alert set at 250, highest was 240 | Rising fast");
    expect(quiet.all).toContain(`Logged in the Dexcom app | ${activity.why.rows.logged[0]}`);
    const failed = await read(report(14, { view: { kind: "alerts", activity: { ...activity, marks: [], alertsNote: "Alerts not loaded" }, days: 14 } }));
    expect(failed.all).toContain("Dexcom alerts | Alerts not loaded | Logged");
  });

  it("marks each one at its time of day", async () => {
    const page = await read(report(14, { view: { kind: "alerts", activity, days: 14 } }));
    // Four highs at 7 PM, on a strip from 172 to 434, and three doses at noon.
    const ticks = page.boxes.filter((b) => Math.abs(b.right - b.left - 1.5) < 0.02 && Math.abs(b.bottom - b.top - 6) < 0.02);
    const share = ticks.map((b) => Math.round(((b.left - 172) / 260.5) * 24));
    expect(share).toEqual([19, 19, 19, 19, 12, 12, 12]);
  });
});

describe("a night target", () => {
  it("adds the day and the night to the summary, each against its own", async () => {
    const page = await read(report(14, { targets: NIGHT }));
    expect(page.all).toContain("Share of readings, by the target at the time");
    expect(page.all).toMatch(/Day 80–180 \| 6 AM–10 PM PST \| 9\d% \| Night 90–150 \| 10 PM–6 AM PST \| 9\d%/);
    expect(page.all).not.toContain("54–79");
  });
});

describe("the layout", () => {
  const lengths = [["short", (f: Finding) => f], ["long", (f: Finding): Finding => ({ ...f, headline: "High almost every afternoon and evening, 12:30–10:30\u202fPM", details: [Array(11).fill("Above 180 on 13 of 30 evenings,").join(" ")] })]] as const;
  const views = (days: number): Array<[string, ReportView]> => [
    ["a chart", chart()],
    ["a chart with a long caption", chart({ title: "Each day", caption: "One line for each day  ·  Thick: Wed, Sep 30, 2026  ·  Darker: weekdays  ·  Dashed: median of all days  ·  and then quite a lot more than there is room for beside the title" })],
    ["alerts", { kind: "alerts", activity, days }],
    ...(days >= 3 ? [["hours", { kind: "stats", by: "hour" }], ["weekdays", { kind: "stats", by: "weekday" }]] as Array<[string, ReportView]> : []),
    ...(days >= 7 ? [["two periods", compared(days)]] as Array<[string, ReportView]> : []),
  ];

  it.each([1, 3, 7, 14, 30])("overlaps nothing and stays on the page over %i days, whatever is on it", async (days) => {
    const found: string[] = [];
    const shown = views(days);
    for (const targets of [TARGETS_DEFAULT, NIGHT])
      for (const timezone of ["local", "utc"] as const) {
        const what = report(days, { targets, timezone });
        for (const [name, view] of shown)
          for (const [length, change] of days >= 7 ? lengths : [lengths[0]]) {
            const page = await read({ ...what, view, findings: what.findings?.map(change) ?? null });
            found.push(...problems(page).map((p) => `${name}, ${targets.night ? "night" : "day"}, ${timezone}, ${length}: ${p}`));
          }
      }
    expect(found).toEqual([]);
  });
});
