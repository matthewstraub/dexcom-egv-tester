// The night's hours are on the clock they were set on, not this machine's, so pin one that differs from the zones below.
process.env.TZ = "America/Los_Angeles";

import { describe, expect, it } from "vitest";
import type { GlucoseTargets } from "../../../shared/const";
import { summarizeGlucose } from "./glucoseStats";
import { describeHours, targetFinder, targetsOverDay, targetSpans } from "./targets";

const night = (from: number, to: number, timeZone = "America/New_York"): GlucoseTargets => ({ day: { low: 80, high: 180 }, night: { low: 90, high: 150, from, to, timeZone } });
const HOUR = 3_600_000;
/** New York is 5 hours behind UTC in winter. */
const eastern = (day: number, hour: number, minute = 0) => Date.UTC(2026, 0, day, hour + 5, minute);

describe("targetFinder", () => {
  it("switches to the night's target on its hour, and back", () => {
    const at = targetFinder(night(22, 6));
    const day = { low: 80, high: 180, isNight: false };
    const dark = { low: 90, high: 150, isNight: true };
    expect([eastern(5, 21, 59), eastern(5, 22), eastern(6, 0), eastern(6, 5, 59), eastern(6, 6)].map(at)).toEqual([day, dark, dark, dark, day]);
  });

  it("keeps to the night's own clock where that's half an hour off everyone else's", () => {
    const at = targetFinder(night(22, 6, "Asia/Kolkata")); // 5½ hours ahead of UTC
    expect([[16, 29], [16, 30], [0, 29], [0, 30]].map(([h, m]) => at(Date.UTC(2026, 0, 5, h, m)).isNight)).toEqual([false, true, true, false]);
  });

  it("takes a night that doesn't cross midnight, or that's most of the day", () => {
    const nightHours = (from: number, to: number) => Array.from({ length: 24 }, (_, h) => h).filter((h) => targetFinder(night(from, to))(eastern(5, h, 30)).isNight);
    expect(nightHours(1, 5)).toEqual([1, 2, 3, 4]);
    expect(nightHours(0, 3)).toEqual([0, 1, 2]);
    expect(nightHours(3, 0)).toEqual(Array.from({ length: 21 }, (_, i) => i + 3));
  });

  it("uses the day's target throughout when the night has none", () => {
    expect(targetFinder({ day: { low: 70, high: 160 }, night: null })(eastern(5, 3))).toEqual({ low: 70, high: 160, isNight: false });
  });

  it("copes with a time zone it doesn't know, and with a time that can't be read", () => {
    const at = targetFinder(night(22, 6, "Mars/Olympus"));
    expect([Date.UTC(2026, 0, 5, 8), Date.UTC(2026, 0, 5, 20)].map((time) => at(time).isNight)).toEqual([true, false]); // midnight and noon here
    expect(targetFinder(night(22, 6))(NaN).isNight).toBe(false);
  });
});

describe("targetSpans", () => {
  it("covers a range end to end, changing at each switch", () => {
    const [from, to] = [eastern(5, 20, 7), eastern(7, 1, 3)];
    const spans = targetSpans(night(22, 6), from, to);
    expect(spans.map((s) => [s.from, s.to, s.isNight])).toEqual([
      [from, eastern(5, 22), false], [eastern(5, 22), eastern(6, 6), true], [eastern(6, 6), eastern(6, 22), false], [eastern(6, 22), to, true],
    ]);
    expect(spans[1]).toMatchObject({ low: 90, high: 150 });
  });

  it("keeps to the clock on the nights it changes, which are an hour longer or shorter", () => {
    const length = (month: number, day: number) => {
      const noon = Date.UTC(2026, month, day, 17);
      const [dark] = targetSpans(night(22, 6), noon, noon + 24 * HOUR).filter((s) => s.isNight);
      return (dark!.to - dark!.from) / HOUR;
    };
    expect([length(9, 31), length(2, 7), length(0, 5)]).toEqual([9, 7, 8]);
  });
});

describe("targetsOverDay", () => {
  const hours = (targets: GlucoseTargets, timezone: "utc" | "local", ...times: number[]) =>
    targetsOverDay(targets, timezone, times.map((time) => ({ time }))).map((s) => [s.from / 60, s.to / 60, s.isNight]);

  it("moves the night's hours to the clock being shown", () => {
    const winter = eastern(5, 12);
    expect(hours(night(22, 6, "America/Los_Angeles"), "local", winter)).toEqual([[0, 6, true], [6, 22, false], [22, 24, true]]);
    expect(hours(night(22, 6), "local", winter)).toEqual([[0, 3, true], [3, 19, false], [19, 24, true]]);
    expect(hours(night(22, 6), "utc", winter)).toEqual([[0, 3, false], [3, 11, true], [11, 24, false]]);
    expect(hours(night(22, 6), "utc", Date.UTC(2026, 6, 5, 12))).toEqual([[0, 2, false], [2, 10, true], [10, 24, false]]); // summer time
    expect(hours(night(22, 6, "Asia/Kolkata"), "utc", winter)).toEqual([[0, 0.5, true], [0.5, 16.5, false], [16.5, 24, true]]);
    expect(hours(night(0, 7, "UTC"), "utc", winter)).toEqual([[0, 7, true], [7, 24, false]]);
    expect(hours({ day: { low: 80, high: 180 }, night: null }, "utc", winter)).toEqual([[0, 24, false]]);
  });

  it("goes by the newest reading when the clocks change, in whatever order they come", () => {
    const [before, after] = [Date.UTC(2026, 9, 30, 12), Date.UTC(2026, 10, 3, 12)]; // 1 November is between them
    const moved = [[0, 3, false], [3, 11, true], [11, 24, false]];
    expect(hours(night(22, 6), "utc", before)).toEqual([[0, 2, false], [2, 10, true], [10, 24, false]]);
    expect(hours(night(22, 6), "utc", before, after)).toEqual(moved);
    expect(hours(night(22, 6), "utc", after, before)).toEqual(moved);
    expect(hours(night(22, 6), "utc")).toEqual([[0, 24, false]]);
  });
});

describe("a summary with a target of its own at night", () => {
  it("judges each reading by the target at its time, and splits day from night", () => {
    const readings = ([[5, 12, 160], [5, 23, 160], [6, 2, 85], [6, 12, 85]] as const).map(([day, hour, value]) => ({ systemTime: new Date(eastern(day, hour)).toISOString(), value }));
    const window = { start: new Date(eastern(5, 12)).toISOString(), end: new Date(eastern(6, 12)).toISOString() };
    const s = summarizeGlucose(readings, window, night(22, 6))!;
    expect(s.bands).toEqual({ veryLow: 0, low: 0.25, inRange: 0.5, high: 0.25, veryHigh: 0 });
    expect([s.dayAndNight!.day!.bands.inRange, s.dayAndNight!.night!.bands.inRange]).toEqual([1, 0]);
    expect(summarizeGlucose(readings.slice(0, 1), window, night(22, 6))!.dayAndNight!.night).toBeNull();
    const dayOnly = summarizeGlucose(readings, window, { day: { low: 80, high: 180 }, night: null })!;
    expect([dayOnly.bands.inRange, dayOnly.dayAndNight]).toEqual([1, null]);
  });
});

describe("describeHours", () => {
  it("says which clock they're on", () => {
    expect(describeHours(22, 6, "America/New_York").replace(/\u202f/g, " ")).toMatch(/^10 PM–6 AM E[SD]T$/);
  });
});
