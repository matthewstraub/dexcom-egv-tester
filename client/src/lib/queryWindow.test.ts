import { describe, expect, it } from "vitest";
import { hoursBefore, lastHoursWindow, MAX_WINDOW_DAYS, RANGE_PRESETS } from "./queryWindow";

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
