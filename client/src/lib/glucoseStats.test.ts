import { describe, expect, it } from "vitest";
import { TARGETS_DEFAULT } from "../../../shared/const";
import {
  bandTime,
  describeWindow,
  formatActivePct,
  formatDuration,
  formatShare,
  gmiFromMean,
  READING_INTERVAL_MS,
  summarizeGlucose,
  summaryStats,
} from "./glucoseStats";

const START = Date.UTC(2026, 9, 1, 0, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** One reading every 5 minutes from the window start, 2.5 minutes in. */
function series(values: Array<number | null>, from = START) {
  return values.map((value, i) => ({
    systemTime: new Date(from + 150_000 + i * READING_INTERVAL_MS).toISOString(),
    value,
  }));
}

function window(ms: number, from = START) {
  return { start: new Date(from).toISOString().slice(0, 19), end: new Date(from + ms).toISOString().slice(0, 19) };
}

describe("summarizeGlucose", () => {
  it("returns null when there are no readings", () => {
    expect(summarizeGlucose([], window(DAY), TARGETS_DEFAULT)).toBeNull();
    expect(summarizeGlucose(series([null, null]), window(DAY), TARGETS_DEFAULT)).toBeNull();
  });

  it("puts each reading in the band its colour shows", () => {
    const s = summarizeGlucose(series([53, 54, 79, 80, 180, 181, 250, 251]), window(HOUR), TARGETS_DEFAULT)!;
    expect(s.bands).toEqual({ veryLow: 1 / 8, low: 2 / 8, inRange: 2 / 8, high: 2 / 8, veryHigh: 1 / 8 });
  });

  it("computes the mean, population SD and CV", () => {
    const s = summarizeGlucose(series([100, 200, 100, 200]), window(HOUR), TARGETS_DEFAULT)!;
    expect(s.mean).toBe(150);
    expect(s.sd).toBe(50);
    expect(s.cv).toBeCloseTo(33.33, 2);
  });

  it("skips readings with no value", () => {
    const s = summarizeGlucose(series([100, null, 200]), window(HOUR), TARGETS_DEFAULT)!;
    expect(s.count).toBe(2);
    expect(s.mean).toBe(150);
  });

  it("gives a GMI only for windows of 14 days or more", () => {
    const readings = series(Array(12).fill(154));
    expect(summarizeGlucose(readings, window(14 * DAY - 60_000), TARGETS_DEFAULT)!.gmi).toBeNull();
    expect(summarizeGlucose(readings, window(14 * DAY), TARGETS_DEFAULT)!.gmi).toBeCloseTo(gmiFromMean(154), 10);
    // 154 mg/dL is the GMI goal of 7%.
    expect(gmiFromMean(154)).toBeCloseTo(6.99, 2);
  });

  it("counts a full day of readings as 100% active, with no gaps", () => {
    const s = summarizeGlucose(series(Array(288).fill(120)), window(DAY), TARGETS_DEFAULT)!;
    expect(s.activePct).toBe(100);
    expect(s.longestGapMs).toBe(READING_INTERVAL_MS);
  });

  it("finds a missing hour", () => {
    const values: Array<number | null> = Array(288).fill(120);
    const readings = series(values).filter((_, i) => i < 100 || i >= 112);
    const s = summarizeGlucose(readings, window(DAY), TARGETS_DEFAULT)!;
    expect(s.longestGapMs).toBe(13 * READING_INTERVAL_MS);
    expect(s.activePct).toBeCloseTo((276 / 288) * 100, 5);
  });

  it("isn't fooled by timestamps drifting a little off 5 minutes", () => {
    // 14 days of readings 2 seconds late each time: about 2 hours of drift, nothing missing.
    const readings = Array.from({ length: 14 * 288 }, (_, i) => ({
      systemTime: new Date(START + 150_000 + i * (READING_INTERVAL_MS + 2_000)).toISOString(),
      value: 120,
    }));
    expect(summarizeGlucose(readings, window(15 * DAY), TARGETS_DEFAULT)!.activePct).toBe(100);
  });

  it("doesn't count time after the newest reading as missing", () => {
    // Twelve hours of readings in a 24-hour window: the rest hasn't synced yet.
    const s = summarizeGlucose(series(Array(144).fill(120)), window(DAY), TARGETS_DEFAULT)!;
    expect(s.activePct).toBe(100);
  });

  it("counts a late first reading as a gap from the window start", () => {
    const readings = series(Array(12).fill(120), START + 2 * HOUR);
    const s = summarizeGlucose(readings, window(DAY), TARGETS_DEFAULT)!;
    expect(s.longestGapMs).toBe(2 * HOUR + 150_000);
    expect(s.activePct).toBeLessThan(40);
  });

  it("reads records in any order", () => {
    const readings = series([100, 120, 140, 160]);
    const forwards = summarizeGlucose(readings, window(HOUR), TARGETS_DEFAULT)!;
    const backwards = summarizeGlucose([...readings].reverse(), window(HOUR), TARGETS_DEFAULT)!;
    expect(backwards).toEqual(forwards);
  });
});

describe("formatting", () => {
  it("formats durations the way the live card does", () => {
    expect(formatDuration(25 * 60_000)).toBe("25 min");
    expect(formatDuration(2 * HOUR + 10 * 60_000)).toBe("2h 10m");
    expect(formatDuration(3 * HOUR)).toBe("3h");
    expect(formatDuration(3 * DAY + 4 * HOUR)).toBe("3d 4h");
  });

  it("never rounds a missed reading up to 100% active", () => {
    expect(formatActivePct(100)).toBe("100%");
    expect(formatActivePct((4020 / 4032) * 100)).toBe("99.7%");
    expect(formatActivePct(99.99)).toBe("99.9%");
    expect(formatActivePct(33.33)).toBe("33.3%");
  });

  it("shows small shares as <1% rather than 0%", () => {
    expect(formatShare(0)).toBe("0%");
    expect(formatShare(0.004)).toBe("<1%");
    expect(formatShare(0.364)).toBe("36%");
  });

  it("states band time per day for windows of a day or more", () => {
    expect(bandTime(0.06, 14 * DAY)).toEqual({ ms: 0.06 * DAY, perDay: true });
    expect(bandTime(0.5, 6 * HOUR)).toEqual({ ms: 3 * HOUR, perDay: false });
  });
});

describe("the summary's numbers as they're shown", () => {
  it("have their units and goals", () => {
    const s = summarizeGlucose(series(Array.from({ length: 14 * 288 }, (_, i) => (i % 2 ? 100 : 180))), window(14 * DAY), TARGETS_DEFAULT)!;
    expect(summaryStats(s)).toEqual([
      { label: "Average", value: "140", unit: "mg/dL", notes: ["goal <154"] },
      { label: "GMI · est. A1C", value: "6.7%", notes: ["goal <7%"] },
      { label: "Std deviation", value: "40", unit: "mg/dL", notes: [] },
      { label: "CV · variability", value: "28.6%", notes: ["goal ≤36%"] },
      { label: "CGM active", value: "100%", notes: ["goal ≥70%", "no gaps"] },
    ]);
  });

  it("say what's missing in a short range with a gap", () => {
    const s = summarizeGlucose([...series(Array(12).fill(120)), ...series(Array(12).fill(120), START + 3 * HOUR)], window(4 * HOUR), TARGETS_DEFAULT)!;
    const [, gmi, , , active] = summaryStats(s);
    expect(gmi).toEqual({ label: "GMI · est. A1C", value: "N/A", notes: ["needs 14+ days"] });
    expect(active!.notes).toEqual(["goal ≥70%", "longest gap 2h 5m"]);
  });

  it("have no value while there's no summary", () => {
    expect(summaryStats(null).map(({ value }) => value)).toEqual(Array(5).fill(undefined));
  });

  it("come with the range's length in words", () => {
    expect([DAY, 1.5 * DAY, 3 * DAY, 7.5 * DAY].map(describeWindow)).toEqual(["24 hours", "36 hours", "3 days", "7.5 days"]);
  });
});
