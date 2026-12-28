import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TARGETS_DEFAULT } from "../../../shared/const";
import { averageDay, quantile, statsByHour, statsByWeekday, wallClock } from "./dayProfile";
import { summarizeGlucose, usableReadings, valueStats } from "./glucoseStats";
import { formatHour, formatTimeOfDay, formatWeekday } from "./timezone";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Sunday 4 January 2026, midnight UTC. */
const START = Date.UTC(2026, 0, 4);

const at = (time: number, value: number | null) => ({ systemTime: new Date(time).toISOString(), value });

/** A reading every 5 minutes for `days` days, 37 seconds past the mark as real ones drift. */
function readings(days: number, value: (time: number) => number, from = START) {
  return Array.from({ length: days * 288 }, (_, i) => {
    const time = from + i * 5 * 60_000 + 37_000;
    return at(time, value(time));
  });
}

// The runner's own timezone shouldn't matter, so "local" is pinned to New York.
let zone: string | undefined;
beforeEach(() => { zone = process.env.TZ; process.env.TZ = "America/New_York"; });
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

describe("quantile", () => {
  it("interpolates between neighbouring values", () => {
    expect(quantile([10, 20, 30, 40], 0.5)).toBe(25);
    expect(quantile([10, 20, 30, 40], 0.25)).toBe(17.5);
    expect(quantile([10, 20, 30, 40, 50], 0.95)).toBeCloseTo(48, 10);
  });

  it("gives the ends at 0 and 1, and copes with one value", () => {
    expect(quantile([10, 20, 30], 0)).toBe(10);
    expect(quantile([10, 20, 30], 1)).toBe(30);
    expect(quantile([99], 0.05)).toBe(99);
  });
});

describe("wallClock", () => {
  it("gives the time of day and weekday on the clock being shown", () => {
    const time = START + 17.25 * HOUR + 30_000; // 17:15:30 on Sunday, UTC
    expect(wallClock(time, "utc")).toEqual({ minute: 17 * 60 + 15.5, weekday: 0 });
    expect(wallClock(time, "local")).toEqual({ minute: 12 * 60 + 15.5, weekday: 0 });
    // In summer, New York is four hours behind UTC instead of five.
    expect(wallClock(Date.UTC(2026, 6, 1, 17, 15, 30), "local")).toEqual({ minute: 13 * 60 + 15.5, weekday: 3 });
  });
});

describe("averageDay", () => {
  it("has a point every 15 minutes, closing at midnight with the value it opened with", () => {
    const points = averageDay(readings(3, (t) => 100 + ((t / HOUR) % 24)), "utc");
    expect(points).toHaveLength(97);
    expect(points[1]!.minute).toBe(15);
    expect(points.at(-1)!.minute).toBe(1440);
    expect({ ...points.at(-1)!, minute: 0 }).toEqual(points[0]);
  });

  it("uses the readings half an hour either side, across midnight and across days", () => {
    const points = averageDay(
      [
        at(START + 23.5 * HOUR, 100), // 11:30 PM: the first that counts towards midnight
        at(START + DAY + 0.25 * HOUR, 140), // 12:15 AM the next day
        at(START + DAY + 0.5 * HOUR, 900), // 12:30 AM: just outside
      ],
      "utc"
    );
    expect(points[0]).toMatchObject({ count: 2, median: 120 });
  });

  it("gives the median, the average, the middle half and nine in ten of the readings around a time", () => {
    // 101 days, each with one noon reading: 100, 101, … 200.
    const noon = Array.from({ length: 101 }, (_, i) => at(START + i * DAY + 12 * HOUR, 100 + i));
    const point = averageDay(noon, "utc").find((p) => p.minute === 720)!;
    expect(point).toMatchObject({ count: 101, mean: 150, median: 150, middleHalf: [125, 175], nineInTen: [105, 195] });
    // One high reading moves the average, not the median.
    expect(averageDay([...noon.slice(0, 2), at(START + 2 * DAY + 12 * HOUR, 309)], "utc").find((p) => p.minute === 720)).toMatchObject({ mean: 170, median: 101 });
  });

  it("leaves times with no readings empty rather than guessing", () => {
    const mornings = readings(3, () => 120).filter((r) => new Date(r.systemTime).getUTCHours() < 12);
    const points = averageDay(mornings, "utc");
    expect(points.find((p) => p.minute === 11 * 60)!.median).toBe(120);
    expect(points.find((p) => p.minute === 18 * 60)).toEqual({
      minute: 1080, count: 0, mean: null, median: null, middleHalf: null, nineInTen: null,
    });
  });

  it("follows the timezone setting", () => {
    // 17:00 UTC is noon in New York in January.
    const one = [at(START + 17 * HOUR, 200)];
    expect(averageDay(one, "utc").find((p) => p.count > 0)!.minute).toBe(16 * 60 + 45);
    expect(averageDay(one, "local").find((p) => p.count > 0)!.minute).toBe(11 * 60 + 45);
  });
});

