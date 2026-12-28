// The earlier period keeps to this clock, which has two clock changes a year.
process.env.TZ = "America/Los_Angeles";

import { describe, expect, it } from "vitest";
import { earlierWindow, hoursBefore, lastHoursWindow, MAX_WINDOW_DAYS, RANGE_PRESETS } from "./queryWindow";

describe("lastHoursWindow", () => {
  const now = Date.UTC(2026, 9, 14, 22, 52, 37, 512);

  it("ends at the start of the current minute", () => {
    expect(lastHoursWindow(24, now).end.toISOString()).toBe("2026-10-14T22:52:00.000Z");
  });

  it("covers exactly the requested hours, 24 by default", () => {
    const { start, end } = lastHoursWindow(undefined, now);
    expect(end.getTime() - start.getTime()).toBe(24 * 3_600_000);
    expect(start.toISOString()).toBe("2026-10-13T22:52:00.000Z");
  });
});

describe("RANGE_PRESETS", () => {
  const now = Date.UTC(2026, 9, 17, 9, 14, 5);

  it("each end now, at the current minute, and span their hours", () => {
    for (const { hours } of RANGE_PRESETS) {
      const { start, end } = lastHoursWindow(hours, now);
      expect(end.toISOString()).toBe("2026-10-17T09:14:00.000Z");
      expect(end.getTime() - start.getTime()).toBe(hours * 3_600_000);
    }
  });

  it("never asks for more than Dexcom allows", () => {
    const longest = Math.max(...RANGE_PRESETS.map((p) => p.hours));
    expect(longest).toBe(MAX_WINDOW_DAYS * 24);
  });
});

describe("hoursBefore", () => {
  it("ends exactly at the given time, seconds included", () => {
    const end = Date.UTC(2023, 0, 5, 12, 34, 56);
    const window = hoursBefore(end, 72);
    expect(window.end.getTime()).toBe(end);
    expect(window.start.toISOString()).toBe("2023-01-02T12:34:56.000Z");
  });
});

describe("earlierWindow", () => {
  /** A range as the API takes it, from local times. */
  const range = (start: Date, end: Date) => ({ start: start.toISOString().slice(0, 19), end: end.toISOString().slice(0, 19) });
  const local = (time: string) => new Date(`${time}Z`).toLocaleString("en-CA", { hourCycle: "h23", dateStyle: "short", timeStyle: "short" });
  const shown = ({ start, end }: { start: string; end: string }) => `${local(start)} to ${local(end)}`;
  // 14 days from 1:15 PM on Monday, 14 September.
  const twoWeeks = range(new Date(2026, 8, 14, 13, 15), new Date(2026, 8, 28, 13, 15));

  it("is just before the range, and as long", () => {
    const earlier = earlierWindow(twoWeeks, null);
    expect(shown(earlier)).toBe("2026-08-31, 13:15 to 2026-09-14, 13:15");
    expect(earlier.end).toBe(twoWeeks.start);
    expect([earlier.date, earlier.latest]).toEqual(["2026-08-31", "2026-08-31"]);
  });

  it("starts on the day it's given, at the same time of day", () => {
    const earlier = earlierWindow(twoWeeks, "2026-07-04");
    expect(shown(earlier)).toBe("2026-07-04, 13:15 to 2026-07-18, 13:15");
    expect([earlier.date, earlier.latest]).toEqual(["2026-07-04", "2026-08-31"]);
  });

  it("never runs into the range", () => {
    // Picked while the range was shorter.
    expect(earlierWindow(twoWeeks, "2026-09-07")).toEqual(earlierWindow(twoWeeks, null));
    expect(earlierWindow(twoWeeks, "2026-08-31").start).toBe(earlierWindow(twoWeeks, null).start);
  });

  it("starts at the range's time of day even when that isn't a whole number of days long", () => {
    // Ten days and nine hours, so eleven days back.
    const earlier = earlierWindow(range(new Date(2026, 8, 14, 8), new Date(2026, 8, 24, 17)), null);
    expect(shown(earlier)).toBe("2026-09-03, 08:00 to 2026-09-13, 17:00");
  });

  it("keeps to the clock when it changes", () => {
    // The clocks go back on 1 November: at noon, two weeks are an hour longer than 14 days.
    const autumn = range(new Date(2026, 9, 25, 12), new Date(2026, 10, 8, 12));
    expect(shown(earlierWindow(autumn, null))).toBe("2026-10-11, 11:00 to 2026-10-25, 12:00");
    // One of exactly 14 days starts at 1 PM and ends at noon.
    const preset = range(new Date(2026, 9, 25, 13), new Date(2026, 10, 8, 12));
    expect(shown(earlierWindow(preset, null))).toBe("2026-10-11, 13:00 to 2026-10-25, 13:00");
    // They go forward on 14 March, so this is an hour short of 14 days.
    const spring = range(new Date(2027, 2, 8, 12), new Date(2027, 2, 22, 12));
    expect(shown(earlierWindow(spring, null))).toBe("2027-02-22, 12:00 to 2027-03-08, 11:00");
    // With that change in the earlier period, it starts an hour sooner: a GMI takes 14 whole days.
    const after = range(new Date(2027, 2, 20, 12), new Date(2027, 3, 3, 12));
    expect(shown(earlierWindow(after, null))).toBe("2027-03-06, 11:00 to 2027-03-20, 12:00");
  });
});