describe("statsByHour and statsByWeekday", () => {
  const records = readings(14, (t) => 60 + ((t / 60_000) % 211));

  it("splits every reading into exactly one group", () => {
    const total = usableReadings(records).length;
    for (const timezone of ["utc", "local"] as const) {
      const hours = statsByHour(records, timezone, TARGETS_DEFAULT);
      const weekdays = statsByWeekday(records, timezone, TARGETS_DEFAULT);
      expect(hours).toHaveLength(24);
      expect(weekdays).toHaveLength(7);
      expect(hours.reduce((sum, s) => sum + (s?.count ?? 0), 0)).toBe(total);
      expect(weekdays.reduce((sum, s) => sum + (s?.count ?? 0), 0)).toBe(total);
    }
  });

  it("adds back up to the summary card's numbers", () => {
    const summary = summarizeGlucose(records, {
      start: new Date(START).toISOString(), end: new Date(START + 14 * DAY).toISOString(),
    }, TARGETS_DEFAULT)!;
    for (const groups of [statsByHour(records, "local", TARGETS_DEFAULT), statsByWeekday(records, "local", TARGETS_DEFAULT)]) {
      const rows = groups.filter((s) => s !== null);
      const weighted = (pick: (s: (typeof rows)[number]) => number) =>
        rows.reduce((sum, s) => sum + pick(s) * s.count, 0) / summary.count;
      expect(weighted((s) => s.mean)).toBeCloseTo(summary.mean, 8);
      expect(weighted((s) => s.bands.inRange)).toBeCloseTo(summary.bands.inRange, 10);
      expect(Math.min(...rows.map((s) => s.min))).toBe(summary.min);
      expect(Math.max(...rows.map((s) => s.max))).toBe(summary.max);
    }
  });

  it("starts weekdays on Sunday, on the clock being shown", () => {
    // 03:00 UTC on Monday is still Sunday evening in New York.
    const one = [at(START + DAY + 3 * HOUR, 150)];
    expect(statsByWeekday(one, "utc", TARGETS_DEFAULT).findIndex((s) => s !== null)).toBe(1);
    expect(statsByWeekday(one, "local", TARGETS_DEFAULT).findIndex((s) => s !== null)).toBe(0);
    expect(statsByHour(one, "local", TARGETS_DEFAULT).findIndex((s) => s !== null)).toBe(22);
  });

  it("copes with the clocks changing", () => {
    // 1 November 2026: New York repeats 1 AM. 8 March 2026: it skips 2 AM.
    const fallBack = statsByHour(readings(1, () => 100, Date.UTC(2026, 10, 1, 4)), "local", TARGETS_DEFAULT);
    expect(fallBack[1]!.count).toBe(24);
    const springForward = statsByHour(readings(1, () => 100, Date.UTC(2026, 2, 8, 5)), "local", TARGETS_DEFAULT);
    expect(springForward[2]).toBeNull();
  });

  it("skips readings with no value, and gives null for an empty group", () => {
    const hours = statsByHour([at(START, null), at(START + 5 * 60_000, 110)], "utc", TARGETS_DEFAULT);
    expect(hours[0]).toEqual(valueStats([{ time: START, value: 110 }], TARGETS_DEFAULT));
    expect(hours[1]).toBeNull();
    expect(statsByWeekday([], "utc", TARGETS_DEFAULT)).toEqual(Array(7).fill(null));
  });
});

describe("time-of-day labels", () => {
  // Newer browsers put a narrow no-break space before AM and PM.
  const plain = (s: string) => s.replace(/\u202f/g, " ");

  it("shows a 12-hour clock locally and a 24-hour clock in UTC", () => {
    expect(plain(formatTimeOfDay(14 * 60 + 15, "local"))).toBe("2:15 PM");
    expect(formatTimeOfDay(14 * 60 + 15, "utc")).toBe("14:15");
    expect(plain(formatHour(0, "local"))).toBe("12 AM");
    expect(formatHour(9, "utc")).toBe("09:00");
  });

  it("reads the end of the day as midnight", () => {
    expect(plain(formatTimeOfDay(1440, "local"))).toBe("12:00 AM");
    expect(formatTimeOfDay(1440, "utc")).toBe("00:00");
    expect(plain(formatHour(24, "local"))).toBe("12 AM");
  });

  it("names weekdays from Sunday", () => {
    expect(formatWeekday(0)).toBe("Sunday");
    expect(formatWeekday(6, "short")).toBe("Sat");
  });
});
